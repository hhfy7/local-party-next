# Local Party Next

Local Party Next 是无需注册的私人放映室，支持 含房主最多 7 人在不同设备同步观看本地影片。房主控制播放、暂停、进度与倍速。成员可以自行打开相同文件，也可以接受房主的 WebRTC DataChannel 分享（每次由房主选 1–2 人，可分批分享，最多两条发送连接并行）。成员独立跟随、暂停或追赶；房主优先移交给已匹配影片的成员。视频不上传至业务服务器。夜场、日场与自动主题均为设备本地偏好。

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
2. 成员选择与房主匹配的视频，或由房主选择影片并邀请指定成员接收。拖入视频只在本机打开。房主发起分享、成员确认接收后才开始传输，接收方保持页面打开直到收完。超过 128 MiB 的视频在接收设备分块暂存，优先使用浏览器私有文件系统，部分浏览器使用 IndexedDB，需要足够的站点存储空间。提供「选择保存位置并接收」的浏览器可以直接写入指定设备文件，完整校验通过后提交。普通接收后可用「保存视频」导出。
3. 房主开始播放。成员可以本地暂停、拖动或更改倍速，随后使用追赶操作回到房主进度。桌面可进入沉浸模式，Escape 恢复房间面板；手机默认显示影片，底部点聊天、成员或设置展开，再点当前标签收起。待接收的影片有独立入口，聊天草稿随面板保留。
4. 点进度条直接跳转，拖动时可预览目标时间，松手后定位。房主的跳转同步给正在跟随的成员。画面中央双击（触屏双点）或右下角按钮切换全屏。两侧双击或控制栏的前后按钮跳 10 秒，聚焦画面或进度条后，左右键每步微调 5 秒。按住可连续预览，松开只跳转一次，Esc 取消预览。
5. 房主可上传或拖入不超过 500 KB 的 SRT、WebVTT 或 ASS 字幕，每个人可独立开关显示。ASS 支持对白、时间、硬换行及基本对齐，字体、矢量绘图和卡拉 OK 等特效会省略。

## 测试

首次运行 E2E 前执行 `pnpm test:install`，随后用 `pnpm verify` 运行完整门禁，包含真实 WebRTC 直传。测试服务独立启动，不占用日常开发房间。运行 `pnpm lint`、`pnpm test:unit`、`pnpm build` 验证工程质量；生产构建后运行 `pnpm smoke:production`、`pnpm perf:room`，使用 FFmpeg 的组合压力探针为 `pnpm perf:combined`。

## 项目文档

从[问题与讨论历史索引](docs/history/README.md)查隐含规则、决定出处及待查问题。

- [五阶段品质升级计划与深浅主题原型](docs/QUALITY_UPGRADE_PLAN.md)（产品目标与设计验收参考）
- [当前架构和数据存储](docs/CURRENT_ARCHITECTURE.md)
- [房间与文件传输协议](docs/COMMUNICATION_PROTOCOL.md)
- [测试与自动化验收](docs/TESTING.md)
- [性能与动效规范](docs/PERFORMANCE.md)
- [Docker 部署](docs/DEPLOYMENT_GUIDE.md)
- [需求提案](docs/proposals/README.md)（讨论中的需求与方案）
