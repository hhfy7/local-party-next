# Docker 部署

一张镜像 `local-party-next:<TAG>`，一个容器 `local-party`，一个对外端口 `3000`。Node.js 在容器内监听 `4000`，同时提供 [放映室](http://localhost:3000/local-party/) 和同源的 `/socket.io/`。视频字节不经过业务服务端。

## 宿主机配置

每台机器只用仓库根目录的 `.env`，与 [docker-compose.yml](../docker-compose.yml) 同级。**普通观影和 SQLite 无需填写任何变量。**

| 要做什么 | 需要填写 |
| --- | --- |
| 临时调试后台 | 无。运行 [`pnpm dev:admin`](TESTING.md#本地后台调试)，自动登录，退出后清空数据 |
| 本机用 `pnpm dev` 登录后台 | 只填 [`LP_ADMIN_HASH`](#本地开发登录)，可信代理留空 |
| 网站通过同机 Nginx 登录后台 | 填 `LP_ADMIN_HASH`。为防止绕过代理并按访客 IP 限制登录，再配 [`LP_BIND_ADDRESS` 和 `LP_ADMIN_TRUSTED_PROXY`](#通过-nginx-访问管理后台) |
| 播放 YouTube | [`YOUTUBE_API_KEY`](#youtube-点播)，已通过部署用户环境提供时无需重复填写 |

首次按需从[模板](../.env.example)创建，已有文件直接编辑。终端同名变量优先。`.env` 由 Git 和镜像构建忽略。

```bash
cp -n .env.example .env
chmod 600 .env
```

修改后重启 `pnpm dev` 或[重建容器](#通过-nginx-访问管理后台)。[数据库路径](#sqlite-数据备份与恢复)和[日志](#服务端日志)按需调整。直接运行后端用 `LP_DATABASE` 指定文件，Compose 用 `LP_DATA_DIR` 指定宿主机目录。

## 构建产物

根目录的 [Dockerfile](../Dockerfile) 在构建阶段按锁文件安装依赖并执行 `pnpm build`。运行阶段使用相同版本的 Node.js 24，以普通用户运行 `node app.cjs`。运行目录分为程序、前端静态资源和独立数据目录。

| 镜像内路径     | 来源                           | 用途                                            |
| -------------- | ------------------------------ | ----------------------------------------------- |
| `/app/app.cjs` | `packages/server/dist/app.cjs` | 服务端代码、共享运行逻辑和 npm 依赖打成一个文件 |
| `/app/public/` | `packages/client/dist/`        | 前端入口、分块脚本、样式、图片和 `build-time.txt` |

运行数据写入 `/app/data/`，见 [SQLite 数据、备份与恢复](#sqlite-数据备份与恢复)。

本机试用运行 `TAG=local docker compose up -d --build --wait`。只需要后端时，在仓库根目录运行 `pnpm --filter @local-party/server build`，将 `app.cjs` 复制到装有 Node.js 24 的机器即可。运行 `node app.cjs` 默认监听 4000，可用 `PORT` 修改。设置 `CLIENT_DIST` 指向前端构建目录即可同时提供页面。密钥由进程环境或工作目录的 `.env` 提供。

### 用户如何收到前端更新

部署时整目录替换前端产物并重启服务，保留其中的 `build-time.txt`。构建镜像时只为公开目录 `/app/public` 补齐读取和目录访问权限，避免严格的宿主机 umask 使容器内的 node 用户读不到邀请封面。新打开或刷新的页面会重新验证入口 HTML，反向代理应保留入口的 `Cache-Control: no-cache`。已打开的页面在重连后检查版本，点击「立即刷新」才重新加载。首次上线此功能前已打开的页面需要先刷新一次。更新提示与[重启后续看](USAGE.md#服务更新后续看)互相独立。

## 管理入口与口令

只有部署者持有管理口令，房主与观众无需配置。未设置口令、哈希格式错误或可信代理 IP 格式无效时，管理接口返回 503，场次记录照常写入。建议本地和生产各生成一份独立口令。

### 本地开发登录

在仓库根目录准备好 [`.env`](#宿主机配置)，用 Node.js 24 在私密终端运行 `node scripts/admin-key.mjs generate`。无需自拟密码。

- `lp_` 开头的口令只显示一次，存入浏览器密码管理器，登录时使用。
- 将 `LP_ADMIN_HASH=...` 整行替换到 `.env`，不要写入明文。开发时保留 `LP_ADMIN_TRUSTED_PROXY=`。

运行 `node --env-file=.env scripts/admin-key.mjs verify`，按提示粘贴口令，输入不回显。验证通过后重启 `pnpm dev`，打开 [本地管理页](http://localhost:5173/admin)。端口以终端显示的 Local 地址为准。

遗失口令时重新生成并替换哈希。已有 24–256 字符的随机口令可用 [`node scripts/admin-key.mjs hash`](../scripts/admin-key.mjs) 生成校验值。直接注入环境变量时用 `node scripts/admin-key.mjs verify` 校验。

### 登录和反向代理

- 仅在 HTTPS 或本机回环地址登录。会话 Cookie 限 `/api/admin`，有效 8 小时，HttpOnly、SameSite=Strict，HTTPS 下附加 Secure。退出立即撤销本次会话。管理页没有生成、重置或找回口令的接口。
- 同一 IP 滚动 5 分钟内验证失败 5 次，立即禁止该 IP 登录 15 分钟。期间正确口令也不能登录，重试不会续期。成功清零。返回 429 和 `Retry-After` 秒数。同 IP 同时只校验一次，全服务最多两次并发，超出时提示稍后再试。已登录会话和观影不受影响。计数、封禁及会话只在进程内保存，重启清空，不写 IP 到 SQLite。共用同一出口的设备共享限额。

### 通过 Nginx 访问管理后台

以下适用于 Nginx 在 Docker 宿主机上直接接收访客 HTTPS 请求。前面还有 CDN 或其他代理时，先在受信入口核实访客 IP。

1. **配置 Nginx。** 保留 `/local-party/` 和 `/socket.io/`，把[管理接口规则](../deploy/nginx/local-party-admin.conf)放进同一个 HTTPS `server`。执行 `sudo nginx -t && sudo systemctl reload nginx`。不要记录请求体或 Cookie。
2. **编辑服务器配置。** 在仓库根目录的 `.env` 写入以下三行。用[生成器](#本地开发登录)单独生成生产口令，替换第一行。第三行填后端实际看到的直接代理 IP。

   ```dotenv
   LP_ADMIN_HASH=<生成的哈希>
   LP_BIND_ADDRESS=127.0.0.1
   LP_ADMIN_TRUSTED_PROXY=<直接代理 IP>
   ```

   `127.0.0.1` 限制整个站点只能从宿主机连接 3000，观众改用 HTTPS 网站。访客可以自填 `X-Forwarded-For`，所以 Nginx 必须覆盖该请求头，后端也只采信指定代理发来的地址。留空或地址不匹配时，多个访客可能共用登录限制。

   直接代理地址可能是 Docker 网桥网关。用下方命令查看候选值，核对容器收到的连接来源后再填。重建网络后重新核对，个人换网无需修改。

   ```bash
   docker inspect --format '{{range .NetworkSettings.Networks}}{{println .Gateway}}{{end}}' local-party
   ```

3. **检查并应用。** 运行 `node --env-file=.env scripts/admin-key.mjs verify` 和 `docker compose config --quiet`。首次上线走[部署流程](#从推送到上线)。仅改配置时，确认房间空闲后用当前镜像重建。重建会断开连接并注销管理会话，单独执行 `docker compose restart` 不会读取新配置。

   ```bash
   image=$(docker inspect --format '{{.Config.Image}}' local-party)
   TAG="${image#local-party-next:}" docker compose up -d --no-build --force-recreate --wait
   docker compose port local-party 4000
   ```

4. **验证。** 打开网站的 `/local-party/admin`，用生产口令登录。未登录访问 `/api/admin/live` 应返回 401。404 时检查转发路径和应用版本，503 时检查口令哈希及代理地址格式。

## SQLite 数据、备份与恢复

Node.js 24 自带 `node:sqlite`。单个后端进程用独立 Worker 独占数据库，无需安装 SQLite CLI、额外 npm 依赖或数据库服务。**挂载整个目录**，让数据库和事务日志在同一可写文件系统。不要共用同一个库运行多个副本。

| 环境               | 配置                                     | 实际位置                                                              |
| ------------------ | ---------------------------------------- | --------------------------------------------------------------------- |
| Compose 默认       | 保持 `LP_DATA_DIR` 为空                  | `party-data` 卷挂到 `/app/data`，默认项目名下的完整卷名为 `local-party-next_party-data` |
| Compose 宿主机目录 | 例如 `LP_DATA_DIR=/srv/local-party/data` | `/srv/local-party/data/local-party.sqlite`                            |
| 直接启动           | `LP_DATABASE` 可指定完整绝对文件名       | 默认 `~/.local/share/local-party/local-party.sqlite`                  |

首次使用宿主机目录时，在普通 Linux Docker 上为镜像内的 node 用户（UID/GID 1000）创建私有目录，例如 `sudo install -d -m 700 -o 1000 -g 1000 /srv/local-party/data`。Rootless 或启用用户映射的 Docker 按实际映射授权。存放在代码、前端静态目录和构建上下文之外。启动后可用 `docker compose exec -T local-party ls -l /app/data` 核对。不要用 `down -v` 更新服务。更改目录、卷名或 Compose 项目名不会自动迁移历史。原双容器沿用相同项目与卷时先停旧后端，避免同时持锁。

启动先检查独占锁、文件权限和结构版本。结构版本 1、2 和 3 在[同一事务](../packages/server/src/storage/migrations.ts)内升级到 4，保留已有记录。旧记录没有采集的房号、名称、昵称和任务摘要留空。遇到不支持的版本或不可写目录时启动失败，请核对目录、属主、空间及版本，保留原库排查。场次、关键事件和分享任务在结束 7 天后清理，中断且结束时间未知时从发现时起算。关房操作保留 30 天。启动时及每小时清理。新场次记录房间号、房间名、昵称、分享阶段和双端诊断摘要。历史不存 IP、个人播放采样、聊天、口令、片名、视频或播放链接。历史与短期快照分开保存。

**短期快照。** 同库的 `room_snapshots` 每场一行，覆盖保存[房间与播放状态](architecture/room.md#重启后恢复)。专用密钥文件 `local-party.sqlite.room-key` 首次启动时生成，权限 0600。保护整个数据目录，拿到库和密钥即可读取恢复数据。不要单独删除或替换密钥。快照不向管理历史开放，管理登录不会恢复。未过期快照需使用原卷及密钥才可恢复。

若还有待恢复的快照，密钥缺失、错误或快照校验失败会中止启动，回滚本次数据库事务，日志记录 `room_snapshot`。请保留原数据目录，尽快核对卷挂载并放回匹配的密钥，再重启服务。此操作不会延长原有的 5 分钟有效期。启动时先排除过期、已结束和有未决关房记录的快照。仅当没有待恢复快照且密钥文件不存在时，才会生成新密钥。

升级或迁移前确认房间空闲，记录镜像标签并停服。[备份脚本](../scripts/backup-admin.mjs)使用 SQLite 备份 API，从备份副本移除快照表，检查结构版本、完整性和外键，拒绝覆盖已有备份。下面的 Compose 示例先从停稳的容器导出整个目录，再用 Node.js 24 校验。直接启动时传入实际库文件和新备份路径即可。

```bash
archive=$(mktemp -d)
docker compose stop local-party
docker cp local-party:/app/data "$archive/source"
node scripts/backup-admin.mjs "$archive/source/local-party.sqlite" "$archive/backup.sqlite"
docker compose start local-party
```

导出的 source 目录包含密钥与快照，不能当作普通历史备份分发。把 backup.sqlite 和标签移到受保护的持久目录，按需清理临时副本。恢复时停服并保留原卷，在新目录中将备份命名为 `local-party.sqlite`，设置属主与权限，再修改 `LP_DATA_DIR` 并用匹配镜像重建。验证健康状态与管理页历史。不要混用原库日志和备份。部署脚本回滚只切换镜像，不降级数据库。若回滚镜像无法读取结构 4，使用升级前的备份并保留新库。

## 手动部署

在服务器的项目根目录运行 `./deploy.sh`。脚本会快进到本次从 `origin/master` 拉取的提交，以该提交的完整哈希构建并发布。只想构建时运行 `./deploy.sh build`。两种用法都要求当前分支为 `master` 且工作区干净。服务器上有未推送的提交时会拒绝发布。

手动部署不查询 GitHub Actions 的检查结果，可能发布仍在验证的版本。需要限定版本时运行 `DEPLOY_COMMIT=<完整哈希> ./deploy.sh`。显式传入空值或格式错误的哈希会报错，拉取后版本不符会跳过构建和切换。

CI 的 `verify` 任务会运行 `bash e2e/smoke/deploy-guards.sh`。在开发机可直接运行同一命令，用本地 Git 克隆和 Docker 命令替身检查手动快进、指定版本、工作区保护及活动房间保护。

## 从推送到上线

1. 每次推送到 `master` 都触发 [Deploy](../.github/workflows/deploy.yml)，部署串行执行。也可在 Actions 中选择 `master` 手动运行 Deploy。[完整测试](TESTING.md#github-actions)默认每三次推送运行一次，最后一条提交消息带 `[full ci]` 时也会运行。部署不等待测试结果。PR 和手动运行 Verify 都只验证。
2. Actions 通过 SSH 在服务器上运行 [deploy.sh](../deploy.sh)，用 `DEPLOY_COMMIT` 指定触发部署的提交。新发布会等待正在进行的检查或切换释放锁，取得锁后检查工作区干净、分支为 `master`，用 `git pull --ff-only origin master` 更新。如果已有更新的提交，就跳过旧版本，避免旧任务覆盖新版本。
3. **服务器在本地重新构建镜像**，不依赖 CI 产物。服务器需要 Git、Docker、Docker Compose、`flock`，以及访问 Git 远端、基础镜像与 npm 包源的网络。拉取或构建失败时原容器继续运行。
4. 推送及手动发布默认等空闲。手动运行 Deploy 可选 `idle` 或 `force`，服务器命令见[常用操作](#常用操作)。开关由 Bash 读取，写进 Compose 的 `.env` 不会生效。
5. [Compose](../docker-compose.yml) 用本机镜像替换单个容器，同时检查 `/health` 和 `/local-party/`。失败时尝试恢复上一个单容器标签，保留有标签的历史镜像。切换期间连接会短暂中断。脚本还会恢复接入并检查能否建房。

### 空闲自动发布与强制更新

首次从没有快照功能的版本升级，先等空闲并在服务器快进到新脚本。旧版不能保存进度，回滚到旧版也不能恢复原场。不要用强制更新跨越不兼容的协议或数据版本。

- **空闲发布**（默认）。活动房间含候场、待确认席位和房主保护期。有人时保留镜像并结束本次 SSH 操作，由服务器上的 `nohup` 任务每 60 秒检查一次。空闲时重新核对本地提交及远端 master，再短暂暂停建房并复查人数。若有人抢先建房就恢复接入继续等。两次检查之间释放锁。若检查时其他发布正在执行，后台任务跳过本轮。空闲模式不会自动转为强制。
- **强制更新**。跳过等待，暂停建房，有活动房间时先调用容器内 `POST /maintenance/checkpoint`。保存失败则恢复接入并退出。正常停服再保存最终进度。新服务先恢复有效场次，再开放连接。恢复依赖原卷和密钥，播放暂停等待房主。聊天、字幕和传输连接不会恢复。
- **待发记录**。Actions 输出“等待空闲”代表已排队。检查 `cat "$(git rev-parse --absolute-git-dir)/local-party.pending"` 查看提交和镜像标签，同目录的 `local-party-deploy.log` 记录后台结果。新发布取代旧申请，切换或执行回滚时撤销待发记录。回滚遇到有人会取消，不自动排队。用 `docker inspect -f '{{.Config.Image}}' local-party` 核对实际版本。
- **故障恢复**。后台进程需要部署账户能在 SSH 结束后继续运行并有 Git 访问权限。健康或远端检查失败时保留待发记录，每 60 秒重查，避免临时网络故障使待发版本一直搁置。主机重启或会话被清理时，待发文件可能还在，重新执行 `./deploy.sh pending` 可复查一次，也可由同账户的定时任务定期调用。要重新排队用 `./deploy.sh`。切换失败后先排查再发布，避免反复切换。新服务收到 drain 后若一直没有 resume，120 秒后自动恢复接入。

## 首次从双容器切换

先在服务器检查 `git status`，保留并处理本地修改，确认可快进到已验证的 `master`。旧脚本可能不支持排空或完整提交校验，首次切换前先在项目目录执行 `git pull --ff-only origin master`，再运行新脚本。确认反向代理已将页面和 Socket 都指向主机 3000 端口。

1. 用 `DEPLOY_COMMIT=<完整哈希> ./deploy.sh build` 先构建，旧服务可以继续运行。下列命令中的 `<完整哈希>` 都要替换成同一个已通过检查的 40 位提交哈希。
2. 新脚本检测到 `lp-frontend` 或 `lp-backend` 仍在运行时会停止切换。确认没有观影会话后，在维护窗口执行 `docker update --restart=no lp-frontend lp-backend` 和 `docker stop lp-frontend lp-backend`，释放端口并保留旧容器。
3. 运行 `TAG=<完整哈希> docker compose up -d --no-build --pull never --wait` 启动已构建的镜像，打开页面验证建房与加入。首次没有可自动恢复的单容器版本。如需恢复旧服务，先执行 `docker update --restart=no local-party` 和 `docker compose stop local-party`，再执行 `docker update --restart=always lp-backend lp-frontend` 和 `docker start lp-backend lp-frontend`。

## 常用操作

| 操作               | 命令                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------- |
| 拉取并发布 master  | `./deploy.sh`                                                                          |
| 强制更新 master | `ALLOW_ACTIVE_ROOMS=1 ./deploy.sh` |
| 检查并补发一次 | `./deploy.sh pending` |
| 仅拉取并构建       | `./deploy.sh build`                                                                    |
| 发布指定提交       | `DEPLOY_COMMIT=<完整哈希> ./deploy.sh`                                                 |
| 只构建已验证版本   | `DEPLOY_COMMIT=<完整哈希> ./deploy.sh build`                                           |
| 切换到本机已有镜像 | `./deploy.sh rollback <TAG>`                                                           |
| 查看状态和日志     | `docker compose ps`、`docker compose logs`                                             |
| 清理项目悬空镜像   | `./deploy.sh clean`                                                                    |
| 本机构建与独立冒烟 | `TAG=local docker compose build && pnpm smoke container local`（需项目浏览器测试环境） |

## Docker 与 npm 构建代理

当前 ECS 上，**Docker 拉取镜像和 npm 下载依赖分别配置代理**。手动发布和 GitHub Actions 的 SSH 发布都执行 [deploy.sh](../deploy.sh)，共用仓库里的 [docker-compose.yml](../docker-compose.yml)。无需额外的 Compose 文件或项目根目录的 `.env`。

| 阶段               | 当前 ECS 使用的配置                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| 拉取 Node 基础镜像 | [Docker 服务的 HTTP 和 HTTPS 代理](https://docs.docker.com/engine/daemon/proxy/)，不会自动传给构建步骤。            |
| 安装依赖           | 由 `LOCAL_PARTY_BUILD_PROXY` 指定。[Dockerfile](../Dockerfile) 先用 npm 安装 pnpm，再用 pnpm 按锁文件下载项目依赖。 |
| 运行网站           | Nginx 转发浏览器请求。应用容器不继承构建代理，YouTube 密钥单独注入。                                                |

### 服务器配置

当前 ECS 的代理只监听宿主机的 `127.0.0.1`。部署用户在 [Zsh 启动文件](https://zsh.sourceforge.io/Doc/Release/Files.html) `~/.zshenv` 中设置 `export LOCAL_PARTY_BUILD_PROXY=http://127.0.0.1:端口号`，端口号以本机代理为准。实际地址留在服务器。修改后重新登录，手动登录和非交互 SSH 都会读取该文件。

普通容器的 `127.0.0.1` 指向容器自己。变量非空时，Compose 只为[构建步骤使用宿主机网络](https://docs.docker.com/reference/compose-file/build/#network)，并把该地址作为 `HTTP_PROXY` 和 `HTTPS_PROXY` 传给 [npm](https://docs.npmjs.com/cli/v11/using-npm/config/#https-proxy) 和 [pnpm](https://pnpm.io/10.x/npmrc#https-proxy)。构建步骤可以访问宿主机本地服务，只对可信代码启用。其他机器和 GitHub 验证任务可留空，使用默认构建网络。无需开放代理端口或重启 Docker 服务。

### 检查与排错

在服务器仓库根目录执行以下命令。只输出配置状态，不打印代理地址或 YouTube 密钥。

```sh
docker info --format 'Docker 拉取镜像的 HTTPS 代理 {{if .HTTPSProxy}}已配置{{else}}未配置{{end}}'
docker compose config --quiet
docker compose build --print | python3 -c '
import json, sys
build = json.load(sys.stdin)["target"]["local-party"]
args = build.get("args", {})
print("构建网络", build.get("network", "default"))
print("构建代理", "已配置" if args.get("HTTP_PROXY") and args.get("HTTPS_PROXY") else "未配置")
'
```

本机代理启用时应看到 `host` 和「已配置」。这只能确认构建参数。需要实际下载验证时，使用 `TAG=proxy-check docker compose build --no-cache local-party` 单独构建测试镜像，不替换运行容器。正常发布仍用 `./deploy.sh`。

若拉取基础镜像失败，检查 Docker 服务的代理。若日志停在 `npm install` 或 `pnpm install`，检查构建参数和本机代理。可用 `LOCAL_PARTY_BUILD_PROXY= TAG=direct-check docker compose build --no-cache local-party` 临时对比直连。更换包源会改变下载地址，代理只改变访问路径。临时指定包源可用 `docker compose build --build-arg npm_config_registry=<可信包源地址>`，不要在地址中写入凭据。

## 服务端日志

首页「房间管理」进入实时看板，房内「管理本场」打开当前场次。管理口令与房主权限独立。可[按房号和昵称检索](#按房号和昵称检索)，再用分享编号追查全过程。历史搜索词会进入管理地址的查询参数，反向代理和日志采集器应避免记录这些参数。

- `room.renamed` 保留新旧昵称。`media.issue` 与 `media.recovered` 标记播放异常变化。
- `transfer.queued`、`transfer.started`、`transfer.retry`、`transfer.first_write` 依次标记排队、分配槽位、重试与首次写入。`transfer.retry` 的可选 `reason` 是发送端报告的[重试触发条件](COMMUNICATION_PROTOCOL.md#webrtc-文件)，无法单凭它定位网络故障。`transfer.stalled` 和 `transfer.resumed` 对应写入停滞和恢复，`transfer.feedback_missing` 和 `transfer.feedback_received` 只说明是否收到反馈。
- 终态的 `durationMs` 从邀请起算，`connectMs` 从槽位分配起算。失败时查看 `senderRound`、`receiverRound` 和各自的 `Tested`、`Incoming`、`Responded`、`Succeeded` 后缀字段，单位为路径组数，缺失不等于零。只有同轮证据完整才可判断双方都未收到应答。

在项目根目录查看最近 100 条并持续跟踪，按 Ctrl+C 结束查看。

```sh
docker compose logs --no-log-prefix --tail 100 -f local-party
```

应用每行输出一条 JSON，包含 UTC 时间 `time`、级别 `level`、事件名 `event` 和中文说明 `message`。先按发生时间找到告警，再用其中的 `room` 查看前后经过。可以从管理看板或历史详情复制房间、分享日志编号，替换下例中的 12 位编号。旧场次没有这些引用。

```sh
docker compose logs --no-log-prefix --since 1h local-party 2>&1 | grep -E '"level":"(warn|error)"'
docker compose logs --no-log-prefix --since 1h local-party 2>&1 | grep -F '"room":"a4f3086d12bc"'
docker compose logs --no-log-prefix --since 1h local-party 2>&1 | grep -F '"transfer":"302cd176a8fe"'
```

| 排查问题                   | 先看哪些字段                                                                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 服务是否更新、是否还在维护 | `server.listening` 的 `port` 和 `commit`（构建时提供完整哈希才有）。`server.maintenance` 的 `action` 为 `drain` 或 `resume`，`activeRooms` 含恢复期房间。                                                           |
| 加入失败或房主变更         | `request.rejected` 的 `action` 和 `code` 区分密码错误、邀请过期、房满等。房间不存在时没有 `room`。房主断线后看 `room.left` 的 `reason`、`recoveryMs`，再找 `room.resumed` 或 `room.host_changed`。                  |
| 在线选片和换址失败         | `source.failed` 给出平台 `source`、阶段 `action`、耗时 `durationMs` 和错误码。缺密钥时 `reason=missing_api_key`，平台 HTTP 错误附 `status`。设备播放失败看 `media.playback_failed`，换址成功看 `source.refreshed`。 |
| 分享在哪一步结束           | 按 `transfer` 找到同一份邀请。看 `phase`（邀请、排队、已分配槽位）、`status` 和 `trigger`（发送端、接收端、邀请超时、接收者已匹配、离房、换片或管理员关房）。`transfer.started` 只说明已分配槽位。查看管理页双端诊断或聊天分享卡。            |

`room` 和 `transfer` 是随机生成的日志编号，无法用来进房。`member` 是房内首次加入序号，同一身份恢复后保持不变。`revision` 区分房间的不同影片版本。房间上下文含 `roomCode` 和 `roomName`，成员事件带 `memberName`，分享带 `senderName`、`receiverName` 和两端场内序号。日志按容量轮转，与场次的 7 天保留期独立。限制主机日志、备份和采集端权限，对外提供前删除昵称、房号和房名。应用日志不写入 IP、凭据、聊天和字幕内容、文件信息、视频链接或 WebRTC 信令。另有反向代理时，单独检查其访问日志是否保留邀请路径及查询参数。

- 入房确认成功才发出 `room.created`、`room.joined` 或 `room.resumed`。未确认席位释放时 `room.left` 含 `confirmed=false` 和 `departure`，例如 `timeout`。
- 请求的 `phase`、`result` 和 `durationMs` 对应历史中的阶段、结果和耗时。`upstream=false` 表示尚未发出平台请求。设备恢复首帧记录 `media.frame_recovered`，恢复同步播放记录 `media.resumed`，首次共同开播记录 `media.together`。
- 分享失败用 `side`、`step` 和 `failure` 对照历史任务。比如 `receiver`、`preparing`、`quota` 表示接收端准备存储时空间不足。`phase` 表示服务端分配状态，`step` 表示具体传输步骤。两者可以不同。
- `transfer.rejoined` 表示原页面在保护期内重新入房，服务端已恢复双方信令。它无法证明文件通道已恢复。查看 `transfer.ended` 或 `transfer.failed` 的 `iceRestarts`，0 表示没有转发重启请求对应的 offer，1 或 2 表示已尝试的重启轮次。候选计数跨轮累计。`transfer.failed` 的 `senderMappedRound` 和 `receiverMappedRound` 分别表示最后一次转发该端独立 srflx 候选时的轮次，0 为首轮。缺少字段表示未在独立候选消息中看到映射地址。只记录轮次，不保存地址。
- 可从失败卡的「复制详情」取得 `transfer` 对应的分享日志编号。已分配槽位的 `transfer.failed` 另有 `offerForwarded`、`answerForwarded` 和 `senderCandidates`、`receiverCandidates`。后两项只数独立转发的非空候选消息，不统计描述里自带的候选。转发不保证对端收到或成功应用。浏览器提供的 `checkpoint` 只描述报告端当时在等什么，按[排查表](testing/transfer.md)与卡片对照。常规日志级别即可检索，不记录地址、候选原文、文件字节数或卡片文本。
- `admin.room_closed` 对每次关房只记录一次，含固定原因、影响人数、任务数和结果是否已落库的 `recorded`。若为假，稍后在管理页复核操作结果。写入意图后影响对象改变会记录 `admin.close_changed`。

管理配置错误会记录 `admin.disabled`，错误码区分哈希和受信代理，日志不含配置值。管理员关房中止分享时，`transfer.ended` 的 `trigger` 为 `admin_close`。

### 按房号和昵称检索

在仓库根目录运行，需安装 jq。示例使用虚构数据。先按房号和昵称找当时的一笔，再用分享编号跨改名查全过程。只按房号和时间可能遇到复用。

```sh
docker compose logs --no-log-prefix --since 1h local-party 2>&1 |
  jq -Rr --arg room '53821' --arg name '小林' '
    fromjson? | select(.roomCode == $room and
      ([.memberName,.senderName,.receiverName,.previousName] | index($name))) |
    [.time,.roomName,.room,.transfer,.event,.message] | @tsv'

docker compose logs --no-log-prefix --since 1h local-party 2>&1 |
  jq -Rr --arg id '302cd176a8fe' '
    fromjson? | select(.transfer == $id) |
    [.time,.senderName,.receiverName,.event,.step,.checkpoint,.message] | @tsv'
```

### 判断场次存储是否可用

在容器内执行 `node -e "fetch('http://127.0.0.1:4000/health').then(r => r.json()).then(console.log)"`。HTTP 200 和 `ready` 表示进程仍提供服务。建房还要看 `canCreateRoom`，它要求不在排空且 `storageWritable` 为真。已有房间在写入故障期间仍可观影。不要让存活检查因为暂时不可写而自动重启并打断观影。

| 事件 | 如何判断和处理 |
| --- | --- |
| `server.start_failed` | 数据库错误码包括 `room_snapshot`（检查原卷、密钥及快照）、`schema`（结构版本）、`locked`（独占冲突）、`permission`、`open`、`readonly`、`full`、`io` 和 `corrupt`。先检查版本、卷、权限和剩余空间，保留原库。 |
| `storage.unavailable` | 首次失败记录 `action` 和错误分类。查看 `pendingWrites` 了解等待确认或补写的记录批数，每 3 秒自动尝试恢复。 |
| `storage.backlog_dropped` | 本次故障首次丢弃批次时报警。查看 `dropped` 了解本次累计丢弃量，受影响场次历史可能不完整。 |
| `storage.recovered` | 已完成探测与补写。`durationMs` 为故障毫秒数，`replayed`、`dropped` 为整个故障窗口的补交和丢弃批数。 |
| `storage.worker_exited` | `storageWorkerAlive=false` 时线程不会自行重建。先排空观影，检查卷并重启，核对历史中断标记。无法继续保存进度，重启最多恢复到最后一份有效快照。 |
| `storage.unsaved`、`server.stop_timeout` | 退出时尚有积压或超过五秒关闭期限。检查 `pendingWrites` 和 `dropped`，不要把中断场次的最后活动时间当成实际结束时间。 |


### 配置级别和轮转

默认无需配置。可参考 [.env.example](../.env.example) 在项目根目录的 `.env` 中设置，或向启动 Compose 的进程注入同名环境变量。**进程环境优先**。变更在下次创建容器时生效。重建会断开连接，需要避免打断观影时使用默认的空闲发布。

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

直接运行 Node 时只使用 `LOG_LEVEL`。本地开发可以写入 `.env`，也可以运行 `LOG_LEVEL=debug pnpm dev`。`debug` 增加播放操作、跟随状态变更和分享排队，所有级别都跳过心跳、测速和常规健康检查。`debug` 和 `info` 走标准输出，`warn` 和 `error` 走标准错误，留存由运行环境负责。

## HTTPS 与网络

远程访问应使用可信 HTTPS，将 `/local-party/` 、`/api/admin/` 与 `/socket.io/` 一起转发到主机 3000 端口，并支持 WebSocket 升级。主机不再发布 4000。健康详情和维护接口仅接收容器内回环请求。

**站外邀请预览**　代理只接受本站域名或 IP，为 `/local-party/` 保留对外 Host 和端口（Nginx 使用 `proxy_set_header Host $http_host;`）。[房间路由](../packages/server/src/application.ts)忽略转发头，公网生成 HTTPS 绝对网址，回环测试地址 `localhost`、`127.0.0.1` 和 `[::1]` 使用 HTTP。勿将不同路径或查询参数的房间页面合并缓存。

用无密码测试房检查首次 GET 的 HTML。无需登录或运行脚本就能读到 `og:title`、`og:type`、`og:url`、`og:image`、摘要、站点名和语言。只有 `og:url` 包含邀请原有的房号与场次，排除其他参数和免密片段。无效或重复的场次参数不生成卡片。标题、摘要与图片固定，不查询房间或影片。封面 `/local-party/invite.jpg` 应可匿名获取，返回 1200 × 630 的 `image/jpeg`。确保平台可访问 HTTPS 页面和图片。不要把免密链接提交给预览调试服务。平台试发步骤见[验收清单](TESTING.md#从建房到开播的验收)。

Archive 和 Commons 只需业务服务器能通过 HTTPS 访问 `archive.org/metadata/` 与 `commons.wikimedia.org/w/api.php`。MP4、WebM、HLS、作品视频和封面由浏览器直连外部站点。部署附加的 CSP 与[客户端媒体和封面规则](../packages/client/index.html)须同时满足。通用直链按公开 HTTPS 和实际播放条件准入。限制 `connect-src` 的部署须允许所需公网来源，并保留房间 Socket。通用 MP4/WebM/HLS 的浏览器本地读取使用同源 Service Worker 与临时 Blob，请允许 `worker-src 'self' blob:`、`media-src 'self' blob:` 及 Worker 读取 Blob；原有平台在 CSP 中列出的来源也应保留。源站需允许 CORS，支持 HTTP Range 的文件宜通过 `Access-Control-Expose-Headers: Content-Range` 公开范围；未暴露时会尝试按完整文件长度复核。HLS 清单、音轨和分片须同源。通用来源的请求省略凭据、禁止重定向，要求浏览器支持限制实际目的地址为公网。旧的[原生媒体主机](../packages/shared/src/publicMediaHosts.json)仅为已有来源保留原生加载兼容。要让大 MP4 或 WebM 支持晚加入，在媒体源站允许观影站点跨域读取，用随文件内容变化的强 ETag 标识版本，并以 `Access-Control-Expose-Headers: ETag` 公开它。

哔哩哔哩点播需要 Node 进程能通过 HTTPS 访问 `api.bilibili.com`，浏览器能直连平台媒体域名。若部署另设 CSP，`media-src` 需保留本地 Blob 并允许 `https://*.bilivideo.com` 和 `https://*.akamaized.net`。无需配置 B 站账号或转发媒体请求。

大文件 OPFS 暂存、Web Locks 与系统文件句柄要求相应浏览器能力及安全上下文。普通局域网 HTTP 可通过系统选片，接收大文件时若站点允许写入 IndexedDB，可使用本地分块暂存。跨网络 P2P 依赖可用的 ICE 直连路径；目前不提供 TURN 中继。部署成功不意味着所有 NAT、代理或防火墙环境都能直连。按[测试规范](TESTING.md)验证浏览器及可控网络场景。

## 分享链接和外部封面

哔哩哔哩短链需要服务端能向 `bili2233.cn` 和 `b23.tv` 发送 HTTPS HEAD，并读取返回的 Location。无需开放任意跳转目标。若出口不允许 HEAD，可粘贴 BV 详情页。房主预览和未关闭聊天封面的浏览器需要直接访问 `i` 加数字的 `hdslb.com` 子域或 `i.ytimg.com`。图片加载失败不影响选片。

## YouTube 点播

1. 在 [Google Cloud 控制台](https://console.cloud.google.com/apis/library/youtube.googleapis.com)启用 YouTube Data API v3，创建仅允许调用该 API 的服务端密钥。固定出口可再限制来源 IP。发送推荐也会查询视频信息并消耗配额。同一场次短期复用推荐摘要，房主确认选片会独立校验。
2. 本地开发在 `.env` 设置 `YOUTUBE_API_KEY` 后启动 `pnpm dev`。当前 ECS 从部署用户的环境读取同名变量，Compose 在创建后端容器时注入。密钥只在后端运行时使用，不要设置为 `VITE_*`、提交到 Git 或写入镜像。未配置时不发起 YouTube 请求。未配置、密钥无效或配额耗尽时，房主粘贴 YouTube 链接会看到「暂不支持 YouTube 播放」，哔哩哔哩和本地影片仍可用。
3. 服务端需能访问 `https://youtube.googleapis.com`。每台观影设备都要能加载 YouTube 脚本、嵌入页面和媒体。自定义 CSP 时检查 `script-src`、`frame-src` 对 `https://www.youtube.com` 的许可及脚本依赖，封面预览需要 `img-src` 允许 `https://i.ytimg.com`。浏览器需能向嵌入页面提供站点来源，建议保留 `strict-origin-when-cross-origin`。禁止发送 Referer 可能导致播放器错误 153。
4. 上线前核对 [YouTube 开发者政策](https://developers.google.com/youtube/terms/developer-policies)、站点隐私披露及当地同意要求。用[真实平台验收步骤](testing/online.md#youtube-点播)在目标域名和两端实际网络验证。
