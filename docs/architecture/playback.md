# 播放器和会话身份

[架构地图](../CURRENT_ARCHITECTURE.md) · [控制权与暂停](../decisions/README.md#观影与暂停) · [影片权威状态](../COMMUNICATION_PROTOCOL.md#影片权威状态) · [在线选片](sources.md)

## 同步和临时暂停

- 播放控制走原生媒体事件。成员根据单调时钟和连接往返时间估算目标，微小漂移保持原速度，小漂移轻微调速，大漂移跳转；离散 seek 立即发送。房主点按时间轴直接定位，拖动只预览时间，松手后定位。成员只读进度。成员解码目标帧期间心跳不重复定位。房主跳转后连续一个同步周期仍缺少数据，房间才进入缓冲等待。画面点按用 300 毫秒区分单击与同区域、同输入方式的双击。触屏单点唤出隐藏的控件，或在确认单击后收起可见控件。触屏中央双击和鼠标单击切换播放。播放中，浮层在触屏空闲 2 秒或鼠标空闲 3 秒后淡出。失焦、页面可见性切换、媒体状态切换、房主交接或换址都会取消未决单击。播放、暂停和画面中止用原生事件更新控制栏。期间第二次按下会先撤销单击，等点击完成再判定区域，抬手迟到或转成滚动都不误播。鼠标中央双击、全屏按钮或 F 切换全屏，房主可通过两侧双击和控制栏按钮前后跳 10 秒，方向键每步预览 5 秒，长按和拖动都在松开时提交一次；Esc 或失焦取消预览。远程播放与暂停事件分别按队列计数识别；异步播放请求在新暂停或会话切换后失效，浏览器的暂时中止不误报为播放权限不足。
- 成员临时暂停时，播放器在本机记住暂停位置，向房间报告 `paused`。新的房主跳转仅更新该位置，普通心跳、房主开播和调速都不会解除临时暂停。换址或短断重连时，通过快照的 `lastSeek` 识别错过的跳转，取房主当时指定的目标，避免把之后的播放时间算入暂停画面。点播放恢复跟随，按房间最新进度、倍速和播放状态执行。换片或房主移交开启新版本，清除旧暂停点。
- 本地片和哔哩哔哩共用[标签页播放标记](../../packages/client/src/features/player/playback/tabPlayback.ts)。`sessionStorage` 最多保留一条，按场次、场内成员代号、角色和媒体版本核对，只记静音（含音量为零）与成员临时暂停。站内后退保留本标签的标记，主动离房、身份或版本变化、两个标记都取消时清除。连播原页按既有规则跨集延续。存储受限时原播放器仍可用。重载后，确认入房且片源匹配才在首次播放前恢复。暂停取房间快照，之后只响应新的跳转。不保存个人进度、文件信息、链接、凭据或草稿，不增加上报字段。

## 播放器与媒体版本

- 两种播放器共用 [FollowPolicy](../../packages/client/src/features/player/playback/syncPolicy.ts) 解释过期快照、应用与纠偏、临时暂停、等待和恢复。[PlaybackClock](../../packages/client/src/features/player/playback/PlaybackClock.ts) 用低延迟样本估算上下行时间，心跳绑定最新序号。原生播放器起播时相差不超过 250 毫秒可用原帧起播，按一个心跳周期调速，最多偏离基础速度 4%。常规播放相差不足 200 毫秒不会触发调速，已开始的调速在差距缩至 50 毫秒以内时结束。显式跳转单独执行。YouTube 层依据缓冲期间实际媒体位移和平台倍速处理，避免把停顿当成手动跳转。

- [PlaybackController](../../packages/client/src/features/player/playback/PlaybackController.ts) 负责订阅和卸载、发送心跳、判断缓冲并分派原生媒体事件。[HostPlayback](../../packages/client/src/features/player/playback/HostPlayback.ts) 区分首次进入、房主重连和成员接任。接任期间等待新 revision，恢复定位和播放完成后只发一次状态。[FollowerPlayback](../../packages/client/src/features/player/playback/FollowerPlayback.ts) 处理命令去重、漂移修正与临时暂停，区分同步命令触发的浏览器事件和成员操作。两个角色模块均不访问 Socket 或全局状态。
- [在线会话标识](../../packages/shared/src/types.ts) 由房间内的 revision、平台 ID、视频 ID 和分集 ID 共同确定。字幕、同步控制器、资源清理和异步换址使用同一标识。相同会话收到新的快照对象时，更新标题和字幕，保留本机可用地址。即使重放相同分集，新 revision 也会让上一次播放的事件和换址结果失效。
- [原生播放区](../../packages/client/src/features/player/VideoStage.tsx)在连播时按首集版本保留视频元素和网页全屏容器。房主移交时先收到身份变化，再收到递增的媒体版本。用本次播放开始时的房主成员标识与新房主比较，只有房主确实变更、版本相邻且平台、影片、分集都相同时才沿用原视频元素。地址未变时保留已解码画面，暂停与恢复仍由新版本的控制器负责。换了连接的同一位房主重新选片时照常加载。见[移交与归还回归](../../packages/client/src/features/player/__tests__/VideoStage.test.tsx)。
- [YouTubePlayer](../../packages/client/src/features/player/youtube/YouTubePlayer.tsx) 只在确认 YouTube 影片后挂载。加载官方脚本前清除地址栏的邀请令牌。组件按会话标识和本机重试次数重建，切换时释放计时器、订阅和 iframe。房主用平台控件操作，成员在本次进房首次跟随时主动开启。创建官方播放器后等待就绪，20 秒时显示重试和单独观看，60 秒仍未就绪则报告超时并保留原 iframe。迟到的就绪事件仍可启动控制器，实际播放后才能恢复可播放状态。收到就绪或平台错误、手动重试与换片时取消等待计时。脚本启动播放前检查页面可见且播放器露出超过一半。错误只影响当前设备，房主播放中失败会冻结房间进度。

- [YouTubePlayback](../../packages/client/src/features/player/youtube/YouTubePlayback.ts) 使用 [IFrame API](https://developers.google.com/youtube/iframe_api_reference) 的状态与倍速事件，配合每 250 毫秒一次的本地时钟采样识别跳转。房主播放中约每两秒发一次心跳。缓冲满两秒后只发一次 `waiting`。若进入缓冲时已观察到超出正常进度的跳变，且恢复时仍在该目标附近，房主发 `seek`，更新成员的临时暂停画面。普通长缓冲和返回前台时的进度差按 `restore` 处理。重连时丢弃旧样本，按房间冻结位置预载。[控制器回归](../../packages/client/src/features/player/youtube/YouTubePlayback.test.ts)使用模拟时钟，真实平台能否在缓冲开始时读到目标仍需[双端验证](../testing/online.md#youtube-点播)。
- 成员通过共用的 [targetTime](../../packages/client/src/features/player/playback/syncPolicy.ts) 估算进度，显式跳转直接跟随，心跳偏差超过 1.5 秒才尝试定位，两次纠偏至少间隔四秒。受限于官方可用倍速，无法做细粒度调速。暂停且尚未启动时用 `cueVideoById` 预载，避免 `seekTo` 隐式播放。成员临时暂停时保留暂停画面，点击播放恢复跟随。成员通过官方控件跳转或调速时按跟随状态纠正。设备不支持房主倍速时暂停并提示。

[换址](../../packages/client/src/features/player/playback/StreamRecovery.ts)请求未返回，或新地址等待首帧时报网络错误、超时，浏览器已确认离线时进入等待。恢复联网并确认仍在同一房间会话后，由已有心跳发起一次新请求。忽略离线期间的旧回包。解码错误由用户处理。单片与连播在首帧前共用[有次数上限的换址策略](sources.md#首帧与地址恢复)。

## 画面反馈

[播放器](../../packages/client/src/features/player/VideoPlayer.tsx)用真实解码状态区分首次揭幕、连续切集与同片恢复。同一连播保留视频节点。播放会话和地址一起改变时，[幕布](../../packages/client/src/features/player/PlayerCurtain.tsx)在写入新地址之前把已解码画面绘到一张长边最多 1280 像素的本地画布，仅供显示，不读取像素、不导出。解码器不提供画面时继续显示加载状态。切集期间时间轴保留旧读数并停用拖动，新集首帧可用时恢复监听并立即读取新时间。淡出结束、取消或卸载时移除画布，减少动效时直接移除。同源移交和同集换址不取帧。

[影片信息](../../packages/client/src/features/player/VideoActions.tsx)只在同一次连播中保留上一集的片名和来源文本。工具栏只在连播中按版本重建。本地首片发布后，媒体广播带来新版本。此时保留原换片按钮，以便关闭面板时恢复焦点。

首帧动画只负责显示，不能改变就绪、播放授权和成员临时暂停。控制栏隐藏后，以进度行、工具行和各个分享标记的实际位置区分点按控件和点按画面。切换影片或角色时撤销尚未判定的点按，清理旧的跳转提示。等待、连播与字幕重试共享提示区域，播放器外的跟随与授权操作仍由本人决定。见[交互回归](../../e2e/specs/screening-player.spec.ts)和[片尾序号处理](sources.md#哔哩哔哩与连播)。

## 画面方向和全屏

本地、哔哩哔哩和 YouTube 横片在房间播放器容器成为 `document.fullscreenElement` 后，才向支持方向锁的触屏设备请求 `landscape`。主指针为鼠标等精确指针时跳过。原生视频使用解码尺寸，YouTube 使用嵌入尺寸。宽高有效且宽大于高时请求，尺寸迟到时补判。同片换址沿用已知比例，连播切集时等待新片尺寸。退出系统全屏、卸载、清空媒体或画面转为非横片时调用 `unlock()`，也取消尚未完成的请求。方向接口缺失或请求失败时保留全屏，不影响房间同步。网页全屏、系统单独接管的视频和 iframe 自行进入全屏时，房间不申请方向锁。[方向回归](../testing/online.md#横片全屏与屏幕方向)

- 原生影片按 `videoWidth` 和 `videoHeight` 判断竖片，元数据就绪、解码尺寸变化和媒体清空时重新判断。YouTube 在同一次 `videos.list` 请求中指定宽高上限，只读取 `player.embedWidth` 和 `player.embedHeight` 计算比例。短链和普通链接可以指向同一影片，封面也可能横向，均不作为方向依据。竖片和以触屏为主的设备上的横片用 [`fs=0`](https://developers.google.com/youtube/player_parameters#fs) 关闭嵌入播放器的全屏按钮，保留官方播放控制与字幕。创建播放器时确定全屏入口，播放中接入鼠标不重建 iframe。
- 原生播放器与 YouTube 的房间全屏按钮共用 [usePlayerFullscreen](../../packages/client/src/features/player/usePlayerFullscreen.ts)。触屏设备竖持播放竖片时直接用网页布局展开，因为有些浏览器接受 `requestFullscreen()` 后仍会强制横屏。其他情况下优先请求容器全屏，竖片和触屏设备上的 YouTube 横片在不支持或请求失败时也用网页布局。支持 `CloseWatcher` 的浏览器在网页全屏期间监听返回手势，退出或卸载时释放监听。切换只改变原容器的布局，不移动或重建 iframe，也不改变房间播放状态。
