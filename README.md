# Local Party Next

和朋友在浏览器里同步看片、聊天。无需注册，每间房最多 7 人，支持本地视频、哔哩哔哩和 YouTube 公开点播。

[快速开始](#快速开始) · [观影指南](docs/USAGE.md) · [部署指南](docs/DEPLOYMENT_GUIDE.md) · [本地开发](#本地开发)

![四人房间的选片界面，左侧可以粘贴链接或打开本地视频，右侧是成员列表和聊天](docs/assets/room.png)

## 一起看什么？

- **本地视频** 大家可以各自打开同一份文件。如果朋友没有文件，房主可以通过 WebRTC 直接发给对方。视频不会上传到房间服务器。
- **哔哩哔哩** 粘贴分享链接，预览后选集或连播。支持无需登录、能提供单段 MP4 的公开点播。
- **YouTube** 支持允许嵌入的部分公开视频，需要先在服务端[配置 API 密钥](docs/DEPLOYMENT_GUIDE.md#youtube-点播)。

房主控制播放、暂停、进度和倍速。临时离开时，成员可以只暂停自己的画面，回来点播放就能跟上大家。任何人都可以在聊天里推荐下一部，房主可以把推荐加入待播列表。

## 快速开始

已收到邀请？直接在浏览器里打开链接，填昵称进房即可。想自己搭建放映室，先安装 Git 和带 Compose 的 Docker，再运行以下命令。看本地视频和哔哩哔哩无需配置 `.env`。

```bash
git clone https://github.com/hhfy7/local-party-next.git
cd local-party-next
TAG=local docker compose up -d --build --wait
```

在本机体验，打开 [http://localhost:3000/local-party/](http://localhost:3000/local-party/)。和同一局域网的朋友一起看，请先把地址中的 `localhost` 换成电脑的局域网 IP。跨网访问请先[配置 HTTPS](docs/DEPLOYMENT_GUIDE.md#https-与网络)。

1. 填昵称，点「创建并进入」。
2. 点「邀请」，把链接发给朋友。
3. 点「粘贴选片」并确认「放入房间」，或点「打开本地视频」。朋友没有同一份文件时，点「分享影片」邀请对方接收。
4. 等朋友准备好，房主点播放。

更多操作见[字幕与播放控制](docs/USAGE.md#播放与字幕)、[聊天与待播](docs/USAGE.md#聊天与待播)和[常见问题](docs/USAGE.md#常见问题)。文件分享仅支持直连，部分网络下可能无法连接。

## 本地开发

使用 Node.js 24 和 pnpm 10。以下命令在仓库根目录运行，前两行用 nvm 和 Corepack 准备环境。已安装对应版本的 Node.js 和 pnpm 时可跳过这两行。

```bash
nvm install
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

前后端会一起启动。打开终端显示的 `Local` 地址，默认是 [http://localhost:5173/](http://localhost:5173/)。同一局域网的手机可用 `Network` 地址访问。

### 测试

首次运行浏览器测试前执行 `pnpm test:install`。日常用 `pnpm test:quick` 跑单测和四条浏览器回归，完整验证用 `pnpm verify`。更多命令见[测试与验收](docs/TESTING.md)和[后台调试](docs/TESTING.md#本地后台调试)。

## 项目文档

- **部署与维护** [管理后台](docs/DEPLOYMENT_GUIDE.md#管理入口与口令) · [场次记录与备份](docs/DEPLOYMENT_GUIDE.md#sqlite-数据备份与恢复) · [服务端日志](docs/DEPLOYMENT_GUIDE.md#服务端日志)
- **工程与设计** [架构](docs/CURRENT_ARCHITECTURE.md) · [通信协议](docs/COMMUNICATION_PROTOCOL.md) · [界面设计](DESIGN.md) · [性能规范](docs/PERFORMANCE.md)
- **项目演进** [需求提案](docs/proposals/README.md) · [调研](research/README.md) · [设计原型](docs/QUALITY_UPGRADE_PLAN.md) · [决策与历史](docs/history/README.md)
