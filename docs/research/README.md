# 调研目录

原始报告记录当时的样本、实验和建议。复跑旧记录中的 Playwright 命令时，将 `pnpm test` 换成 `pnpm test:e2e` 并指定场景，见[常用命令](../TESTING.md#常用命令)。沿[项目决定](../decisions/README.md)查看采用理由，沿[需求看板](../proposals/README.md)查看实施与验收。新增研究见[留档规则](../AGENTS.md)。

[聊天和待播](#聊天和待播) · [平台与原型](#多视频源同屏) · [产品和工程](#产品和工程复核) · [直传与其他专题](#其他专题的记录位置)

## 聊天和待播

| 研究问题 | 调研和原型 | 后续进展 |
| --- | --- | --- |
| 怎样让微信好友点卡片加入同一场放映？ | [微信分享、点击跳转和 B 站接收能力](chat/2026-12-21-wechat-invite.md#结论) | 调研结束。暂缓微信卡片，保留一键复制链接。 |
| 手机分享竖片时为什么只看到卡片底部？ | [裁切、下拉刷新与面板交互](chat/2026-12-20-mobile-share.md) | [手机回归](../../e2e/specs/mobile-safe-area.spec.ts)。 |
| 短链如何变成全房可见的推荐？ | [三条样本与公开实现](chat/2026-12-13-video-sharing.md) · [聊天原型](chat/2026-12-13-chat-demo.html) · [房主私下选片](chat/2026-12-13-chat-demo.html#preview) · [多端布局](chat/2026-12-13-chat-layouts.jpg) | [提案 0004 已实施](../proposals/0004-video-sharing.md#验收与留档) |
| 长链接为什么从 P2 变成 P1？ | [截断原因与双端复测](chat/2026-12-13-chat-link-length.md) | 已修复，见[发送与预览](../USAGE.md#聊天与待播)。 |
| 待播如何去重，能否提前传下一片？ | [视频身份与请求次数](chat/2026-12-13-up-next.md#同一视频怎样去重) · [提前分享方案](chat/2026-12-13-up-next.md#第二阶段--看-a-时提前分享-b) | [加入待播](chat/2026-12-13-up-next.md#第一阶段--从哪里进入待播)已实现。提前分享仍在讨论。 |

## 多视频源同屏

2026-12-12 的[讨论回顾](../history/2026-12-12-video-sources.md)说明哪些设想被采用、哪些已被取代，以及合并 YouTube 后原有用户能看到什么变化。[分项调研](multi-video-sources/README.md)保留接入前的证据。

| 研究问题 | 原始材料 | 后续决定与状态 |
| --- | --- | --- |
| 手机长按视频时怎样区分慢放和回退？ | [样片、触屏事件与房间同步](playback/2027-01-01-hold-speed.md) | 已实施[房主长按调速](../USAGE.md#播放与字幕)。 |
| 弱网下如何区分缺数据、信令迟到和直连不通？ | [单测反例、覆盖率和分项复测](playback/2026-12-31-bilibili/weak-network.md) | 含限速叠加迟到心跳的两种恢复顺序、重复断线、续传写入与还原旧代码的验证。 |
| 有人持续落后时，怎么发现和一起等？ | [五个项目、三端对照、时钟与预缓冲实验](playback/2026-12-31-bilibili/validation.md) | [连续观看与状态复测](playback/2026-12-31-bilibili/implementation.md) · [主动等人和低码率未实施](../proposals/0017-playback-continuity.md#未完成事项)。 |
| B 站提前缓冲了，为什么还会卡或回跳？ | [双端实测、单端限速和迟到心跳对照](playback/2026-12-31-bilibili/README.md) | 已复现同步回跳，见[实施复测](playback/2026-12-31-bilibili/implementation.md)。[复测方法](playback/2026-12-31-bilibili/README.md#如何复测) |
| 为减少手机控件问题，值得换 Vidstack、ArtPlayer 或 Video.js 吗？ | [播放器对照实测、暂停截图和验收建议](playback/2026-12-29-controls/README.md) | 沿用现有播放器，见[交互规则](../DESIGN.md)和[发布检查](../TESTING.md#github-actions)。 |
| 横片全屏后为什么上下仍有大片留黑？ | [全屏与屏幕方向](playback/2026-12-29-fullscreen.md) | [两版对照和真机验收](../testing/online.md#横片全屏与屏幕方向) |
| 为什么打开本地视频还能搜到 PNG？ | [文件管家筛选与浏览器对照](playback/2026-12-19-video-picker.md) | [选片时初筛，播放时检查解码](../decisions/README.md#本地选片)。 |
| 一个入口怎样选片、换片？ | [初稿](multi-video-sources/source-picker-v1.md) · [第一版原型](multi-video-sources/source-picker-v1.html) · [第二版选片稿](multi-video-sources/source-picker-v2.md) · [第二版原型](multi-video-sources/source-picker-v2.html) | 已采用统一入口。裸 BV 号和手动识别属于早期方案。现行操作是粘贴完整链接、自动识别、房主确认。[交互规则](../DESIGN.md) |
| 为什么新地址也会被浏览器拦截？ | [两版实测、403 与 ORB、开源播放器的恢复策略](multi-video-sources/bilibili/2026-12-29-orb.md) | [单片与连播回归](../testing/online.md#离线网络专项) |
| 哔哩哔哩能否直接播放，遇到 403 怎么办？ | [星靛同屏对照、音视频与跳转复测](multi-video-sources/bilibili/README.md) · [双端原始记录](multi-video-sources/bilibili/logs/) | 已接入符合条件的单段 MP4。健康端保留当前地址，故障端尝试换址。[真实房间验收](../testing/online.md#哔哩哔哩点播) |
| B 站单片、分 P 和合集如何连播？ | [交互取舍、双端实验与设备验收步骤](multi-video-sources/bilibili/2026-12-13-bilibili-autoplay.md) | [连播操作](../USAGE.md#哔哩哔哩) · [回归与实测](../testing/online.md#哔哩哔哩点播) |
| YouTube 能否跟随房主前后跳转？ | [官方能力与 GitHub 实现对照](multi-video-sources/youtube-douyin/README.md) · [复测脚本](multi-video-sources/youtube-douyin/probe.mjs) | [提案 0003](../proposals/0003-youtube-sync.md)已合并。密钥可选，真实平台双端验收待完成。 |
| 抖音能嵌入，能否由房间控制？ | [开放平台接口与双端实验](multi-video-sources/youtube-douyin/README.md) · [浏览器记录](multi-video-sources/youtube-douyin/logs/2026-12-12.jsonl) | 暂缓接入。现有证据不足以让外层页面读取进度并同步跳转。[重新评估条件](../proposals/0003-youtube-sync.md#验收与未决事项) |

## 产品和工程复核

2027-01-02 · [2 Mbps 能同时开多少个双人房间？](capacity/README.md) 生产构建分档压测、弱网和静态资源对照，附[五位房号分配与场次隔离](capacity/rooms.md)。

2027-01-02 · [Chrome 和 Safari 能一起看吗？](reviews/2027-01-02-browser-compatibility.md) 对照 Chrome、Chromium 和 Linux WebKit 的同片同步、直连与存储，记录旧版故障和真机验收优先级。

2027-01-02 · [朋友只收到一条链接，知道怎么一起看吗？](reviews/2027-01-02-invite/README.md) 走查复制、入房、等待和本地分享，附[七组主流程效果图](reviews/2027-01-02-invite/journey.html)。第二轮方案已落实到[界面规范](../DESIGN.md#渐进式披露)与客户端。

候场、晴海入夜和白鸥试映的原型与脚本见 [Git 历史中的试映目录](https://github.com/hhfy7/local-party-next/tree/1974c7e6ddd6dbf8c20c1522686cead3cbcd36c1/docs/research/reviews)。

2027-01-01 · [测试和样式应该跟谁放在一起？](reviews/2027-01-01-test-css.md)核对 Vitest 发现范围与客户端 CSS 引用，记录迁移前后的清单与布局对照。

2026-12-30 · [房间聊天需要逐条签名吗？](reviews/2026-12-30-socket-message-integrity.md)核对连接、入房凭据、消息作者和重试去重，列出公网部署检查与服务端限频建议。

2026-12-30 · [晴海入夜时，白鸥去了哪里？](reviews/2026-12-30-star-gull/README.md)把星鸥放回首页与四人候场，比较发光展翼和白鸥飞远两种处理。第二轮已用于[正式界面](../proposals/0016-night-scene.md#正式客户端)。

2026-12-30 · [晴海入夜试映](reviews/2026-12-30-blue-hour/README.md)记录日月开关原速、拖动回程、同一机位的暮色与夜间倒影。采纳结果见[夜景优化](../proposals/0016-night-scene.md)。

2027-01-01 · [哪些真实故障值得用单测拦住](reviews/2026-12-29-unit-tests.md)记录分支缺口查询、反馈过期竞态、存储事务、各轮改错结果与运行开销。

2026-12-21 · [回到首页的失效房号与切回后的重连等待](reviews/2026-12-21-room-return.md)。空房过期、握手挂起、静默丢包与提前重试对照。已加入前台恢复和首页场次核对。

2026-12-21 · [等你一起 · 手机与电脑四景试映](reviews/2026-12-21-company/touch/README.md)试验滑动、鼠标悬停和朋友入场同时发生时的衔接。已接入[正式候场](../proposals/0011-screening-interaction.md#四景跟手与入场衔接)。

2026-12-21 · [安卓桌面快捷方式与 PWA 安装](reviews/2026-12-21-android-pwa.md)核对公网 IP 证书和 Chrome 安装条件。已采用[从桌面启动到首页](../USAGE.md#安装到手机桌面)的方案。

2026-12-21 · [等你一起 · 四景候场试映](reviews/2026-12-21-company/README.md)用隔谷窗灯、帆船、旅人和星光试验[克制的判断标准](reviews/2026-12-21-company/README.md#克制的判断标准)。后续[五景一到七人试映](reviews/2026-12-21-company/seven/README.md)把后来者放进远景。七人版已接入[正式候场](../proposals/0011-screening-interaction.md#五景一到七人候场)。

2026-12-21 · [朋友到了，候场画面该有什么变化？](reviews/2026-12-21-lobby-presence.md)以晴海为例，对照房主独自选片和朋友在场时的标题，已采用[本机时段和已确认在场判断](../DESIGN.md#从选片到开播)。

2026-12-21 · [风景怎样动才自然](reviews/2026-12-21-sea/README.md)用[互动试映](reviews/2026-12-21-sea/sea.html)保留晴海，重做星蚀、海岸、沙丘和山林，用问句表达朋友在场。附参考与帧间隔检查。已接入[正式客户端](../DESIGN.md#动效)。

2026-12-20 · [单机发布与 SQLite 续看](reviews/2026-12-20-deploy/README.md)对照单人断线、正常停服和进程崩溃，列出空闲自动发布、强制更新及回到原场次所需的数据与限制。[提案 0013](../proposals/0013-deploy-recovery.md)

2026-12-20 · [怎样发现状态与操作之间漏掉的判断](reviews/2026-12-20-operation-checks/README.md)用分享邀请对照类型检查、跨文件协议检查和操作顺序测试，附可复测的原型补丁。

2026-12-20 · [保留现有功能，哪些逻辑值得精简？](reviews/2026-12-20-simplification.md)用重连和多张失败分享卡做对照，区分重复维护的状态、重复执行的工作和必须保留的校验，列出改动顺序与验收条件。

2026-12-20 · [TypeScript LSP 跨包引用调查](reviews/2026-12-20-lsp.md)对照声明与使用处的查询结果，记录路径别名导致的漏报、修复开销和静态调用分析的边界。

2026-12-20 · [多人房间在断线、交接与换片后如何安全恢复](reviews/2026-12-20-room-state-recovery.md)从房主看不到分享入口追到两端影片不一致，记录六条诊断路径，提出状态划分、恢复规则与四层验证方案。

2026-12-20 · [维护性审查与实施顺序](reviews/2026-12-20-maintainability-and-tests.md)汇总值得拆分的文件、测试缺口、对照结果和验收方法。

2026-12-20 · [换片、交接与空房恢复的独立复核](reviews/2026-12-20-room-consistency/README.md)重放六条断线与交接路径，对照同片重选、坏片、未另存副本及访客入房中断，附可重放的浏览器和服务端诊断。后续见[房间状态与恢复验收](../proposals/0012-room-consistency.md#验收)。

### 2026-12-19 · 代码规模与维护难点

[生产源码复核](reviews/2026-12-19-code-complexity.md)按前端、服务端、共享代码与样式统计行数，对照分支复杂度与测试，定位分享卡、播放同步、选片和诊断中需要一起验证的规则。

### 2026-12-19 至 20 · 从建房到一起开播

[手机浏览器覆盖网页播放控件](reviews/2026-12-20-mobile-video.md)核对「畅播」截图、网页与宿主的权限边界、画面外控件和短屏验证。

[提案 0011](../proposals/0011-screening-interaction.md)的交互与样式已在正式客户端实施。[改造前后对照](reviews/2026-12-19-screening/README.md#正式客户端复测) · [研究目标](reviews/2026-12-19-screening/README.md#研究目标) · [待播列表](reviews/2026-12-19-screening/README.md#待播列表) · [正式版站外邀请](reviews/2026-12-19-screening/README.md#正式版站外邀请) · [邀请试验与部署](reviews/2026-12-19-screening/README.md#邀请试验与部署)

[调研与复测](reviews/2026-12-19-screening/README.md)对照新版入口、日夜场、聊天、待播与传输，附 [19 种窗口实测](reviews/2026-12-19-screening/README.md#多尺寸实测)和[逐项动效建议](reviews/2026-12-19-screening/README.md#逐项交互走查)。[房间原型](reviews/2026-12-19-screening/preview.html)可切换房主和朋友视角，[聊天对照](reviews/2026-12-19-screening/share.html)演示邀请消息的纯链接与卡片。

### 2026-12-13 · 主分支全流程复核

[六个场景的对照复测](reviews/2026-12-13-master-review.md)说明何时会影响一起观影、怎样恢复，以及哪些是现行规则。另附[测试范围和待验证条件](reviews/2026-12-13-master-review.md#验证范围)。

### 2026-12-13 · 竞品与工程质量复核

[竞品、功能机会与工程实测](reviews/2026-12-13-product-and-quality.md)记录竞品取舍、三次旧缺陷对照、测试覆盖边界和 20 个提交的文档抽样。[主分支复测](reviews/2026-12-13-product-and-quality.md#归档时复核)保留调研当时的结果。换片面板与成员警告修复、聊天预览、传输恢复入口和待播进展见[片源讨论](../history/sources.md)和[直传讨论](../history/transfer.md)。

### 2026-12-12 · 项目深度调研

1. [工程执行稿](reviews/2026-12-12-project-review/01-engineering.md)　按五个阶段完成六项架构调整和 15 项缺陷修复，独立验证性能与自动化测试。当时采用的依赖冻结随后解除，见[工程记录](../history/engineering.md)。
2. [产品讨论备忘](reviews/2026-12-12-project-review/02-product.md)　保留聊天选片等早期候选，当前做法见[使用说明](../USAGE.md#聊天与待播)。
3. [工程复测记录](reviews/2026-12-12-project-review/03-acceptance.md)　逐项列出修复提交、回归、环境限制和[原始测量](reviews/2026-12-12-project-review/03-measurements.json)。

## 其他专题的记录位置

| 专题 | 决定与证据 |
| --- | --- |
| 手机开热点，调整网络后立即重试能提高直传成功率吗？ | [现版与提前请求的配对实验、回退条件和建议复审](reviews/2026-12-29-ice-retry/README.md) |
| 跨网传片曾经成功，增加大文件续传后为何又超时？ | [三个版本的对照、ICE 重试窗口与无中继方案](reviews/2026-12-20-direct-ice/README.md) |
| 热点与 Wi-Fi 间大小文件均在 0 B 超时 | [两版对照、迟到的可用地址与双向丢包](reviews/2026-12-20-ice.md) |
| 本地影片直传慢，手机切后台后中断 | [双端区间、慢写与确认延迟实测](reviews/2026-12-19-transfer-bench.md) · [分享卡速度、手机续传与提前开播估算](reviews/2026-12-19-p2p-playback.md) · [两轮发送窗口实验](reviews/2026-12-19-p2p-playback.md#发送窗口对照) · [收完后刷新](reviews/2026-12-19-p2p-playback.md#接收完成后刷新) · [复测脚本](reviews/2026-12-19-window.cjs) |
| 手机控房、本地文件匹配、跨设备传片 | [2026-12-11 讨论与调查](../history/2026-12-11-room-transfer.md)记录分享卡、站点配额、完整哈希和直接写入文件的取舍。后续[跨网受控对照](../testing/transfer.md#受控对照记录)单独保留。早期手机布局已由[现行设计](../DESIGN.md)更新。 |
| 房间交互、深浅主题与性能 | [品质升级计划](../history/quality-upgrade.md)保留早期目标，新版见[四版原型](../assets/party-roadmap.html)。[性能实测](../PERFORMANCE.md)记录首帧、组合负载和多 GiB 接收，测试条件与结果一并保留。 |
| 直传回归为什么拖慢发布 | [GitHub Actions 计时与收集结束标记对照](../PERFORMANCE.md#流水线分组与耗时) · [分组与复测](../TESTING.md) |
| 本地管理后台、SQLite 和播放诊断 | [播放诊断原型](../assets/admin-playback.html) · [提案 0001 和 0002](../proposals/README.md) · [现行部署与备份](../DEPLOYMENT_GUIDE.md#管理入口与口令) |
