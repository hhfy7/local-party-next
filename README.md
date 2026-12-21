# Local Party Next

Local Party Next 是一间轻量、私密的同步放映室，专为两个人一起看电影、追剧而设计，每间房最多 7 人。

直接访问[在线实例](https://121.43.243.165/local-party/)即可创建房间。

无需注册。在浏览器里打开邀请链接，填个昵称就能加入。大家可以在聊天里推荐影片，由房主选片开播，一边看一边聊。支持本地视频、哔哩哔哩、YouTube、Internet Archive、Wikimedia Commons，以及部分公开 MP4、WebM 和 HLS 点播链接。具体范围见[在线选片](docs/USAGE.md#在线选片)。

我们的[设计目标](docs/DESIGN.md#产品设计原则)是让大家把注意力留给影片。看得顺畅时，界面尽量少打扰。有人没跟上时，大家能看懂原因，需要操作的人知道该点哪里。网络断了一会儿，或切出去回了条消息，回来也能接着看。

[快速开始](#快速开始) · [观影指南](docs/USAGE.md) · [部署指南](docs/DEPLOYMENT_GUIDE.md) · [本地开发](#本地开发)

![日场的四人放映室，房主可在海边候场画面内选片，右边是成员与聊天](docs/assets/room.png)

## 一起看什么？

- **本地视频** 大家可以各自打开同一份文件。如果朋友没有文件，房主可以通过 WebRTC 直接发给对方。普通接收超过 128 MiB 的影片时，误刷新或关页后可在 30 分钟内请房主重新分享，从[本机暂存继续接收](docs/USAGE.md#中断后继续接收)。视频不会上传到房间服务器。直连不顺时，先看聊天里的分享卡，按[直传排查步骤](docs/USAGE.md#直传卡住了怎么办)决定是继续等、换网络还是打开同一文件。
- **哔哩哔哩** 粘贴分享链接，预览后选集或连播。支持无需登录、能提供单段 MP4 的公开点播。
- **YouTube** 支持允许嵌入的部分公开视频，需要先在服务端[配置 API 密钥](docs/DEPLOYMENT_GUIDE.md#youtube-点播)。

手机浏览器自带的按钮挡住网页控件时，打开「外观 → 播放控件固定在画面下方」。点片名可查看完整标题和分集。

房主控制播放、暂停、进度和倍速。临时离开时，成员可以只暂停自己的画面，回来点播放就能跟上大家。任何人都可以在聊天里推荐下一部，房主可以把推荐加入待播列表。

## 快速开始

已收到邀请？直接在浏览器里打开链接，填昵称进房即可。想自己搭建放映室，先安装 Git 和带 Compose 的 Docker，再运行以下命令。看本地视频和哔哩哔哩无需配置 `.env`。

```bash
git clone https://github.com/hhfy7/local-party-next.git
cd local-party-next
TAG=local docker compose up -d --build --wait
```

在本机体验，打开 [http://localhost:3000/local-party/](http://localhost:3000/local-party/)。和同一局域网的朋友一起看，请先把地址中的 `localhost` 换成电脑的局域网 IP。跨网访问请先[配置 HTTPS](docs/DEPLOYMENT_GUIDE.md#https-与网络)。

1. 填昵称，点「创建并进入」。想先选好片，可以点「粘贴链接」，或把本地视频拖到大图上，核对后直接建房。
2. 点房间顶部的「邀请」[直接复制房间链接](docs/assets/room-invite-direct.png)，粘贴到外部聊天应用发给朋友。朋友进房时，成员列表和候场画面会一起回应。
3. 空房里点「粘贴选片」或「打开本地视频」。确认在线影片后大家各自加载。打开本地文件后，朋友可以打开同一文件，也可以接受房主的分享。
4. 看成员列表里的状态，准备好后由房主点播放。有人临时暂停时，其他人继续看。

「外观」可切换日夜场、候场图和场景动效。看看[桌面入口](docs/assets/entry.png)与[手机夜场](docs/assets/room-mobile.png)。

更多操作见[字幕与播放控制](docs/USAGE.md#播放与字幕)、[聊天与待播](docs/USAGE.md#聊天与待播)和[常见问题](docs/USAGE.md#常见问题)。文件分享仅支持直连，部分网络组合可能无法连接。

## 本地开发

使用 Node.js 24 和 pnpm 10。以下命令在仓库根目录运行，前两行用 nvm 和 Corepack 准备环境。已安装对应版本的 Node.js 和 pnpm 时可跳过这两行。

```bash
nvm install
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

前后端会一起启动。打开终端显示的 `Local` 地址，默认是 [http://localhost:5173/](http://localhost:5173/)。同一局域网的手机可用 `Network` 地址访问。

### 观影体验原型

[从建房到一起开播](docs/research/reviews/2026-12-19-screening/preview.html)可以连续体验朋友加入、原位选片和[待播列表](docs/research/reviews/2026-12-19-screening/preview.html#queue)。原型使用本地样片和模拟成员，方便对照设计。正式界面使用真实房间状态，按上面的开发步骤打开即可。见[研究与多端对照](docs/research/reviews/2026-12-19-screening/README.md)和[提案 0011](docs/proposals/0011-screening-interaction.md)。

用浏览器打开[四版交互原型](docs/assets/party-roadmap.html)，可查看继续观看、首页粘贴、双人分享与中断恢复。开发范围见[版本安排](docs/proposals/README.md#版本安排)。

早期观影方案见[交互草图](docs/assets/watching-together.html)，无需启动服务。可以切换直传分享、同步观看、手机和桌面场景。草图使用模拟数据。开发进展见 [0006 任务与验收](docs/proposals/0006-watching-together.md#领任务)。

### 测试

首次运行浏览器测试前执行 `pnpm test:install`。日常先跑相关单测或单条浏览器用例。跨模块快检用 `pnpm verify quick`，边界用例用 `pnpm verify edge`，本地全量用 `pnpm verify`。用 `pnpm perf`、`pnpm smoke` 查看性能和冒烟任务。更多命令见[测试与验收](docs/TESTING.md)和[后台调试](docs/TESTING.md#本地后台调试)。

## 项目文档

开发时可以[按任务找规则、实现和测试](docs/README.md)。
- **部署与维护** [管理后台](docs/DEPLOYMENT_GUIDE.md#管理入口与口令) · [场次记录与备份](docs/DEPLOYMENT_GUIDE.md#sqlite-数据备份与恢复) · [服务端日志](docs/DEPLOYMENT_GUIDE.md#服务端日志)
- **工程与设计** [架构](docs/CURRENT_ARCHITECTURE.md) · [通信协议](docs/COMMUNICATION_PROTOCOL.md) · [界面设计](docs/DESIGN.md) · [性能规范](docs/PERFORMANCE.md)
- **项目演进** [需求看板](docs/proposals/README.md) · [项目决定](docs/decisions/README.md) · [调研](docs/research/README.md) · [设计原型](docs/history/quality-upgrade.md) · [讨论历史](docs/history/README.md)
