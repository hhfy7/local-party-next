# Local Party Next

两个人在不同设备上同步观看本地视频。房主控制播放、暂停和进度。双方都有同一个文件时，各自在房间里选择文件。只有房主有文件时，房主可以把视频直接发给成员。成员确认接收后，浏览器通过 WebRTC DataChannel 传输。视频内容不会上传到业务服务器。

## 本地启动

本项目使用 Node.js 24 LTS、pnpm 10 和 TypeScript 6。在项目根目录运行以下命令。首次使用 nvm 时，`nvm install` 会安装 `.nvmrc` 指定的 Node.js 版本。如果本机已安装项目指定的 pnpm，跳过 `corepack enable`。

```bash
nvm install
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

打开 [本地首页](http://localhost:5173/)。前端和后端会一起启动。浏览器通过前端的 `/socket.io/` 连接房间，Vite 把请求转发到本机 4000 端口。

同一局域网的手机可访问 Vite 在终端输出的 Network 地址。使用普通 HTTP 或浏览器不支持文件句柄时，通过系统文件选择器打开视频。远程访问时，部署入口应提供可信的 HTTPS。

## 使用

1. 房主创建房间，分享邀请链接或 5 位房间号。房间号不区分大小写。无密码房的链接在房间关闭前有效。密码房的链接从生成起可免输密码 3 分钟，过期后在同一页面输入 4 位房间密码即可加入。
2. 双方选择相同的视频，或由房主选择文件并发起传输。拖入视频只在本机打开。房主发起分享、成员确认接收后才开始传输，接收方保持页面打开直到收完。大型视频通过浏览器私有临时文件接收，需可信 HTTPS 和相应浏览器能力；需要永久保留时使用「保存视频」。
3. 房主开始播放。成员可以本地暂停，随后使用追赶操作回到房主进度。

## 测试

首次运行 E2E 前执行 `pnpm test:install`，随后用 `pnpm test` 运行全套浏览器测试。测试服务独立启动，不占用日常开发房间。运行 `pnpm lint`、`pnpm test:unit`、`pnpm build` 验证工程质量。

## 项目文档

- [五阶段品质升级计划与深浅主题原型](docs/QUALITY_UPGRADE_PLAN.md)（待实施目标）
- [当前架构和数据存储](docs/CURRENT_ARCHITECTURE.md)
- [房间与文件传输协议](docs/COMMUNICATION_PROTOCOL.md)
- [测试与自动化验收](docs/TESTING.md)
- [性能与动效规范](docs/PERFORMANCE.md)
- [Docker 部署](docs/DEPLOYMENT_GUIDE.md)
