# Docker 部署

一张镜像 `local-party-next:<TAG>`，一个容器 `local-party`，一个对外端口 `3000`。Node.js 在容器内监听 `4000`，同时提供 [放映室](http://localhost:3000/local-party/) 和同源的 `/socket.io/`。视频字节不经过业务服务端。

## 构建产物

根目录的 [Dockerfile](../Dockerfile) 在构建阶段按锁文件安装依赖并执行 `pnpm build`。运行阶段使用相同版本的 Node.js 24，以普通用户运行 `node app.cjs`。应用目录仅包含以下两项。

| 镜像内路径     | 来源                           | 用途                                            |
| -------------- | ------------------------------ | ----------------------------------------------- |
| `/app/app.cjs` | `packages/server/dist/app.cjs` | 服务端代码、共享运行逻辑和 npm 依赖打成一个文件 |
| `/app/public/` | `packages/client/dist/`        | 前端入口、分块脚本、样式和图片                  |

本机试用运行 `TAG=local docker compose up -d --build --wait`。只需要后端时，在仓库根目录运行 `pnpm --filter @local-party/server build`，将 `app.cjs` 复制到装有 Node.js 24 的机器即可。运行 `node app.cjs` 默认监听 4000，可用 `PORT` 修改。设置 `CLIENT_DIST` 指向前端构建目录即可同时提供页面。密钥由进程环境或工作目录的 `.env` 提供。

## 从推送到上线

1. [GitHub Actions](../.github/workflows/deploy.yml) 对 `work` 和 `master` 执行代码检查、单测、浏览器测试、生产构建和冒烟、真实 P2P，再用完整提交哈希标记镜像并执行[单容器冒烟](../e2e/smoke/container.sh)。PR 只验证。
2. `master` 通过后，Actions 通过 SSH 在服务器上运行 [deploy.sh](../deploy.sh)。脚本取得发布锁，检查工作区干净、分支为 `master`，用 `git pull --ff-only origin master` 更新。提交与通过检查的哈希不一致就跳过。
3. **服务器在本地重新构建镜像**。CI 和服务器分别构建同一提交，镜像不在两者之间传输，构建时间和镜像 ID 可以不同。服务器需要 Git、Docker、Docker Compose、`flock`，以及访问 Git 远端、基础镜像与 npm 包源的网络。拉取或构建失败时原容器继续运行。
4. 构建成功后，脚本让当前服务进入排空，暂停建房。存在活动房间（含房主恢复期）或无法确认空闲时，取消切换并请求恢复接入。只有在通知观众并确认维护窗口后，才可显式设置 `ALLOW_ACTIVE_ROOMS=1` 跳过空闲检查。服务重启会结束内存中的房间。
5. [Compose](../docker-compose.yml) 用本机镜像替换单个容器，同时检查 `/health` 和 `/local-party/`。失败时尝试恢复上一个单容器标签，保留有标签的历史镜像。切换期间连接会短暂中断。

## 首次从双容器切换

先在服务器检查 `git status`，保留并处理本地修改，确认可快进到已验证的 `master`。旧脚本可能不支持排空或完整提交校验，首次切换前先在项目目录执行 `git pull --ff-only origin master`，再运行新脚本。确认反向代理已将页面和 Socket 都指向主机 3000 端口。

1. 用 `DEPLOY_COMMIT=<完整哈希> ./deploy.sh build` 先构建，旧服务可以继续运行。下列命令中的 `<完整哈希>` 都要替换成同一个已通过检查的 40 位提交哈希。
2. 新脚本检测到 `lp-frontend` 或 `lp-backend` 仍在运行时会停止切换。确认没有观影会话后，在维护窗口执行 `docker update --restart=no lp-frontend lp-backend` 和 `docker stop lp-frontend lp-backend`，释放端口并保留旧容器。
3. 运行 `TAG=<完整哈希> docker compose up -d --no-build --pull never --wait` 启动已构建的镜像，打开页面验证建房与加入。首次没有可自动恢复的单容器版本。如需恢复旧服务，先执行 `docker update --restart=no local-party` 和 `docker compose stop local-party`，再执行 `docker update --restart=always lp-backend lp-frontend` 和 `docker start lp-backend lp-frontend`。

## 常用操作

| 操作               | 命令                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------- |
| 手动发布已验证提交 | `DEPLOY_COMMIT=<完整哈希> ./deploy.sh`                                                 |
| 只构建已验证版本   | `DEPLOY_COMMIT=<完整哈希> ./deploy.sh build`                                           |
| 切换到本机已有镜像 | `./deploy.sh rollback <TAG>`                                                           |
| 查看状态和日志     | `docker compose ps`、`docker compose logs`                                             |
| 清理项目悬空镜像   | `./deploy.sh clean`                                                                    |
| 本机构建与独立冒烟 | `TAG=local docker compose build && pnpm smoke:container local`（需项目浏览器测试环境） |

## 服务端日志

在项目根目录查看最近 100 条并持续跟踪，按 Ctrl+C 结束查看。

```sh
docker compose logs --no-log-prefix --tail 100 -f local-party
```

应用每行输出一条 JSON，包含 UTC 时间 `time`、级别 `level`、事件名 `event` 和中文说明 `message`。先按发生时间找到告警，再用其中的 `room` 查看前后经过。下例第二条命令中的编号需换成日志里的值。

```sh
docker compose logs --no-log-prefix --since 1h local-party 2>&1 | grep -E '"level":"(warn|error)"'
docker compose logs --no-log-prefix --since 1h local-party 2>&1 | grep -F '"room":"a4f3086d12bc"'
```

| 排查问题                   | 先看哪些字段                                                                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 服务是否更新、是否还在维护 | `server.listening` 的 `port` 和 `commit`（构建时提供完整哈希才有）。`server.maintenance` 的 `action` 为 `drain` 或 `resume`，`activeRooms` 含恢复期房间。                                                           |
| 加入失败或房主变更         | `request.rejected` 的 `action` 和 `code` 区分密码错误、邀请过期、房满等。房间不存在时没有 `room`。房主断线后看 `room.left` 的 `reason`、`recoveryMs`，再找 `room.resumed` 或 `room.host_changed`。                  |
| 在线选片和换址失败         | `source.failed` 给出平台 `source`、阶段 `action`、耗时 `durationMs` 和错误码。缺密钥时 `reason=missing_api_key`，平台 HTTP 错误附 `status`。设备播放失败看 `media.playback_failed`，换址成功看 `source.refreshed`。 |
| 分享在哪一步结束           | 按 `transfer` 找到同一份邀请。看 `phase`（邀请、排队、已分配槽位）、`status` 和 `trigger`（发送端、接收端、离房或换片）。`transfer.started` 只说明已分配槽位。浏览器之间的连接和写入细节在聊天分享卡里。            |

`room` 和 `transfer` 是随机生成的日志编号，无法用来进房。`member` 是房内首次加入序号，同一身份恢复后保持不变。`revision` 区分房间的不同影片版本。应用日志不写入房号、昵称、IP、凭据、聊天和字幕内容、文件信息、视频链接或 WebRTC 信令。另有反向代理时，单独检查其访问日志是否保留邀请路径及查询参数。

### 配置级别和轮转

默认无需配置。可参考 [.env.example](../.env.example) 在项目根目录的 `.env` 中设置，或向启动 Compose 的进程注入同名环境变量。**进程环境优先**。变更在下次创建容器时生效。重建会结束内存中的房间，生产环境应按正常排空流程发布。

| 变量            | 默认值 | 作用                                                                                  |
| --------------- | ------ | ------------------------------------------------------------------------------------- |
| `LOG_LEVEL`     | `info` | 按 `debug`、`info`、`warn`、`error` 的顺序输出所选级别及以上。无效级别回退到 `info`。 |
| `LOG_MAX_SIZE`  | `10m`  | 单份日志达到该大小后轮转。使用正整数加 `k`、`m` 或 `g`，例如 `20m`。                  |
| `LOG_MAX_FILES` | `3`    | 保留的文件总数，填正整数。默认保留当前文件和最近两份压缩归档。                        |

例如，本机首次启动时可直接指定每份 20 MiB、保留 5 份，无需创建 `.env`。

```sh
TAG=local LOG_LEVEL=info LOG_MAX_SIZE=20m LOG_MAX_FILES=5 docker compose up -d --build --wait
```

Compose 把 `LOG_LEVEL` 传给 Node，把大小和份数交给 Docker 的 `local` 驱动。轮转后可继续用 `docker compose logs` 读取归档。超过份数后删除最旧的一份，删除容器也会删除它的全部日志。需跨发布留存时，提前用 `docker compose logs --no-log-prefix local-party > "$HOME/local-party-$(date +%Y%m%d-%H%M%S).ndjson" 2>&1` 导出。

直接运行 Node 时只使用 `LOG_LEVEL`。本地开发可以写入 `packages/server/.env`，也可以运行 `LOG_LEVEL=debug pnpm dev`。`debug` 增加播放操作、跟随状态变更和分享排队，所有级别都跳过心跳、测速和常规健康检查。`debug` 和 `info` 走标准输出，`warn` 和 `error` 走标准错误，留存由运行环境负责。

## HTTPS 与网络

远程访问应使用可信 HTTPS，将 `/local-party/` 与 `/socket.io/` 一起转发到主机 3000 端口，并支持 WebSocket 升级。主机不再发布 4000。健康详情和维护接口仅接收容器内回环请求。

排查构建超时时，先从服务器确认 Git 远端可访问，再检查 Docker 拉取 Node 基础镜像和构建阶段下载 npm 依赖的日志。若仅 npm 包源慢，本机可以用 `docker compose build --build-arg npm_config_registry=<可信包源地址>` 指定构建用的包源。这个参数不包含凭据，不影响运行容器。

哔哩哔哩点播需要 Node 进程能通过 HTTPS 访问 `api.bilibili.com`，浏览器能直连平台媒体域名。若部署另设 CSP，`media-src` 需保留本地 Blob 并允许 `https://*.bilivideo.com` 和 `https://*.akamaized.net`。无需配置 B 站账号或转发媒体请求。

大文件 OPFS 暂存、Web Locks 与系统文件句柄要求相应浏览器能力及安全上下文。普通局域网 HTTP 可通过系统选片，接收大文件时若站点允许写入 IndexedDB，可使用本地分块暂存。跨网络 P2P 依赖可用的 ICE 直连路径；目前不提供 TURN 中继。部署成功不意味着所有 NAT、代理或防火墙环境都能直连。按[测试规范](TESTING.md)验证浏览器及可控网络场景。

## YouTube 点播

1. 在 [Google Cloud 控制台](https://console.cloud.google.com/apis/library/youtube.googleapis.com)启用 YouTube Data API v3，创建仅允许调用该 API 的服务端密钥。固定出口可再限制来源 IP。留意查询配额。
2. 本地开发在 `packages/server/.env` 设置 `YOUTUBE_API_KEY` 后启动 `pnpm dev`。Compose 部署在项目根目录的 `.env` 或部署进程环境设置同名变量，后端容器在创建时读取。密钥只在后端运行时使用，不要设置为 `VITE_*`、提交到 Git 或写入镜像。未配置时不发起 YouTube 请求。未配置、密钥无效或配额耗尽时，房主粘贴 YouTube 链接会看到「暂不支持 YouTube 播放」，哔哩哔哩和本地影片仍可用。
3. 服务端需能访问 `https://youtube.googleapis.com`。每台观影设备都要能加载 YouTube 脚本、嵌入页面和媒体。自定义 CSP 时检查 `script-src`、`frame-src` 对 `https://www.youtube.com` 的许可及脚本依赖，封面预览需要 `img-src` 允许 `https://i.ytimg.com`。浏览器需能向嵌入页面提供站点来源，建议保留 `strict-origin-when-cross-origin`。禁止发送 Referer 可能导致播放器错误 153。
4. 上线前核对 [YouTube 开发者政策](https://developers.google.com/youtube/terms/developer-policies)、站点隐私披露及当地同意要求。用[真实平台验收步骤](TESTING.md#youtube-点播)在目标域名和两端实际网络验证。
