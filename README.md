# Local Party Next

Local Party Next 是一间为双人观影设计的同步放映室，每间最多 7 人。无需注册，打开浏览器就能和朋友一起看电影、追剧、聊天。房主控制播放、进度和倍速，成员可以单独暂停，回来后点播放跟上大家。

[打开在线放映室](https://121.43.243.165/local-party/) · [快速开始](#快速开始) · [观影指南](docs/USAGE.md) · [自行部署](#自行部署) · [本地开发](#本地开发)

![四人放映室。左侧可粘贴链接或打开本地视频，右侧显示成员编号和聊天记录](docs/assets/room.png)

## 快速开始

和朋友同步看视频、边看边聊，无需注册。收到邀请，打开链接，填昵称，点「进入房间」。想发起一次观影，可以这样做。

1. 打开[首页](https://121.43.243.165/local-party/)，填昵称，点「创建并进入」。也可以先粘贴视频链接，或把本地视频拖到大图上，选好片再建房。
2. 点房间顶部的「邀请朋友」，看到[复制成功的提示](docs/assets/room-invite-direct.png)后，把链接私发给朋友。
3. 还没选片时，点「粘贴视频链接」或「打开本地视频」。等成员列表显示大家都能播放，房主点播放即可。

[桌面首页](docs/assets/entry.png) · [手机夜场](docs/assets/room-mobile.png) · [播放与字幕](docs/USAGE.md#播放与字幕) · [聊天与待播](docs/USAGE.md#聊天与待播)

## 一起看什么？

- **本地视频** 大家可以各自打开同一份文件，也可以由房主通过 WebRTC [直接分享](docs/USAGE.md#本地视频)。视频不经过房间服务器。部分网络无法直连，见[直传排查](docs/USAGE.md#直传卡住了怎么办)。
- **哔哩哔哩** 支持无需登录、能提供单段 MP4 的公开点播。粘贴分享链接后可以选集或连播。
- **YouTube** 支持允许嵌入的部分公开视频，需在服务端[配置 API 密钥](docs/DEPLOYMENT_GUIDE.md#youtube-点播)。

用普通方式接收大文件时，如果传输中断，可在本机暂存有效期内回到原场次，请房主重新分享并[继续接收](docs/USAGE.md#中断后继续接收)。想保留影片，请在接收完成后点「保存视频」，等保存完成再刷新或离开。

## 自行部署

安装 Git 和带 Compose 的 Docker，在终端运行以下命令。看本地视频和哔哩哔哩无需配置 `.env`。

```bash
git clone https://github.com/hhfy7/local-party-next.git
cd local-party-next
TAG=local docker compose up -d --build --wait
```

本机打开 [http://localhost:3000/local-party/](http://localhost:3000/local-party/)。同一局域网内，把地址中的 `localhost` 换成电脑的局域网 IP。跨网访问请先按[部署指南](docs/DEPLOYMENT_GUIDE.md#https-与网络)配置 HTTPS。

## 本地开发

在仓库根目录运行以下命令。nvm 按 [.nvmrc](.nvmrc) 安装 Node.js 24，Corepack 按 [package.json](package.json) 的 `packageManager` 选择 pnpm 12。已有对应版本时可跳过前两行。

```bash
nvm install
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

升级 pnpm 后，先在仓库根目录运行 `pnpm --version` 核对版本，再运行 `pnpm install --frozen-lockfile`。首次安装可能重建 `node_modules`，并联网读取依赖的发布时间以核对 24 小时等待期。

前后端会一起启动。打开终端显示的 `Local` 地址，默认是 [http://localhost:5173/](http://localhost:5173/)。同一局域网的手机可用 `Network` 地址访问。

[按任务查文档和代码](docs/README.md) · [测试与验收](docs/TESTING.md) · [研究与原型](docs/README.md#研究或规划)
