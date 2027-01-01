# 手机上长按视频，左边慢放还是回退？

2027-01-01 · 调研基线 `master` 的 `f166051`。下文保留调研时的候选建议。后续已确认并实现[房主左慢右快](../../decisions/README.md#观影与暂停)。实际恢复方式见[房间协议](../../COMMUNICATION_PROTOCOL.md#影片权威状态)，沿用连接断开时的冻结流程，未新增独立续期计时器。

## 看时间码就能分清三种需求

假设从 01:00 开始按住左侧 4 秒，松手前看时间码。

| 想看到什么 | 操作 | 适合的场景 |
| --- | --- | --- |
| 连续走到 01:03 | 临时慢放，0.75× | 想听清接下来的话 |
| 跳到 00:55，再正常往前播 | 定点回退，向前面跳 5 秒 | 想重听刚错过的一句 |
| 连续倒到 00:56 | 反向播放，−1× | 想边倒看边找某个画面 |

优先建议临时调速。「加快一点」「减少一点速度」都在说快慢。房主已有左侧双击退 10 秒，留着它就能重听上一句。如果目标是往回找画面，可考虑按住时只预览目标时间、松手跳一次。这样还能避免每次回退都给全房发一条跳转消息。

## 建议的需求描述

手机上，房主播放本地视频或哔哩哔哩原生视频时，单指按住视频画面右半边 400 毫秒，跟随播放的全房成员一起加快一档。按住左半边则减慢一档。每档 0.25×，按多久都只变一档。画面持续提示实际倍速，松手恢复按下前的速度，进度从此刻继续。比如原来是 1.25×，右按变 1.5×，松手回 1.25×。

按下位置决定方向。只在常用菜单的 0.5× 至 2× 内调节，已到边界就保持并提示，原速在范围外时先停用手势。暂停、换集和控件区域不触发。保留原来的单击、双击和倍速菜单，成员的临时暂停不受影响。触发时长、步幅和边界要用真机试手感。

## 先说清哪些词

按对实现的影响排列。每行最后一列都可以单独作为开发要求。

| 对应的说法 | 术语与例子 | 可以怎样提要求 |
| --- | --- | --- |
| 按住才生效 | [按住临时加速，YouTube 的 press and hold](https://blog.youtube/news-and-events/youtube-new-features-2023/) 在按住期间切到 2×，松手结束。 | 借用按住与松开的方式，按原速加减一档。 |
| 加快、减慢一点 | [播放速率 playbackRate，HTML 媒体元素](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/playbackRate) 决定一秒能播过多少内容。 | 从 1× 开始，右按 1.25×，左按 0.75×。 |
| 退回刚才 | [定位 seek，HTML 媒体元素](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/currentTime) 通过修改 currentTime 跳到另一个时间点。 | 双击回退时改进度，长按慢放时保持进度连续。 |
| 往回看 | [反向播放 reverse playback，HTML 媒体元素](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/playbackRate) 让时间递减，负倍速的浏览器支持有限。 | 如果需要倒着看，单独验收画面能否连续倒播。 |
| 按住多久 | [长按识别 long press，Flutter](https://api.flutter.dev/flutter/gestures/LongPressGestureRecognizer-class.html) 要求手指在原处停留一定时间才触发。 | 先试 400 毫秒，从手指落下开始计时。 |
| 单击、双击、长按共存 | [手势竞争 gesture arena，Flutter](https://docs.flutter.dev/ui/interactivity/gestures) 让多个候选手势只胜出一个。 | 第二下按住达到阈值就取消双击，松手不再收放控件或跳转。 |
| 手按着会抖 | [移动容差 touch slop，Flutter](https://api.flutter.dev/flutter/gestures/kTouchSlop-constant.html) 用移动距离区分轻微抖动与拖动。 | 触发前试用 10 个 CSS 像素的容差，超出就放弃识别。 |
| 手指滑出画面 | [指针捕获 pointer capture，Web Pointer Events](https://developer.mozilla.org/en-US/docs/Web/API/Element/setPointerCapture) 让后续指针事件继续交给原元素。 | 用同一根手指的事件结束调速，跨过中线不反向。 |
| 被滚动打断 | [指针取消 pointercancel，Web Pointer Events](https://developer.mozilla.org/en-US/docs/Web/API/Element/pointercancel_event) 表示浏览器中止了这串指针输入。 | 取消时撤销计时或恢复原速，不能只等抬手。 |
| 切到别的应用 | [页面可见性变化 visibilitychange，Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event) 能告诉页面它已转入后台。 | 页面隐藏时主动结束长按，断网时由房间另行兜底。 |

### 相邻领域能借什么

- [音频剪辑里的擦听（scrubbing），Audacity](https://manual.audacityteam.org/man/scrubbing_and_seeking.html) 把定位、方向和速度分开。如果目标是找上一句话，可以借用拖动预览与松手定位。剪辑软件能在本机来回试听，这里的每次正式定位都会影响别人。
- [移动界面里的手势竞争，Flutter](https://docs.flutter.dev/ui/interactivity/gestures) 让轻点、长按和滚动互相让路。可借用移动容差和只执行一个动作的规则。网页还要处理浏览器在抬手后派发的点击，Flutter 的阈值也不能直接当作手机网页的实测结果。

## 项目里哪些地方决定实现

- [画面输入](../../../packages/client/src/features/player/VideoPlayer.tsx) 用 300 毫秒判定双击，左右各 30% 跳 10 秒，中央 40% 双击切换播放。长按单独按画面中线分区。避开进度条、按钮、分享标记和隐藏时只唤醒控件的位置。[视频入口](../../../packages/client/src/features/player/VideoStage.tsx) 单独加载 YouTube 播放器，暂不覆盖嵌入画面。
- [倍速菜单](../../../packages/client/src/features/player/PlayerControls.tsx) 由房主操作。[播放控制器](../../../packages/client/src/features/player/playback/PlaybackController.ts) 在房主调速时发出 `rate`，[成员端](../../../packages/client/src/features/player/playback/FollowerPlayback.ts) 会纠正本机擅自改动的倍速。[服务端](../../../packages/server/src/socket/handlers/syncHandler.ts) 只接受房主发出的 0.25× 到 4×，对 `seek` 写聊天消息，调速不写聊天消息。
- **临时速度可能被继承。** [房间快照](../../../packages/server/src/state/media.ts) 只有一份速率，[房主交接](../../../packages/server/src/state/roomMembership.ts) 和[连播](../../../packages/server/src/socket/handlers/sourceHandler.ts) 都可能沿用它。仅靠松手发第二次调速，房主断线时可能丢掉恢复指令。建议房间区分基础倍速和临时倍速。临时值随有效心跳续期，超时、断线、移交或换集时清除。恢复时从实际已播到的位置继续，旧手势不得覆盖新房主、新片或新选择的倍速。

## 样片和触屏实验

Debian 13，Node 24.24.0，Playwright 1.66.0，系统 Chromium 156.0.8078.79 无头模式，390 × 844，开启 isMobile 和 hasTouch。两个实验分别使用原生视频和简化触摸层，没有接入房间。

1. 将[仓库样片](../../../e2e/test-assets/small-video.mp4) 读成 Blob URL，用静音、内联的 video 播放。依次设为 1、1.25、1、0.75、1、1.25、1.5、1.25，每档等约一秒，比较前后 currentTime 并记录 ratechange 和 seeking。第二档推进 1.209 秒，第四档推进 0.740 秒。最后由 1.5× 恢复到 1.25×，全程未触发 seeking。再设 −1× 抛出 NotSupportedError，仍是 1.25×。暂停后将 currentTime 减 2，触发一次 seeking，从 8.838 秒到 6.838 秒。
2. 在两屏高的页面放一个高 360 像素的触摸层，沿用[画面样式](../../../packages/client/src/features/player/player.css)的 `touch-action: manipulation` 和 `user-select: none`。用 Chromium 的 Input.dispatchTouchEvent 在 (305, 240) 按住 650 毫秒再松开，观察到 `pointerdown → pointerup → lostpointercapture → click`。第二轮按住后向上滑到 y=165 再到 95 后松开，只收到 `pointerdown → pointercancel → lostpointercapture`。因此恢复要能重复调用且只生效一次，抑制点击也只限同一手势，不能吞掉下一次轻点。

**手势复核** 在 iPhone Safari、Android Chrome 的竖屏与横屏全屏里，检查系统长按菜单、滚动、跨中线、双指、后台和控件误触。按[手机双击](../../../e2e/specs/video-controls.spec.ts)和[多人跟随](../../../e2e/specs/multiplayer.spec.ts)场景补测长按中断网、移交、连播及临时暂停。检查速度恢复、进度连续，聊天无多余跳转。

## 实施复测

2027-01-01，基于 `a7e144c`。按[操作说明](../../USAGE.md#播放与字幕)实现，运行 `pnpm verify`，静态检查通过，客户端 1207 项、服务端 484 项单测通过。长按到片尾的回归测试先复现了结束后额外发送一次调速的问题。恢复原速的异步事件到达时，若片尾已上报同样速度就不重复提交，避免连播使用过期序号。

Playwright 1.66.0，Chrome for Testing 160.0.8195.19，390 × 844 触屏模拟。按[测试说明](../../TESTING.md)复测本地片双端和模拟哔哩哔哩连播。房主原速 1.25×，右侧按住时两端为 1.5×，左侧为 1×，松手回到 1.25×，没有跳转消息。成员按住不改变房间倍速。按到片尾不松手，下一集仍以 1.25× 播放。断线和移交通过服务端单测核对。

### 调整加速幅度和提示时长后复测

2027-01-01，基于 `1974c7e`，沿用上面的浏览器和触屏模拟。原速 1× 时右按为 1.5×，左按为 0.75×。用 `requestAnimationFrame` 逐帧读取提示的透明度。右按后约 407 毫秒提示出现，1422 毫秒首次观察到淡出，1588 毫秒透明度降至 0.012，随后消失。开启「减少动态效果」后左按，提示直接消失。两次都在提示消失后继续按住，松手才恢复 1×。

双端原速 1.25× 时，右按为 1.75×，左按为 1×。按[触屏长按场景](../../TESTING.md)复测，提示消失后两端仍同步，松手、断线和连播切集都恢复原速。
