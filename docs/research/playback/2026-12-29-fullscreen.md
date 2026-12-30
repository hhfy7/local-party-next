# 点了全屏，手机为什么还竖着？

2026-12-29 · 现场是两条哔哩哔哩足球视频。房间里的播放器有自己的全屏按钮。第一张截图有浏览器的退出全屏提示，画面上下留黑，第二张里视频在房间内正常横向显示。

## 先区分三个问题

| 可能的问题 | 如何区分 |
| --- | --- |
| 系统全屏请求失败 | 浏览器拒绝请求，播放器没有成为全屏元素。 |
| 视频宽高判断错误 | 横片被标为竖片，竖持时进入网页内放大模式。 |
| 缺少屏幕方向锁 | 容器已经全屏，视频宽大于高，屏幕仍竖着，页面没有请求横屏。 |

[两版实测](../../testing/online.md#横片全屏与屏幕方向)符合第三种。两条原片解码为 1280 × 720。手机模拟中容器已达 390 × 844，按比例显示的画面只有约 390 × 219。B 站接入首版和这次修复前的版本均如此，现有证据不足以认定某次竖片调整导致回归。

## 从现象到验收条件

按对实现的影响排序。表中链接指向相应的浏览器接口或 React 文档。

| 术语 | 对应的现象与含义 | 可直接提出的验收要求 |
| --- | --- | --- |
| 1. [屏幕方向锁](https://developer.mozilla.org/en-US/docs/Web/API/ScreenOrientation/lock) | 全屏后仍竖持，因为放大容器和指定屏幕方向是两项独立操作。 | 对确认的横片请求 `landscape`，允许向左或向右横持。 |
| 2. [全屏元素](https://developer.mozilla.org/en-US/docs/Web/API/Document/fullscreenElement) | 浏览器用 `fullscreenElement` 表示当前占满屏幕的元素。 | 只有本播放器容器占满屏幕时才能申请方向锁。 |
| 3. [视频固有尺寸](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/videoWidth) | 横片在竖屏里仍是横片，方向取决于媒体本身的宽高。 | 宽高均有效且宽大于高才申请，排除正方形和未知尺寸。 |
| 4. [全屏状态变更事件](https://developer.mozilla.org/en-US/docs/Web/API/Document/fullscreenchange_event) | 浏览器在进入和退出全屏后都发出 `fullscreenchange`，包括用户自行返回。 | 点击时不提前锁定，系统返回和按钮退出均能清理。 |
| 5. [解除方向锁](https://developer.mozilla.org/en-US/docs/Web/API/ScreenOrientation/unlock) | `unlock()` 把屏幕方向交回系统的默认策略。 | 退出时释放或取消本次请求，不强制切回竖屏。 |
| 6. [媒体尺寸变更事件](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/resize_event) | `video` 的 `resize` 表示解码宽高变化，连播可能复用同一元素。 | 元数据迟到时补判，横片换竖片时解除，同方向尺寸变化不重复锁定。 |
| 7. [主指针精度](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/pointer) | 电脑也可能有触摸屏，`pointer: fine` 表示主要使用鼠标等精确指针。 | 不因支持触控就改变鼠标为主的电脑的方向。 |
| 8. [渐进增强](https://developer.mozilla.org/en-US/docs/Glossary/Progressive_Enhancement) | 浏览器能全屏，但可能不提供或不准使用方向锁。 | 锁定失败时保留全屏、播放状态和退出按钮。 |
| 9. [Effect 清理函数](https://react.dev/reference/react/useEffect) | React 在依赖变化和组件卸载时清理上一轮对外部系统的操作。 | 让方向锁随本次全屏生效，快速退出再进入时，旧请求不能解除新锁。 |

## 两个相似的场景

- **游戏里的[指针锁](https://developer.mozilla.org/en-US/docs/Web/API/Pointer_Lock_API)**。玩家可以按 Esc 离开，游戏需要监听状态变化并核对当前元素。这里也要观察全屏状态和全屏元素。指针锁负责鼠标输入，无法指定屏幕方向。
- **阅读器的[屏幕常亮锁](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API)**。请求可能被系统拒绝，阅读功能要继续可用。可以沿用渐进增强和离开时清理的做法。常亮锁有独立的释放句柄，方向锁作用于文档，不能等旧请求完成后再无条件解除。[方向规范](https://www.w3.org/TR/screen-orientation/)说明了解锁对未完成请求的影响。

## 改写后的需求

手机或平板用户主动把本地或 B 站横片切到系统全屏后，在浏览器支持时按视频固有尺寸申请横屏。切到非横片、离开全屏或卸载播放器时释放本次请求。竖持看竖片继续在网页内展开，当时 YouTube 横片仍由官方播放器处理全屏。方向改变只影响本机，保留播放位置、暂停状态和房间同步。

自动测试可以观察方向请求和布局。传感器、系统旋转设置、分屏和浏览器接管需要在真机上验证。

## 2026-12-30 追查 YouTube 横片

用户提供的[视频](https://youtu.be/z9_DjCApEMQ)在截图中保留了房间顶栏、提示和聊天。截图能确认拍摄时是内嵌播放，无法判断之前是否点过官方全屏。云环境用 Node 24.24.0 调用项目的 `identifyYouTube`，得到时长 726 秒、比例 1.6。用相同宽高上限请求 YouTube Data API，返回 `embedWidth=1280`、`embedHeight=800`。这是嵌入比例，不能据此推断原始编码分辨率。

`bbb8134` 只给传入原生视频引用的播放器加方向锁。到 `63cba15`，YouTube 横片仍设置 `fs=1`，只有竖片有房间全屏按钮。用该短链和同尺寸的平台样本在 Chromium 模拟触屏手机，播放后未找到房间全屏按钮。即使 iframe 自行全屏，父页面的房间容器也不会成为全屏元素。

沿用[容器全屏策略](../../architecture/playback.md#画面方向和全屏)，触屏横片由用户点房间的全屏图标后才申请横屏，播放或跟随本身不触发。云环境代理拒绝连接官方 `iframe_api`（HTTP 403），本次只实测了真实元数据，播放使用[受控样本](../../testing/online.md#横片全屏与屏幕方向)。原手机和真实官方播放器仍需复测。
