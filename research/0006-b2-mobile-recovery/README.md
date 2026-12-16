# B2 · 回到放映室，先看原页面是否还在

[提案 0006](../../docs/proposals/0006-watching-together.md) · [离线交互原型](prototype.html) · [测量记录](evidence/measurements.csv) · [真机复测单](devices.md)

基准 `origin/master@79c5a50`，2026-12-16。已读 `origin/research/0006-b1-mobile@021b540` 的 [B1 记录](https://github.com/hhfy7/local-party-next/blob/021b540/research/2026-12-16-mobile-b1/README.md)。基准已包含 B1 的短屏按钮与字幕提示修复。本次只采集证据并讨论交互，业务实现、公共提案和已有测试均未修改。

**先验证一个出声风险。** 手机成员原本静音，整页刷新后回房，手动重选同一文件。四次点按实验中，新播放器四次都开始播放且解除静音。两次原先主动暂停的成员也都重新开始跟随。无头浏览器只能确认播放器属性，实体扬声器、耳机和系统音量仍待实测。

## 1　整页刷新和短断是两个不同的现场

以下均为同一版应用在 Chromium 模拟触屏上的操作前后截图。房间号已遮盖。

| 主动暂停且静音 | 整页刷新，重新入房 | 手动重选同一文件 |
| --- | --- | --- |
| ![成员临时暂停、静音、有草稿](evidence/reload-before.jpg) | ![房间仍在，需重新匹配影片，输入框为空](evidence/reload-return.jpg) | ![可播放人数恢复，播放中，静音解除](evidence/reload-reselect.jpg) |

复现步骤如下。

1. 电脑建房，手机作为成员进入。两端各自选择 [portrait.mp4](../../e2e/test-assets/portrait.mp4)，房主挂载 [test.srt](../../e2e/test-assets/test.srt) 后开播。
2. 在手机点「静音」，填入未发草稿。一组继续跟随，一组再点「暂停」，确认电脑成员列表显示「临时暂停」。两组各开两个独立房间。
3. 手机整页刷新。等自动入房，观察是否仍有视频、草稿和字幕。房主保持播放。用仓库 [RoomHelper](../../e2e/fixtures/room-helper.ts) 的文件输入重新选择相同样片，不点播放或开启声音，加载完成后再等约 900 毫秒读属性。
4. 比较 [原始测量表](evidence/measurements.csv) 的 `repro` 组。未选择文件前没有视频元素，不记录这一阶段的音量、暂停或字幕。四轮均需重新匹配，草稿都已清空。重选后四轮均有一条显示中的字幕轨，`paused=false`、`muted=false`、`volume=1`。样片含有效 AAC 音轨，系统是否允许有声播放因平台而异。

| 成员离开前 | 重新选片后手机进度，两轮 | 对照 | 建议 |
| --- | --- | --- | --- |
| 静音跟随 | 4.09 秒、4.12 秒 | 两次都恢复为未静音播放 | 允许继续跟随，先保持静音，声音由本人开启 |
| 静音且主动暂停 | 4.56 秒、4.17 秒 | 两次均解除暂停与静音 | 先静音暂停，给一个继续跟随入口 |

**不会仅因重新入房就自动播放本地文件。** 本例在手动重选文件后出现。刷新是主动重建页面的对照，系统杀进程、内存回收和原生播放器接管尚未验证。现行规则明确了原页短断如何保留临时暂停，对整页恢复能否延续意愿仍应做产品决定。

### 对照组　成员保留原页，只断房间连接

| 断开前 | 房主跳到 12 秒 | 重连后 |
| --- | --- | --- |
| ![主动暂停在 0.34 秒](evidence/paused-before.jpg) | ![断线时状态未确认](evidence/paused-cut.jpg) | ![停在 12 秒，静音和草稿保留](evidence/paused-after.jpg) |

两端同一片源。关闭手机房间 WebSocket 两侧，同时暂时阻断后续 Socket.IO HTTP 轮询和 WebSocket。待电脑可播放人数变化后，让电脑房主跳到 12 秒。解除阻断，等电脑恢复「2/2 可播放」，再等约 750 毫秒读两端属性。每个场景一次。重连用时从解除阻断算到电脑恢复人数，受退避与采样影响，不代表公网性能。

| 条件 | 阻断 / 恢复人数 | 手机结果 | 电脑结果 |
| --- | --- | --- | --- |
| 成员静音跟随 | 526 / 996 毫秒 | [断开](evidence/guest-cut.jpg)后[恢复](evidence/guest-after.jpg)到 13.85 秒，继续播放 | 房主播放到 14.00 秒 |
| 成员静音且主动暂停 | 548 / 1456 毫秒 | 0.34 秒变为 12.00 秒，保持暂停 | 房主播至 14.54 秒 |
| 房主短断 | 470 / 1357 毫秒 | 保留房主身份，恢复到 2.99 秒 | 断开时暂停，恢复后播至 2.81 秒 |
| 房主超过 5 秒保护期 | 6318 / 2549 毫秒 | [离线](evidence/handoff-held.jpg)时本地片播至 6.60 秒，[回房](evidence/handoff-after.jpg)变成员并停在 0.49 秒 | 接任为房主，保持暂停在 0.49 秒 |

四组都保留了同一手机视频元素、静音、一条已显示的字幕轨、输入焦点和草稿。恢复后没有要求重新授权。房主移交后应以新房主为准，旧进度失效符合[房间约定](../../docs/COMMUNICATION_PROTOCOL.md)。仅拦 WebSocket 的预试中，连接可提前恢复，未用于本表。这里没有模拟无线网卡、DNS 切换或移动运营商路由。

## 2　后台期间发生了什么

在原页临时覆盖 `document.hidden`、`visibilityState` 并发送 `visibilitychange`，结束时恢复可见。仅模拟事件与应用决策，页面没有被系统冻结。每个条件采样一次。

| 实验 | 可复现行为 | 如何理解 |
| --- | --- | --- |
| 手机成员保持跟随，电脑房主跳至 7 秒 | 可见后约 720 毫秒，手机 8.08 秒、电脑 8.07 秒，静音仍在 | 正常跟随路径可以恢复 |
| 接着在隐藏时调用成员视频的 `pause()`，不点暂停按钮。房主跳到 16 秒 | 可见后约 3.3 秒，手机仍[临时暂停](evidence/system-later.jpg)在 16 秒，电脑 19.69 秒。点一次播放后[恢复跟随](evidence/resume.jpg)，手机 20.61 秒，电脑 20.80 秒 | 未由房间发起的暂停会落到临时暂停路径。能否将系统中断视作同一输入，须用真机确认 |
| 同样在手机房主隐藏时调用 `pause()` | 手机和电脑都停在 3.47 秒，回前台 1.2 秒后仍暂停 | 不应贸然将系统暂停自动改成全房播放 |
| 成员短断时房主暂停并跳到 16 秒，成员先变为可见再恢复网络 | [连接未恢复](evidence/unverified.jpg)时本机还播到 2.11 秒；[重入后](evidence/validated.jpg)两端均停在 16 秒 | 可见不等于已经确认房间状态。重入前不要承诺同步成功 |

在上述实验中，字幕轨与未发文字一直存在。点「播放」后输入框失焦，草稿未丢。原生键盘和系统声音未测。房间断开时顶部重试条与播放器角标同时出现，顶部条会压住房间标题。后续可在手机端合并提示，先复测 A2 的成员摘要，避免重复播报。

## 3　代码核对和平台边界

- [房间布局](../../packages/client/src/features/room/useRoomLayout.ts)处理可见视口变化和切换聊天，[全屏逻辑](../../packages/client/src/features/player/usePlayerFullscreen.ts)区分网页与系统全屏。[草稿](../../packages/client/src/features/chat/ChatPanel.tsx)在组件状态中。刷新会销毁组件，输入内容不应未经同意写进持久存储。
- 本地片和哔哩哔哩共用[原生控制器](../../packages/client/src/features/player/playback/PlaybackController.ts)。返回可见且已入房时，房主发心跳，只有跟随中的成员主动追赶。[成员逻辑](../../packages/client/src/features/player/playback/FollowerPlayback.ts)区分远程指令和其他暂停事件，暂停状态依赖当前控制器。重建页面时旧视频元素、静音属性和内存中的暂停策略不会天然迁移。已有[开启声音和播放授权入口](../../packages/client/src/features/player/VideoActions.tsx)可复用。
- 哔哩哔哩还有[临时地址恢复](../../packages/client/src/features/player/playback/StreamRecovery.ts)，页面隐藏时不累计前台停滞；[片尾推进](../../packages/client/src/features/player/SeriesBanner.tsx)在隐藏时暂缓。既有离线回归覆盖播放限制、晚入房与连播保留暂停。没有用真实平台测试过期、换网和后台连播。
- YouTube 的[官方播放器入口](../../packages/client/src/features/player/youtube/YouTubePlayer.tsx)和[跟随逻辑](../../packages/client/src/features/player/youtube/YouTubePlayback.ts)有独立授权和可见性条件。返回时只有跟随中的成员应用房间快照，不能强行恢复主动暂停。原生播放器的静音属性结果不能外推给官方 iframe。
- 本地文件分享另测房间信令恢复，原通道存活才可能继续。完整刷新后不能把席位恢复当成分片续传，跨网条件留给 P1b。

## 4　建议的实施顺序

[打开交互原型](prototype.html)，选「整页重载」，按「模拟中断」「回到房间」「打开同一文件」。可以修改示例草稿，观察原页与重载的区别。原型使用仓库内的 [afterglow](../../packages/client/src/assets/stills/afterglow.webp)，不联网、不读文件、不保存数据。六个场景都是候选交互，进度为示意值。

1. **优先核实静音和暂停跨页恢复。** A2 合入后先补两组失败回归，核对 [VideoPlayer](../../packages/client/src/features/player/VideoPlayer.tsx)、[临时暂停策略](../../packages/client/src/features/player/playback/syncPolicy.ts) 和 [本地匹配](../../packages/client/src/features/player/localMedia.ts)。评审是否允许在同一标签、同一场次与同一影片内仅保留静音和主动暂停标记。离房、身份变化、手动换片时清除。不要保存影片内容、文件路径、聊天草稿或个人时间点。没有可靠意愿时，单独评审保守的静音确认路径。
2. **再处理来源不明的暂停。** 先记录真机是否真的发出暂停事件。复用现有播放与授权入口，避免仅根据页面隐藏就推断用户意愿。成员点按只恢复本机，房主需能明确控制是否带动全房。后台手动换片、自动下一集、角色移交三种情况分开验收。
3. **最后合并手机重连提示。** 核对[顶部提示](../../packages/client/src/components/ui/GlobalConnectionAlert.tsx)和播放操作区。断线期间只说正在重新连接，重入确认后再决定显示重新选片、恢复跟随或等待房主。验证历史消息位置、草稿和焦点，恢复后撤下提示。没有证据需要调整协议、重试策略或 P2P。

## 5　验证范围

Linux 无头 Chromium 160.0.8195.19，两个独立上下文。触屏模拟 390 × 844、像素比 1，电脑 1366 × 768。本机回环，数据库在内存中。自定义走查的八个场景和四轮追加复测均执行完成。走查记录观察值，不表示行为全部符合预期。测量表中 `realcut` 表示本机实际关闭房间连接或同一轮的其他对照，`repro` 是四轮点按复测。时间列单位为秒，空白代表没有视频或未采集。

以下命令复跑仓库已有的九项浏览器回归，均通过。在线片源使用测试替身。实际走查在独立测试配置中把 4310/4311 替换为 4510/4511，原配置未修改。

```sh
pnpm exec playwright test --workers=1 -g '手机首帧时长晚到|暂停后手机入房|YouTube 同屏播放|YouTube 慢加载保留原播放器|合集连播从第一集到末集|P2P 传输中.*房间网络中断后原页面|手机成员待授权时|手机房主发布字幕时'
```

[手机布局](../../e2e/specs/mobile-safe-area.spec.ts)两项、[在线片源](../../e2e/specs/online-video.spec.ts)五项、[传输](../../e2e/specs/p2p.spec.ts)两项。原型在 1220、390、320 像素宽的离线浏览器中逐场切换、重置、编辑草稿和点击恢复按钮，18 轮均完成。真机结果记录在[复测单](devices.md)，目前全部待测。
