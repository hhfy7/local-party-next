# Local Party Next

Local Party Next 是无需注册的私人放映室，含房主最多 7 人可以在不同设备同步观看本地影片、哔哩哔哩或 YouTube 公开点播。房主控制播放、暂停、进度与倍速。成员可以自行打开相同文件，也可以接受房主的 WebRTC DataChannel 分享（每次由房主选 1–2 人，可分批分享，最多两条发送连接并行）。成员可以临时暂停，点播放时自动跟上房主。房主优先移交给匹配影片且可播放的成员。视频不上传至业务服务器。夜场、日场与自动主题均为设备本地偏好。

## 本地启动

本项目使用 Node.js 24 LTS、pnpm 10 和 TypeScript 6。在项目根目录运行以下命令。首次使用 nvm 时，`nvm install` 会安装 `.nvmrc` 指定的 Node.js 版本。如果本机已安装项目指定的 pnpm，跳过 `corepack enable`。

```bash
nvm install
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

前端和后端会一起启动。请打开本次启动时终端 `Local` 一行显示的地址，默认是 [http://localhost:5173/](http://localhost:5173/)。如果 5173 已被其他项目占用，Vite 可能改用 5174 等其他端口。浏览器通过前端的 `/socket.io/` 连接房间，Vite 把请求转发到本机 4000 端口。

同一局域网的手机可访问 Vite 在终端输出的 Network 地址。使用普通 HTTP 或浏览器不支持文件句柄时，通过系统文件选择器打开视频。远程访问时，部署入口应提供可信的 HTTPS。

### 免手填口令调试后台

在根目录运行 `pnpm dev:admin`。首次使用若缺少 Chromium，先运行 `pnpm test:install`。命令会打开独立的 Chromium 窗口，用临时口令自动登录管理页。想查看实时房间，在另一个标签页打开终端打印的观影入口并建房。

可以同时运行 `pnpm dev`。调试环境仅本机可用，不改 `.env`，不读写日常 SQLite 文件。前端支持热更新，修改后端源码会重启并重新登录。重启或按 Ctrl+C 停止时，临时房间和历史记录一起清空。详见[后台调试验收](docs/TESTING.md#本地后台调试)。

## 单容器部署

首次配置时，在宿主机的项目根目录执行 `cp -n .env.example .env`，将[模板](.env.example)复制为 `.env`。编辑与 `docker-compose.yml` 同级的 `.env`，Compose 启动时会自动读取。用 `LP_DATA_DIR` 指定 SQLite 的存储目录，用 `LP_BIND_ADDRESS` 指定发布 3000 端口的地址。示例和生效方式见[宿主机配置](docs/DEPLOYMENT_GUIDE.md#宿主机配置)。

本机在根目录执行 `TAG=local docker compose up -d --build --wait`，打开 [放映室](http://localhost:3000/local-party/)。一个 Node.js 进程提供前端页面和房间服务，应用文件只有 `app.cjs` 和 `public/`。推送到 `master` 并通过检查后，服务器拉取同一提交再构建镜像。原双容器环境先按[首次切换说明](docs/DEPLOYMENT_GUIDE.md#首次从双容器切换)操作。

用 `docker compose logs --tail 100 -f local-party` 查看服务端日志。默认每份 10 MiB，保留 3 份。按房间查故障、调整级别和轮转大小见[服务端日志](docs/DEPLOYMENT_GUIDE.md#服务端日志)。

## 管理与场次记录

本地开发和 Docker Compose 都读取仓库根目录的 `.env`。每台机器各自从[统一模板](.env.example)创建一份。运行 `node scripts/admin-key.mjs generate`，把 `lp_` 开头的随机口令存入浏览器密码管理器。只把输出中的 `LP_ADMIN_HASH=...` 整行写入 `.env`。留空时关闭管理接口，SQLite 仍记录场次。

- **本地开发**时 `LP_ADMIN_TRUSTED_PROXY` 留空。重启 `pnpm dev`，打开 [本机管理页](http://localhost:5173/admin)。详见[本地口令设置](docs/DEPLOYMENT_GUIDE.md#本地开发登录)。
- **网站部署**时先[配置 Nginx 和可信代理](docs/DEPLOYMENT_GUIDE.md#通过-nginx-访问管理后台)，再从网站的 `/local-party/admin` 登录。

SQLite 使用 Node.js 24 内置模块。Compose 默认外置到 `party-data` 卷，设置 `LP_DATA_DIR` 可改用宿主机目录。场次记录保留 7 天，关房操作保留 30 天。详见[口令生成、验证和代理配置](docs/DEPLOYMENT_GUIDE.md#管理入口与口令)及[数据挂载与备份](docs/DEPLOYMENT_GUIDE.md#sqlite-数据备份与恢复)。

## 使用

1. 首页默认「创建房间」，填昵称即可创建。需要房间名或 4 位数字密码时展开选填项。朋友可以打开邀请链接，也可以在「加入房间」粘贴本站邀请链接或输入 5 位房间号。房间号不区分大小写。无密码房的链接在房间关闭前有效。密码房的链接可免密加入 3 分钟，过期后在原页面补填密码。
2. 房主点「粘贴视频链接」，或在房间空白处直接粘贴。可粘贴哔哩哔哩公开视频详情页链接（例如 `https://www.bilibili.com/video/BV1PnnK61E6r/`），可带分享参数或省略末尾斜杠。`?p=2` 会预选第 2 P。自动识别后核对封面、标题和分 P，点「放入房间」让全员加载，等待房主开播。在聊天框粘贴仍然是聊天草稿。
3. **YouTube** 需要服务端[配置 YouTube Data API 密钥](docs/DEPLOYMENT_GUIDE.md#youtube-点播)。未配置、密钥无效或配额用尽时，只有房主看到「暂不支持 YouTube 播放」，原片继续播放。配置有效时，房主在同一输入框粘贴单条 `watch`、`youtu.be`、`shorts` 或 `embed` 链接，识别后确认。从头暂停，忽略分享链接中的时间和列表。成员点击播放器下方的「开启跟随」或「播放并追赶」，房主直接在 YouTube 播放器中播放、暂停、前后跳转或调速。首次实际播放后才计入可播放人数，房主可以直接开始播放。官方控件仍可见，成员尝试跳转或调速后，播放器会自动恢复房间进度和倍速。跟随选择仅保留到离房或刷新页面。
4. 房主可以拖入文件或点「打开本地视频」。文件在本机打开，成员可以自行打开同一文件。成员选片仅在本机比较，误选文件名和摘要不会发给其他人。验证完成后，房主也可以在画面下方点「分享影片」，每次确认邀请 1–2 位成员。成员在聊天卡片中接受后才开始直传，接收方保持页面打开直到收完。超过 128 MiB 的视频在接收设备分块暂存，优先使用浏览器私有文件系统，部分浏览器使用 IndexedDB，需要足够的站点存储空间。提供「选择保存位置并接收」的浏览器可以直接写入指定设备文件，完整校验通过后提交。普通接收后可用「保存视频」导出。
5. 房主开始播放。成员只能临时暂停自己的播放。暂停期间，房主跳转会更新暂停画面，声音和播放仍然停止。点播放后自动跟上房主当前进度。若房间也已暂停，则停在房主的画面上等他开播。全员可以在成员列表看到「临时暂停」，聊天中不会出现通知。房主可在画面下方「换片」。本地和哔哩哔哩影片的字幕操作也在这里。预览新链接、取消或识别失败都保留原片，确认切换到新在线影片后清除原字幕并从零暂停。桌面可收起侧栏，Esc 恢复。竖屏平板在画面下方并列显示成员与聊天，手机默认打开聊天，切换至成员列表会保留草稿。
6. 本地和哔哩哔哩影片由房主点按进度条跳转，也可拖动预览后松手定位。房主双击画面两侧或按前后按钮跳 10 秒，聚焦画面或进度条后用左右键每步微调 5 秒。长按连续预览，松开只跳转一次，Esc 取消预览。成员端进度条只读。每个人都可以调整音量、切换字幕，双击中央或点右下角按钮切换全屏。
7. 播放本地或哔哩哔哩影片时，房主可上传或拖入不超过 500 KB 的 SRT、WebVTT 或 ASS 字幕，每个人可独立开关显示。ASS 支持对白、时间、硬换行及基本对齐，字体、矢量绘图和卡拉 OK 等特效会省略。

手机限制有声自动播放时，本地和哔哩哔哩影片会尝试静音跟随，点画面下方的「开启声音」即可听到声音。若浏览器连静音播放也拦截，点「点击播放并追赶」或播放器的播放键。若看到手机浏览器自带的播放控件，画面已有进度但房间仍显示「加载中」，可尝试关闭浏览器的视频接管功能，或用 Chrome 打开房间链接。

请只选择有权共同观看的内容。在线影片不提供文件分享和保存。每位观众的浏览器直接访问平台，实际画质、音轨和可用性取决于平台、网络和设备。

- 哔哩哔哩限无需登录、可提供单段 MP4 的公开点播，不支持短链、付费、互动视频、直播和音视频分离的流。加载失败时尝试换址，仍失败可点「重试」。
- YouTube 限允许嵌入、可确认非儿童向且无年龄限制标记的公开点播。使用平台原有控件和字幕。浏览器拦截自动播放时，点击「点击播放并追赶」或直接在播放器内点播放。各端的广告、地区限制、缓冲和可选倍速可能不同，无法保证逐帧一致。加载嵌入播放器会连接 Google 和 YouTube，适用 [YouTube 服务条款](https://www.youtube.com/t/terms)和 [Google 隐私政策](https://policies.google.com/privacy)。

## 测试

首次运行 E2E 前执行 `pnpm test:install`，随后用 `pnpm verify` 运行完整门禁，包含真实 WebRTC 直传。测试服务独立启动，不占用日常开发房间。可单独运行 `pnpm lint`、`pnpm test:unit`、`pnpm build`。用 `pnpm test:coverage` 运行与 CI 一致的单测及覆盖率检查。生产构建后运行 `pnpm smoke:production`、`pnpm perf:room`，使用 FFmpeg 的组合压力探针为 `pnpm perf:combined`。

## 项目文档

从[问题与讨论历史索引](docs/history/README.md)查隐含规则、决定出处及待查问题。

- [五阶段品质升级计划与深浅主题原型](docs/QUALITY_UPGRADE_PLAN.md)（产品目标与设计验收参考）
- [当前架构和数据存储](docs/CURRENT_ARCHITECTURE.md)
- [房间与文件传输协议](docs/COMMUNICATION_PROTOCOL.md)
- [测试与自动化验收](docs/TESTING.md)
- [性能与动效规范](docs/PERFORMANCE.md)
- [Docker 部署](docs/DEPLOYMENT_GUIDE.md)
- [需求提案](docs/proposals/README.md)（需求、取舍和验收状态）
- [调研目录](research/README.md)（平台对照、原型与实测记录）
