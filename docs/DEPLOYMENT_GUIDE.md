# Docker 部署

一张镜像 `local-party-next:<TAG>`，一个容器 `local-party`，一个对外端口 `3000`。Node.js 在容器内监听 `4000`，同时提供 [放映室](http://localhost:3000/local-party/) 和同源的 `/socket.io/`。视频字节不经过业务服务端。

## 构建产物

根目录的 [Dockerfile](../Dockerfile) 在构建阶段按锁文件安装依赖并执行 `pnpm build`。运行阶段使用相同版本的 Node.js 24，以普通用户运行 `node app.cjs`。应用目录仅包含以下两项。

| 镜像内路径     | 来源                           | 用途                                            |
| -------------- | ------------------------------ | ----------------------------------------------- |
| `/app/app.cjs` | `packages/server/dist/app.cjs` | 服务端代码、共享运行逻辑和 npm 依赖打成一个文件 |
| `/app/public/` | `packages/client/dist/`        | 前端入口、分块脚本、样式和图片                  |

本机试用运行 `TAG=local docker compose up -d --build --wait`。只需要后端时，在仓库根目录运行 `pnpm --filter @local-party/server build`，将 `app.cjs` 复制到装有 Node.js 24 的机器即可。运行 `node app.cjs` 默认监听 4000，可用 `PORT` 修改。设置 `CLIENT_DIST` 指向前端构建目录即可同时提供页面。密钥由进程环境或工作目录的 `.env` 提供。

## 手动部署

在服务器的项目根目录运行 `./deploy.sh`。脚本会快进到本次从 `origin/master` 拉取的提交，以该提交的完整哈希构建并发布。只想构建时运行 `./deploy.sh build`。两种用法都要求当前分支为 `master` 且工作区干净。服务器上有未推送的提交时会拒绝发布。

手动部署不查询 GitHub Actions 的检查结果，可能发布仍在验证的版本。需要限定版本时运行 `DEPLOY_COMMIT=<完整哈希> ./deploy.sh`。显式传入空值或格式错误的哈希会报错，拉取后版本不符会跳过构建和切换。

在开发机上运行 `bash e2e/smoke/deploy-guards.sh`，用本地 Git 克隆和 Docker 命令替身检查手动快进、指定版本、工作区保护及活动房间保护。

## 从推送到上线

1. [GitHub Actions](../.github/workflows/deploy.yml) 对 `work` 和 `master` 执行代码检查、单测、浏览器测试、生产构建和冒烟、真实 P2P，再用完整提交哈希标记镜像并执行[单容器冒烟](../e2e/smoke/container.sh)。PR 只验证。
2. `master` 通过后，Actions 通过 SSH 在服务器上运行 [deploy.sh](../deploy.sh)，用 `DEPLOY_COMMIT` 指定通过验证的提交。脚本取得发布锁，检查工作区干净、分支为 `master`，用 `git pull --ff-only origin master` 更新。提交与通过检查的哈希不一致就跳过。
3. **服务器在本地重新构建镜像**。CI 和服务器分别构建同一提交，镜像不在两者之间传输，构建时间和镜像 ID 可以不同。服务器需要 Git、Docker、Docker Compose、`flock`，以及访问 Git 远端、基础镜像与 npm 包源的网络。拉取或构建失败时原容器继续运行。
4. 手动发布、Actions 发布和回滚默认都允许在有人观影时替换容器。替换会断开当前连接，内存中的房间和聊天记录随之清空。需要保护会话时运行 `ALLOW_ACTIVE_ROOMS=0 ./deploy.sh`，脚本会暂停建房并检查当前服务，有活动房间或无法确认空闲时取消切换并请求恢复接入。
5. [Compose](../docker-compose.yml) 用本机镜像替换单个容器，同时检查 `/health` 和 `/local-party/`。失败时尝试恢复上一个单容器标签，保留有标签的历史镜像。切换期间连接会短暂中断。

## 首次从双容器切换

先在服务器检查 `git status`，保留并处理本地修改，确认可快进到已验证的 `master`。旧脚本可能不支持排空或完整提交校验，首次切换前先在项目目录执行 `git pull --ff-only origin master`，再运行新脚本。确认反向代理已将页面和 Socket 都指向主机 3000 端口。

1. 用 `DEPLOY_COMMIT=<完整哈希> ./deploy.sh build` 先构建，旧服务可以继续运行。下列命令中的 `<完整哈希>` 都要替换成同一个已通过检查的 40 位提交哈希。
2. 新脚本检测到 `lp-frontend` 或 `lp-backend` 仍在运行时会停止切换。确认没有观影会话后，在维护窗口执行 `docker update --restart=no lp-frontend lp-backend` 和 `docker stop lp-frontend lp-backend`，释放端口并保留旧容器。
3. 运行 `TAG=<完整哈希> docker compose up -d --no-build --pull never --wait` 启动已构建的镜像，打开页面验证建房与加入。首次没有可自动恢复的单容器版本。如需恢复旧服务，先执行 `docker update --restart=no local-party` 和 `docker compose stop local-party`，再执行 `docker update --restart=always lp-backend lp-frontend` 和 `docker start lp-backend lp-frontend`。

## 常用操作

| 操作               | 命令                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------- |
| 拉取并发布 master  | `./deploy.sh`                                                                          |
| 仅拉取并构建       | `./deploy.sh build`                                                                    |
| 发布指定提交       | `DEPLOY_COMMIT=<完整哈希> ./deploy.sh`                                                 |
| 只构建已验证版本   | `DEPLOY_COMMIT=<完整哈希> ./deploy.sh build`                                           |
| 切换到本机已有镜像 | `./deploy.sh rollback <TAG>`                                                           |
| 查看状态和日志     | `docker compose ps`、`docker compose logs`                                             |
| 清理项目悬空镜像   | `./deploy.sh clean`                                                                    |
| 本机构建与独立冒烟 | `TAG=local docker compose build && pnpm smoke:container local`（需项目浏览器测试环境） |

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
