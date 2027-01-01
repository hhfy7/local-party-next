# 观影、暂停和手机体验讨论记录

[历史目录](README.md) · [现行资料](../README.md) · [项目决定](../decisions/README.md)

| 日期 | 当时状态 | 经过与证据 |
| --- | --- | --- |
| 2026-12-29 | 已实现 | B 站横片在手机全屏后仍有上下黑边。`c44c43d` 改为容器全屏，早于 B 站接入。接入首版和 `5129db3` 都未请求横屏，未确认是近期回归。`b698c16` 的竖片策略保留。现在触屏设备看横片时，容器进入系统全屏后尝试锁定横屏。[问题分析](../research/playback/2026-12-29-fullscreen.md) · [跨版本对照与验收](../testing/online.md#横片全屏与屏幕方向) |
| 2026-12-21 | 已修复 | 补测发现，取消拖动后手指继续移动，浏览器仍会通过原生滑块的 `input` 改变进度。Chromium 160 模拟触屏时，暂停在片头的本地视频按 Esc 后跳到约 23 秒。现在只在可操作的进度条上阻止浏览器另行处理触摸拖动。[取消后继续滑动和重新定位](../testing/online.md#触屏拖动进度条) |
| 2026-12-21 | 已修复 | 房主在触屏上拖动一次进度条，聊天出现两条相同的跳转记录。用 Chromium 159 和同一本地样片拖动五次，`b835cfb` 发出五条命令，`0f43a5f` 发出十条。在后者只恢复从视频读回进度，又回到五条。该提交改为保留计算出的目标，滑块与视频的数值精度不同，松手后的原生 `change` 再次写入播放位置。[时间轴](../../packages/client/src/features/player/PlayerTimeline.tsx)现由 `pointerup` 提交拖动，非指针调整监听 `input`。[原片和各入口复测](../testing/online.md#触屏拖动进度条) |
| 2026-12-19 | 已实施 | 误后退会让朋友立即接任，刷新后又会误见空房。现区分[保护期与主动交接](../proposals/0009-room-recovery.md)，本人重开原件只做匹配。身份保留 60 秒，已协商传输仍只等 5 秒。[双端回归](../../e2e/specs/multiplayer.spec.ts) |
| 2026-12-16 | 方向已定，交互待验证 | 项目所有者确定以双人观影为主。直传改动合入后，因原网络多次失败，将双端诊断与跨网复测纳入首批任务，保留失败卡信息。播放状态、手机、追剧与恢复按序推进，互动最后评估。[执行清单与原型](../proposals/0006-watching-together.md)沿用[成员区提示的取舍](../research/reviews/2026-12-12-project-review/02-product.md#需要详细的开场准备页吗)。当前播放和隐私规则不变。 |
| 2026-12-15 | 已复测 | 用户截图显示 YouTube 竖片从房间入口放大后仍被转成横屏。浏览器接受容器全屏也可能旋转，竖持触屏设备改为[直接在网页内展开](../architecture/playback.md)。全屏图标移到右下角，回收常驻提示条的高度，保留授权与异常提示。见[带声音的回归与两条链接实测](../testing/online.md#竖屏影片)。 |
| 2026-12-15 | 方向判断沿用，竖持全屏策略见上条 | 用户反馈 Shorts 放大后被放在横屏中间，B 站竖片在房间内也偏小。普通链接与 Shorts 可指向同片，改按[嵌入尺寸或实际解码尺寸](../architecture/playback.md)判断。竖片由本机放大播放器容器，保留完整画面、进度和跟随入口。见[跨尺寸回归](../../e2e/specs/online-video.embed.spec.ts)与[样片实测和真机边界](../testing/online.md#竖屏影片)。 |
| 2026-12-13 | 已修正，已复测 | 管理员关房时，浏览器若同步拒绝打开 IndexedDB，会打断房间退出。句柄删除的同步和异步失败现在都由调用方处理。Chromium 模拟两种失败均能返回首页，无法保证缓存删除成功。见[清理回归](../../packages/client/src/utils/__tests__/storage.test.ts)和[场次校验](../../packages/client/src/stores/__tests__/useAppStore.test.ts)。 |
| 2026-12-13 | 已确定 | 用户选定在入房按钮下方用问句打开说明，保留房间内回看入口。区分本地直传、平台供片和管理后台可见信息，自动上报机制不变。见[界面规范](../DESIGN.md#进入房间)和[入口回归](../../e2e/specs/auth-security.spec.ts)。 |
| 2026-12-12 | 已实施 | 项目所有者要求修复传片误报、弱网超时、选片误公开及手机控制遮挡。房主核对文件后才发布，邀请显示本批预计发送量。普通接收以本机交付结果为准。字幕按版本分块收发，避免堵塞控制与入房。解除上一轮依赖冻结，更新 Node 24、pnpm 10 与相关依赖。见[协议](../COMMUNICATION_PROTOCOL.md)、[传输回归](../../e2e/specs/p2p.spec.ts)、[大字幕回归](../../e2e/specs/subtitle.spec.ts)和[手机入口](../../e2e/specs/room-interaction.spec.ts)。 |
| 2026-12-12 | 已实施 | 房主暂停时，部分手机会推迟预加载。按项目所有者确认的方案，成员自动加载一次，必要时点击加载画面。避免用播放后立即暂停的方式触发成员临时暂停。[验收](../testing/online.md#暂停后从邀请链接进房) · [三端回归](../../e2e/specs/online-video.bilibili.spec.ts) |
| 2026-12-12 | 已复测 | WebVTT 首句紧贴文件头且时间损坏时，预检和浏览器都可能漏掉同一句。上传前检查区块内误入的时间行，拒绝整轨并保留旧字幕。见[文本预检](../../packages/client/src/features/subtitle/__tests__/subtitle.test.ts)、[发布条件](../../packages/client/src/features/subtitle/__tests__/useSubtitle.test.tsx)和[三端回归](../../e2e/specs/subtitle.spec.ts)。 |
| 2026-12-12 | 已确定 | 项目所有者确认方案 B。成员可临时暂停，房主跳转只更新暂停画面，避免突然出声。成员点播放才恢复跟随。全员在列表里看到暂停状态，聊天不通知。取代[独立观看与手动追赶](2026-12-12-video-sources.md)。手机已出画面但显示加载中与进度脱离可分别复现。见[协议](../COMMUNICATION_PROTOCOL.md)、[本地回归](../../e2e/specs/multiplayer.spec.ts)和[手机验证边界](../testing/online.md#哔哩哔哩点播)。 |
| 2026-12-12 | 已实施，待验收 | 房主主动选片才能发布，成员只报匹配。成员资格以服务端确认的入房请求为准，能播与跟随分开判定。接收端提交本机文件后即使房间确认中断也提示已保存。[逐项复验与剩余条件](../research/reviews/2026-12-12-project-review/03-acceptance.md) · [性能对照](../PERFORMANCE.md#2026-12-12-工程复测结果) |
| 2026-12-12 | 已确定 | 用户确认首页直接创建或加入，候场按链接自动识别，确认后全员加载。本地文件先在本机打开，分享单独确认。手机默认聊天，视频操作归属画面下方。[界面规范](../DESIGN.md) · [选片回归](../../e2e/specs/online-video.picker.spec.ts) · [手机回归](../../e2e/specs/mobile-layout.spec.ts) |
