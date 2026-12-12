# Docker 部署

一张镜像 `local-party-next:<TAG>`，一个容器 `local-party`，一个对外端口 `3000`。Node.js 在容器内监听 `4000`，同时提供 [放映室](http://localhost:3000/local-party/) 和同源的 `/socket.io/`。视频字节不经过业务服务端。

## 宿主机配置

本地开发和 Docker Compose 都使用仓库根目录的 `.env`，与 [docker-compose.yml](../docker-compose.yml) 同级。每台机器保留自己的配置。首次从[模板](../.env.example)创建同级的 `.env`。已有文件时直接编辑，保留原来的密钥和路径。

```bash
cp -n .env.example .env
chmod 600 .env
```

在该目录执行 `docker compose up` 时，Compose 会自动读取 `.env`。[部署脚本](../deploy.sh)也会先进入项目根目录再调用 Compose。模板本身不会自动生效。同名的终端环境变量优先，模板中的配置也都可通过部署用户的环境提供。`.env` 由宿主机保管，Git 和镜像构建均忽略它。

例如，使用宿主机目录保存数据库，且 Nginx 或 Caddy 直接运行在同一台宿主机上，可以在 `.env` 中填入以下两行。首次启动前按[目录权限说明](#sqlite-数据备份与恢复)准备目录。已有历史时先备份并迁移。

```dotenv
LP_DATA_DIR=/srv/local-party/data
LP_BIND_ADDRESS=127.0.0.1
```

- **数据库**。Compose 将宿主机目录挂载到容器的 `/app/data`。应用在容器内使用固定文件名，宿主机上对应 `/srv/local-party/data/local-party.sqlite`。留空时使用 Docker 管理的命名卷。不要在根目录 `.env` 用 `LP_DATABASE` 指定宿主机路径。
- **访问范围**。`127.0.0.1:3000` 只接受宿主机本地访问，反向代理可转发到 `http://127.0.0.1:3000`。手机不能再通过服务器 IP 直连 3000，仍可通过代理的 HTTPS 域名访问。若代理在另一个容器内，它的 `127.0.0.1` 指向自己。需要从其他设备直连时可填宿主机的局域网 IPv4 地址，留空则在所有 IPv4 网卡发布端口，注意限制防火墙和云安全组。此设置影响放映室、管理页和 Socket 连接。
- **服务端配置**。日志级别和文件轮转见[服务端日志](#服务端日志)。Compose 将 `LP_ADMIN_HASH`、`LP_ADMIN_TRUSTED_PROXY` 和 `YOUTUBE_API_KEY` 传给容器。管理口令及反代后的 IP 识别见[登录和反向代理](#登录和反向代理)。`LP_BIND_ADDRESS` 不决定管理权限，也不能用于推断可信代理地址。

保存后可运行 `docker compose config --quiet` 检查配置语法。修改上述配置无需重打镜像，按[口令轮换步骤](#管理入口与口令)用原镜像重建容器即可。重建会结束活动房间，`docker compose restart` 不会应用新配置。启动后用以下命令核对实际端口与挂载位置，避免打印含密钥的完整配置。

```bash
docker compose port local-party 4000
docker inspect --format '{{range .Mounts}}{{if eq .Destination "/app/data"}}{{.Type}} {{.Source}} -> {{.Destination}}{{end}}{{end}}' local-party
```

本地运行 `pnpm dev` 时，只有后端读取根目录的 `.env`。修改后重启开发服务。同一台机器上的开发服务和 Compose 共用管理口令、可信代理、YouTube 密钥和日志级别。直接运行后端用 `LP_DATABASE` 指定 SQLite 文件，Compose 用 `LP_DATA_DIR` 指定挂载目录，两者默认分别存储。

## 构建产物

根目录的 [Dockerfile](../Dockerfile) 在构建阶段按锁文件安装依赖并执行 `pnpm build`。运行阶段使用相同版本的 Node.js 24，以普通用户运行 `node app.cjs`。运行目录分为程序、前端静态资源和独立数据目录。

| 镜像内路径     | 来源                           | 用途                                            |
| -------------- | ------------------------------ | ----------------------------------------------- |
| `/app/app.cjs` | `packages/server/dist/app.cjs` | 服务端代码、共享运行逻辑和 npm 依赖打成一个文件 |
| `/app/public/` | `packages/client/dist/`        | 前端入口、分块脚本、样式、图片和 `build-time.txt` |

运行数据写入 `/app/data/`，见 [SQLite 数据、备份与恢复](#sqlite-数据备份与恢复)。

本机试用运行 `TAG=local docker compose up -d --build --wait`。只需要后端时，在仓库根目录运行 `pnpm --filter @local-party/server build`，将 `app.cjs` 复制到装有 Node.js 24 的机器即可。运行 `node app.cjs` 默认监听 4000，可用 `PORT` 修改。设置 `CLIENT_DIST` 指向前端构建目录即可同时提供页面。密钥由进程环境或工作目录的 `.env` 提供。

### 用户如何收到前端更新

部署时整目录替换前端产物并重启服务，保留其中的 `build-time.txt`。新打开或刷新的页面会重新验证入口 HTML，反向代理应保留入口的 `Cache-Control: no-cache`。已打开的页面在重连后检查版本，点击「立即刷新」才重新加载。首次上线此功能前已打开的页面需要先刷新一次。更新提示不改变容器替换时已有房间会结束的行为。

## 管理入口与口令

只有部署者持有管理口令，房主与观众无需配置。未设置口令、哈希格式错误或可信代理 IP 格式无效时，管理接口返回 503，场次记录照常写入。建议本地和生产各生成一份独立口令。

### 本地开发登录

在仓库根目录用 Node.js 24 执行。已有 `.env` 时跳过复制，保留其他配置。

```bash
cp -n .env.example .env
chmod 600 .env
node scripts/admin-key.mjs generate
```

[生成器](../scripts/admin-key.mjs)直接使用 32 字节安全随机数，无需输入密码。请在私密终端运行，分别保存两行输出。

- **以 `lp_` 开头的 46 个字符**是登录口令。只显示一次，先存入浏览器密码管理器，登录管理页时填这一串。不要发到聊天，也不要写进配置、命令参数或 URL。
- **以 `LP_ADMIN_HASH=` 开头的一整行**包含随机盐和 scrypt 校验值。用它替换 `.env` 中原有的同名行。保留一行即可。开发时 `LP_ADMIN_TRUSTED_PROXY=` 留空，[Vite](../packages/client/vite.config.ts) 已转发管理请求，无需安装或配置 Nginx。

保存后执行下列命令，粘贴刚才保存的登录口令，按回车。输入不回显。确认匹配后启动或重启开发服务。

```bash
node --env-file=.env scripts/admin-key.mjs verify
pnpm dev
```

打开 [本地管理页](http://localhost:5173/admin)。如果 Vite 另选了端口，在终端显示的 Local 地址后加 `/admin`。遗失口令时重新生成并替换哈希，服务启动不会自动生成或重置口令。若要对密码管理器已有的随机口令计算哈希，运行 `node scripts/admin-key.mjs hash`，交互输入 24–256 个字符，将输出填到 `LP_ADMIN_HASH=` 后。直接注入环境变量时用 `node scripts/admin-key.mjs verify` 校验。

### 登录和反向代理

- 仅在 HTTPS 或本机回环地址登录。会话 Cookie 限 `/api/admin`，有效 8 小时，HttpOnly、SameSite=Strict，HTTPS 下附加 Secure。退出立即撤销本次会话。管理页没有生成、重置或找回口令的接口。
- 同一 IP 滚动 5 分钟内验证失败 5 次，立即禁止该 IP 登录 15 分钟。期间正确口令也不能登录，重试不会续期。成功清零。返回 429 和 `Retry-After` 秒数。同 IP 同时只校验一次，全服务最多两次并发，超出时提示稍后再试。已登录会话和观影不受影响。计数、封禁及会话只在进程内保存，重启清空，不写 IP 到 SQLite。共用同一出口的设备共享限额。

### 通过 Nginx 访问管理后台

**为什么要填可信代理？** 访客可以自行发送 `X-Forwarded-For`。Nginx 先用自己看到的访客 IP 覆盖这个请求头，后端再用 `LP_ADMIN_TRUSTED_PROXY` 核对请求是否来自指定代理。只有匹配时才按请求头中的最后一个 IP 计数，此时头缺失或无效会拒绝登录。留空或地址不匹配时按直接连接来源计数，多名访客可能一起被限制登录。更换手机或 Wi-Fi 不用改配置。

下面适用于宿主机 Nginx 直接接收公网 HTTPS 请求，Compose 在同一台机器发布 3000 端口的情况。前面还有 CDN 或其他代理时，先在受信入口核实客户端地址。

1. **先配置 Nginx。** 保留现有的 `/local-party/` 和 `/socket.io/`。把 [管理接口转发规则](../deploy/nginx/local-party-admin.conf) 的内容加到同一个 HTTPS `server { ... }` 里，与已有的 `location` 平级。页面在 `/local-party/admin`，登录和数据请求走 `/api/admin/`。只转发页面会导致接口 404。不要记录请求体或 Cookie。在使用 systemd 的服务器执行 `sudo nginx -t && sudo systemctl reload nginx`。
2. **确认访问入口和代理地址。** 确认观众都从网站访问后，在[仓库根目录的 `.env`](#宿主机配置) 设置 `LP_BIND_ADDRESS=127.0.0.1`，让外部无法绕过 Nginx 直连 3000。原来直接用 IP 加 3000 访问的人需要改用网站。用下方命令查看 Docker 网桥网关。它是候选值，需与容器内后端实际看到的直接代理地址核对。网络重建后重新确认。不要填访客公网 IP、容器自身 IP 或照抄监听地址。

   ```bash
   docker inspect --format '{{range .NetworkSettings.Networks}}{{println .Gateway}}{{end}}' local-party
   ```

3. **再配置服务端。** 在私密终端重新运行 `node scripts/admin-key.mjs generate`，把生产口令另存到浏览器密码管理器。在服务器仓库根目录的 `.env` 中写入 `LP_ADMIN_HASH` 和确认过的 `LP_ADMIN_TRUSTED_PROXY`。核对前可先留空可信代理。切勿提交 `.env`。运行 `node --env-file=.env scripts/admin-key.mjs verify` 和 `docker compose config --quiet`，同名终端变量优先于文件。
4. **应用配置并验证。** 首次上线按[部署流程](#从推送到上线)构建。仅更新配置时可沿用当前镜像标签执行 `TAG=<当前标签> docker compose up -d --no-build --force-recreate --wait`。先确认空闲，重建会结束活动房间和管理会话。单独执行 `docker compose restart` 不会读取新配置。打开网站的 `/local-party/admin`，输入生产口令，确认能进入实时看板并退出。未登录访问 `/api/admin/live` 应返回 401，503 表示管理未启用或配置格式有误。

## SQLite 数据、备份与恢复

Node.js 24 自带 `node:sqlite`。单个后端进程用独立 Worker 独占数据库，无需安装 SQLite CLI、额外 npm 依赖或数据库服务。**挂载整个目录**，让数据库和事务日志在同一可写文件系统。不要共用同一个库运行多个副本。

| 环境               | 配置                                     | 实际位置                                                              |
| ------------------ | ---------------------------------------- | --------------------------------------------------------------------- |
| Compose 默认       | 保持 `LP_DATA_DIR` 为空                  | `party-data` 卷挂到 `/app/data`，默认项目名下的完整卷名为 `local-party-next_party-data` |
| Compose 宿主机目录 | 例如 `LP_DATA_DIR=/srv/local-party/data` | `/srv/local-party/data/local-party.sqlite`                            |
| 直接启动           | `LP_DATABASE` 可指定完整绝对文件名       | 默认 `~/.local/share/local-party/local-party.sqlite`                  |

首次使用宿主机目录时，在普通 Linux Docker 上为镜像内的 node 用户（UID/GID 1000）创建私有目录，例如 `sudo install -d -m 700 -o 1000 -g 1000 /srv/local-party/data`。Rootless 或启用用户映射的 Docker 按实际映射授权。存放在代码、前端静态目录和构建上下文之外。启动后可用 `docker compose exec -T local-party ls -l /app/data` 核对。不要用 `down -v` 更新服务。更改目录、卷名或 Compose 项目名不会自动迁移历史。原双容器沿用相同项目与卷时先停旧后端，避免同时持锁。

启动先检查独占锁、文件权限和结构版本。结构版本 1 会在事务中升级到 2，已有记录保留。遇到不支持的版本或不可写目录时启动失败，请核对目录、属主、空间及版本，保留原库排查。场次、关键事件和分享任务在结束 7 天后清理，中断且结束时间未知时从发现时起算。关房操作保留 30 天。启动时及每小时清理。历史不存 IP、昵称、聊天、口令、片名、视频或播放链接。重启保留历史，在线房间会结束。

升级或迁移前确认房间空闲，记录镜像标签并停服。[备份脚本](../scripts/backup-admin.mjs)使用 SQLite 备份 API，检查结构版本、完整性和外键，拒绝覆盖已有备份。下面的 Compose 示例先从停稳的容器导出整个目录，再用 Node.js 24 校验。直接启动时传入实际库文件和新备份路径即可。

```bash
archive=$(mktemp -d)
docker compose stop local-party
docker cp local-party:/app/data "$archive/source"
node scripts/backup-admin.mjs "$archive/source/local-party.sqlite" "$archive/backup.sqlite"
docker compose start local-party
```

把备份和标签移到受保护的持久目录，按需清理临时副本。恢复时停服并保留原卷，在新目录中将备份命名为 `local-party.sqlite`，设置属主与权限，再修改 `LP_DATA_DIR` 并用匹配镜像重建。验证健康状态与管理页历史。不要混用原库日志和备份。部署脚本回滚只切换镜像，不降级数据库。旧版本只支持结构 1 时请使用升级前的备份并保留新库。

## 手动部署

在服务器的项目根目录运行 `./deploy.sh`。脚本会快进到本次从 `origin/master` 拉取的提交，以该提交的完整哈希构建并发布。只想构建时运行 `./deploy.sh build`。两种用法都要求当前分支为 `master` 且工作区干净。服务器上有未推送的提交时会拒绝发布。

手动部署不查询 GitHub Actions 的检查结果，可能发布仍在验证的版本。需要限定版本时运行 `DEPLOY_COMMIT=<完整哈希> ./deploy.sh`。显式传入空值或格式错误的哈希会报错，拉取后版本不符会跳过构建和切换。

在开发机上运行 `bash e2e/smoke/deploy-guards.sh`，用本地 Git 克隆和 Docker 命令替身检查手动快进、指定版本、工作区保护及活动房间保护。

## 从推送到上线

1. [GitHub Actions](../.github/workflows/deploy.yml) 对 `work` 和 `master` 并行运行 `verify` 和 `p2p`。`verify` 完成常规验证后，用完整提交哈希标记镜像并执行[单容器冒烟](../e2e/smoke/container.sh)。`p2p` 独立验证真实 WebRTC 直传。PR 只验证。
2. `master` 的两项验证都通过后，Actions 通过 SSH 在服务器上运行 [deploy.sh](../deploy.sh)，用 `DEPLOY_COMMIT` 指定通过验证的提交。脚本取得发布锁，检查工作区干净、分支为 `master`，用 `git pull --ff-only origin master` 更新。提交与通过检查的哈希不一致就跳过。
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
| 分享在哪一步结束           | 按 `transfer` 找到同一份邀请。看 `phase`（邀请、排队、已分配槽位）、`status` 和 `trigger`（发送端、接收端、邀请超时、接收者已匹配、离房、换片或管理员关房）。`transfer.started` 只说明已分配槽位。浏览器之间的连接和写入细节在聊天分享卡里。            |

`room` 和 `transfer` 是随机生成的日志编号，无法用来进房。`member` 是房内首次加入序号，同一身份恢复后保持不变。`revision` 区分房间的不同影片版本。应用日志不写入房号、昵称、IP、凭据、聊天和字幕内容、文件信息、视频链接或 WebRTC 信令。另有反向代理时，单独检查其访问日志是否保留邀请路径及查询参数。

管理配置错误会记录 `admin.disabled`，错误码区分哈希和受信代理，日志不含配置值。管理员关房中止分享时，`transfer.ended` 的 `trigger` 为 `admin_close`。

### 配置级别和轮转

默认无需配置。可参考 [.env.example](../.env.example) 在项目根目录的 `.env` 中设置，或向启动 Compose 的进程注入同名环境变量。**进程环境优先**。变更在下次创建容器时生效。重建会结束内存中的房间，需要保护观影会话时，按上文设置 `ALLOW_ACTIVE_ROOMS=0` 后手动发布。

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

哔哩哔哩点播需要 Node 进程能通过 HTTPS 访问 `api.bilibili.com`，浏览器能直连平台媒体域名。若部署另设 CSP，`media-src` 需保留本地 Blob 并允许 `https://*.bilivideo.com` 和 `https://*.akamaized.net`。无需配置 B 站账号或转发媒体请求。

大文件 OPFS 暂存、Web Locks 与系统文件句柄要求相应浏览器能力及安全上下文。普通局域网 HTTP 可通过系统选片，接收大文件时若站点允许写入 IndexedDB，可使用本地分块暂存。跨网络 P2P 依赖可用的 ICE 直连路径；目前不提供 TURN 中继。部署成功不意味着所有 NAT、代理或防火墙环境都能直连。按[测试规范](TESTING.md)验证浏览器及可控网络场景。

## YouTube 点播

1. 在 [Google Cloud 控制台](https://console.cloud.google.com/apis/library/youtube.googleapis.com)启用 YouTube Data API v3，创建仅允许调用该 API 的服务端密钥。固定出口可再限制来源 IP。留意查询配额。
2. 本地开发在 `.env` 设置 `YOUTUBE_API_KEY` 后启动 `pnpm dev`。当前 ECS 从部署用户的环境读取同名变量，Compose 在创建后端容器时注入。密钥只在后端运行时使用，不要设置为 `VITE_*`、提交到 Git 或写入镜像。未配置时不发起 YouTube 请求。未配置、密钥无效或配额耗尽时，房主粘贴 YouTube 链接会看到「暂不支持 YouTube 播放」，哔哩哔哩和本地影片仍可用。
3. 服务端需能访问 `https://youtube.googleapis.com`。每台观影设备都要能加载 YouTube 脚本、嵌入页面和媒体。自定义 CSP 时检查 `script-src`、`frame-src` 对 `https://www.youtube.com` 的许可及脚本依赖，封面预览需要 `img-src` 允许 `https://i.ytimg.com`。浏览器需能向嵌入页面提供站点来源，建议保留 `strict-origin-when-cross-origin`。禁止发送 Referer 可能导致播放器错误 153。
4. 上线前核对 [YouTube 开发者政策](https://developers.google.com/youtube/terms/developer-policies)、站点隐私披露及当地同意要求。用[真实平台验收步骤](TESTING.md#youtube-点播)在目标域名和两端实际网络验证。
