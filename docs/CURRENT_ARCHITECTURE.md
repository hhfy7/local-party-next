# 当前架构

Local Party Next 是最多七人同步观看本地文件和在线点播的个人应用。业务服务端处理房间、聊天、媒体解析、播放快照、字幕和传输信令。浏览器读取本地文件并按需点对点直传。在线影片由浏览器直连平台 CDN 或通过平台播放器加载。业务服务端不接收视频字节。房主拥有房间播放控制权，成员只控制自己的播放器。

[房间](architecture/room.md) · [播放同步](architecture/playback.md) · [在线片源](architecture/sources.md) · [文件传输](architecture/transfer.md) · [场次与存储](architecture/admin.md) · [构建与诊断](#构建与诊断)

## 代码边界

| 位置                                        | 所有权                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `packages/client/src/App.tsx`、`pages/`     | 路由、房间加入门槛、播放器与侧栏组装。房间页面按需加载。                                         |
| `packages/client/src/stores/useAppStore.ts` | Socket 连接、房间快照、当前成员、最多 100 条消息（保留进行中的分享）。组件只订阅实际需要的切片。 |
| `packages/client/src/features/admin/`       | 独立按需加载的管理入口、登录、实时与历史视图，沿用当前主题。                                     |
| `packages/server/src/admin/`                | 登录和鉴权、读取看板与历史、校验管理操作并发起关房。                                             |
| `packages/server/src/sessions/`             | 归并房间已确认的动作，计算播放、传输和片源诊断，生成看板及场次记录。                             |
| `packages/server/src/storage/`              | SQLite 工作线程、记录补写与故障报告、结构升级和分页查询。                                        |
| `packages/client/src/features/room/`        | 创建与加入、恢复和错误页、首页与候场场景、面板布局、到场反馈、邀请、昵称与管理操作。             |
| `packages/client/src/features/chat/`        | 房内草稿、滚动位置、单实例消息列表、公开推荐与封面过渡。既有消息不随输入更新。                   |
| `packages/client/src/features/player/`      | 选片、待播、文件身份与 Blob URL、原生与 YouTube 播放、同步和直连地址恢复。                       |
| `packages/client/src/features/subtitle/`    | 字幕选择、格式归一化、按媒体版本提交。track 组件拥有其 Blob URL。                                |
| `packages/client/src/features/transfer/`    | 按接收者与媒体 revision 区分的分享会话、RTC 连接、流量窗口、接收存储和确认状态。进度单独订阅。   |
| `packages/client/src/components/ui/`        | 对话框与退场处理、主题选择、文件拖放、状态提示和错误恢复边界。                                   |
| `packages/server/src/sources/`              | 在线来源的输入解析、元数据和播放地址。平台 API 参数只在服务端构造。                              |
| `packages/server/src/state/`                | 房间成员索引、房主恢复/移交、媒体及聊天领域状态；服务端专有模型 `RoomState`。                    |
| `packages/server/src/socket/handlers/`      | Socket 输入验证、授权、事件绑定、反馈及信令转发。                                                |
| `packages/shared/src/types.ts`              | 观影协议、媒体和消息模型、共享容量限制，统一导出 [管理类型](../packages/shared/src/admin.ts)。    |

## 跨模块协作

**状态如何关联**　断线或换房主时，用户需要看懂房间已确认的结果、本机仍能使用的资源和下一步可执行的操作。服务端持有房间状态，浏览器各自持有可读、可播放或可保存的资源。两者按影片身份匹配。操作权限还要核对本次入房、连接、角色和媒体版本。未提交的选择与已发出的请求分开处理，结果未知时按广播或重新入房快照核实。每笔直传有自己的接收者、任务编号和恢复期限。

例如，成员持有同一文件并接任房主时，文件仍可用，媒体版本已经改变。上一次选片和分享勾选失效，旧传输结束。房主重新选中同一文件则保留全房进度、字幕和邀请。[状态约束与验收](proposals/0012-room-consistency.md) · [换片、交接与空房复核](research/reviews/2026-12-20-room-consistency/README.md)

**操作规则放在哪里**　业务模块集中判断[选片授权](../packages/client/src/features/player/localMedia.ts)和[分享资格](../packages/client/src/features/transfer/shareEligibility.ts)，各入口复用判据，提交前重新核对，服务端独立鉴权。类型检查确保授权字段和资格结果都有对应处理，行为测试验证失效与恢复，协议脚本检查关键事件的发送位置。[如何检查遗漏](TESTING.md#操作约束)

- [房间与身份](architecture/room.md)负责入房、恢复和房主移交。浏览器持有设备凭据，服务端确认成员资格和当前媒体版本。[会话协议](COMMUNICATION_PROTOCOL.md#房间会话)
- [播放器](architecture/playback.md)按房主快照跟随。房间决定播放目标，设备保留自己的暂停和静音选择。[暂停的取舍](decisions/README.md#观影与暂停)
- [在线选片](architecture/sources.md)区分聊天推荐、房主预览与确认换片。换址沿用当前播放会话，故障端独立恢复。[点播协议](COMMUNICATION_PROTOCOL.md#在线点播)
- [文件传输](architecture/transfer.md)由服务端管理邀请和槽位，浏览器协商直连并完成写入与校验。[分享协议](COMMUNICATION_PROTOCOL.md#webrtc-文件)
- [场次与存储](architecture/admin.md)归并房间已经确认的动作。自动诊断只供观察，管理操作独立鉴权。[管理接口](COMMUNICATION_PROTOCOL.md#管理-http)

事件参数、授权和时序见[通信协议](COMMUNICATION_PROTOCOL.md)。复测方法与结果见[测试说明](TESTING.md)和[性能记录](PERFORMANCE.md)。

## 构建与诊断

本地开发和 Compose 共用[仓库根目录的配置模板](../.env.example)。`pnpm dev` 的后端主进程用 Node.js 加载仓库根目录的可选 `.env`，独立运行 `app.cjs` 时读取工作目录。已注入的环境变量优先。Compose 只向容器传入声明的服务端变量，SQLite 使用挂载目录。详见[宿主机配置](DEPLOYMENT_GUIDE.md#宿主机配置)。

业务确认使用判别联合 `Reply`，错误包含类型化 code 和面向用户的 detail（error）；页面通过 code 决定恢复路径。构建元数据包含完整提交哈希、构建时间和 dirty 标识，可在控制台调用 `getAppVersion()`。控制台和该函数的 `buildTime` 都使用东八区时间，保留毫秒和 `+08:00` 偏移量，不随构建机或浏览器的时区变化。

[服务端日志](../packages/server/src/logger.ts)集中定义事件、级别、中文说明和允许输出的字段。类型检查和 JSON 序列化使用同一份字段清单。调用方从已验证的操作或已生效的状态变化中挑选字段，失败只记录错误码、阶段和安全的分类信息。房间与分享按对象生成独立随机日志引用，新场次和任务保存对应引用，授权管理员可复制检索。日志同时提供房号、房间名、成员昵称和房内加入顺序，分享带双方名字。多个设备共用的换址请求只记录一次平台结果。禁止透传 Socket 参数、异常原文、凭据、原始标识或媒体信息。[配置与排查](DEPLOYMENT_GUIDE.md#服务端日志) · [回归测试](../packages/server/src/__tests__/unit/logger.test.ts)

服务端先由 TypeScript 检查生产代码，再由 [esbuild](../packages/server/build.mts) 从 `src/app.ts` 将业务代码、shared 和第三方运行依赖打成 `dist/app.cjs`。lint 同时类型检查单元测试。[生产镜像](../Dockerfile)只复制这个文件和 Vite 的静态产物。一个 Node 进程负责 `/local-party/` 页面、房间深链接和 `/socket.io/`，前端自带 Socket.IO 客户端。入口 HTML 每次重新验证，带哈希的 assets 缓存一年。开发环境由 Vite 提供页面并代理 Socket 和管理请求。生产环境用同一份 `app.cjs` 启动 Node 内置 SQLite Worker，独占挂载目录中的数据库。

[Vite](../packages/client/vite.config.ts) 将同一个 `buildTime` 写入入口脚本和 `dist/build-time.txt`。同一提交重新构建时，脚本中的构建时间和资源文件名也可能变化。[服务端](../packages/server/src/application.ts) 启动时从实际托管的目录读取一次，随 [Socket 连接](COMMUNICATION_PROTOCOL.md#页面版本)告知页面。发现版本不一致时提示用户自行刷新，选择「稍后提醒」后本次连接内不再提示。管理页独立使用 HTTP，不为检查版本建立观影连接。房间页、管理页或 YouTube 播放器分包加载失败时，[错误页](../packages/client/src/components/ui/ErrorBoundary.tsx) 提供整页刷新入口。只有已确认版本不一致时才提示网站已更新。

容器只接受回环连接查询 `/health` 和调用维护接口。`deploy.sh` 负责等待和切换，Node 服务记录维护截止时间、推送提醒并限制建房。有活动房间时默认最多等待 20 分钟，可用 `ALLOW_ACTIVE_ROOMS=1` 跳过等待。切换前保存活动房间快照。页面或服务健康检查失败时尝试恢复上一个单容器标签。详见[部署说明](DEPLOYMENT_GUIDE.md#空闲自动发布与强制更新)。
