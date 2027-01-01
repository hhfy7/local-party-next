# 手机浏览器覆盖网页播放控件

2026-12-20，基于 `master` 的 `3bfa4a7` 和项目所有者的手机截图。截图中哔哩哔哩片源已播到 00:19，画面内出现「畅播」、下载和独立进度条。网页播放器没有这组按钮。表现符合浏览器额外绘制视频界面，无法仅凭截图判定厂商、内核版本，或判断另一端是否还在跟播。

## 网页能控制什么

- [HTML 标准的 playsinline](https://html.spec.whatwg.org/multipage/media.html#attr-video-playsinline) 表达优先在页面内播放的意愿。[媒体控件规则](https://html.spec.whatwg.org/multipage/media.html#attr-media-controls)允许浏览器在网页没有声明 `controls` 时仍然提供控制界面，并在用户操作这些控件时拦下相应的页面事件。检查 `video.controls`、可见区域或播放时间都不足以识别截图里的覆盖层。
- [WebKit 的内联播放策略](https://webkit.org/blog/6784/new-video-policies-for-ios/)支持 `playsinline`，早期使用 `webkit-playsinline`。嵌入其他应用时，[WKWebView 的 allowsInlineMediaPlayback](https://developer.apple.com/documentation/webkit/wkwebviewconfiguration/allowsinlinemediaplayback)由宿主应用配置。
- [Android WebView 的 WebChromeClient](https://developer.android.com/reference/android/webkit/WebChromeClient#onShowCustomView%28android.view.View,%20android.webkit.WebChromeClient.CustomViewCallback%29)允许宿主处理全屏视图。这只说明全屏边界，不能据此认定截图中的页内覆盖来自 WebView。腾讯 X5 既有的 `x5-playsinline`、`x5-video-player-type="h5-page"` 继续保留。旧版官方说明地址现已跳转到产品首页，未确认当前客户端支持范围。

## 本轮取舍

[原生播放器](../../../packages/client/src/features/player/VideoPlayer.tsx)在指定视频地址前声明内联播放属性。默认保留随操作显隐的网页控件。不按浏览器名称猜测接管，不禁用画中画或投屏，也不改成画布转绘。提高网页叠层顺序无法保证越过应用自己的视频表面。

本地文件和哔哩哔哩可在「外观」打开「播放控件固定在画面下方」。偏好只在当前页面生效。沿用同一个视频元素、控制条和权限判断，给[网页控制条](../../../packages/client/src/features/player/control-placement.css)分配独立空间，避免视频层拦截点击。极矮窗口沿用侧排。[全屏](../../../packages/client/src/features/player/usePlayerFullscreen.ts)仍先请求整个播放器全屏。在固定模式下，浏览器仅支持接管视频或拒绝容器全屏时，保留网页内全屏和返回操作。YouTube 继续使用官方播放器。

如果系统直接切出网页，或者画面在动而网页本身不再收到视频事件，移动按钮只能解决布局问题。此时需关闭浏览器自带的视频接管功能或在其他浏览器打开房间。无需向业务服务器传送视频或签名地址。

## 复测与局限

[播放器单测](../../../packages/client/src/features/player/__tests__/VideoStage.test.tsx)使用模拟媒体事件。旧版缺少固定开关，新增用例失败。改后模拟播放 18 秒、控制条淡出，再打开固定模式，核对视频节点、进度、首帧、播放调用次数、网页全屏和成员权限。执行 `pnpm --filter @local-party/client exec vitest run VideoStage.test.tsx RoomEntry.test.tsx`。

[Chromium 触控用例](../../../e2e/specs/screening-player.spec.ts)在同一个连播会话里切换 390 × 844、360 × 417、667 × 375 和 320 × 568。早期只断言视频高度大于零，360 × 417 下顶部连播提示和底部控制条之间实际仅余 3.73 像素。增加对画面高度的检查，在该类短屏中为提示、画面和控制条各预留空间。复测命令为 `pnpm test screening-player.spec.ts -g '触屏切换画面外'`。

真机仍需在出现「畅播」的原浏览器、Android Chrome 和 iOS Safari 用同一哔哩哔哩链接及本地短片对照。记录机型、浏览器版本、视频增强设置和横竖屏。分别用房主及成员身份开启固定模式，等待三秒后尝试播放、暂停、拖动、全屏和返回。核对房主动作是否传到另一端、成员临时暂停是否只影响自己，以及换片和回到前台是否保留网页控制。浏览器模拟无法验证厂商独立绘制的层或系统播放器与页面时钟是否同步。
