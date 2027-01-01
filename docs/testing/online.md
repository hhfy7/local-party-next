# 在线片源和竖屏验收

[测试入口](../TESTING.md) · [哔哩哔哩](#哔哩哔哩点播) · [弱网与恢复](#离线网络专项) · [触屏拖动](#触屏拖动进度条) · [横片全屏](#横片全屏与屏幕方向) · [竖屏影片](#竖屏影片) · [YouTube](#youtube-点播)

**日常回归用本地样本。** 单测可控制媒体事件与时间。离线端到端测试让 Chromium 实际播放工程样片，能验证页面操作、解码和同步。要确认站点授权、平台脚本或真实网络可用，另做[哔哩哔哩实测](#哔哩哔哩真实平台验收)或 [YouTube 实测](#youtube-真实平台验收)。

`pnpm test online-video` 运行在线片源的离线浏览器回归。按场景单跑时可指定文件名，例如 `pnpm test online-video.series`。各组在每条用例开始前设置[离线拦截](../../e2e/fixtures/online.ts)，新开页面用同一文件的 `peerPage`，避免向真实平台发请求。

[首页建房](../../e2e/specs/online-video.home.spec.ts) · [选片和待播](../../e2e/specs/online-video.picker.spec.ts) · [聊天推荐](../../e2e/specs/online-video.chat.spec.ts) · [原生播放和换址](../../e2e/specs/online-video.bilibili.spec.ts) · [晚播与追赶](../../e2e/specs/online-video.continuity.spec.ts) · [选集和连播](../../e2e/specs/online-video.series.spec.ts) · [嵌入播放和全屏](../../e2e/specs/online-video.embed.spec.ts) · [管理诊断](../../e2e/specs/online-video.admin.spec.ts)

<details>
<summary>移动或拆分用例后，核对标题和重复次数</summary>

文件名也参与标题筛选。移动用例时，分别用 `pnpm test online-video --list`、`pnpm test online-video --grep-invert YouTube --list` 和 `pnpm test online-video --grep '哔哩哔哩网络|出错端刷新|双端首播失败|单片首帧连续' --list` 核对改动前后的完整标题和重复次数。

</details>

## 哔哩哔哩点播

### 离线网络专项

**先测恢复顺序。** 只查媒体缺数据和心跳迟到叠加时的逻辑，运行下面这一条，无需真实限速或等待。

```sh
pnpm --filter @local-party/client exec vitest run PlaybackController.test.ts -t '缺数据且心跳迟到'
```

[控制器单测](../../packages/client/src/features/player/playback/__tests__/PlaybackController.test.ts)在 1×、2× 下都模拟媒体缓冲耗尽且心跳迟到 1.8 秒。两种顺序都要检查中间状态。

| 先恢复哪一项 | 另一项仍异常时 | 两项都恢复且确认落后时 |
| --- | --- | --- |
| 媒体 | 播放继续，心跳仍然迟到，保持原倍速并核对进度 | 以原倍速的 1.04 倍追赶 |
| 心跳 | 仍缺媒体，保持当前位置和原倍速 | 重新出画并取得新进度后，以原倍速的 1.04 倍追赶 |

两种顺序下都不能误暂停、自动跳转、要求换址或向房间发播放命令。要测真实缓存耗尽、解码和数据下载，请看下面的[限速实验](#媒体限速与公网实验)。

<details>
<summary>扩展单测 · 重复断线、写入中止、统计乱序与前后端恢复</summary>

[弱网分项复测](../research/playback/2026-12-31-bilibili/weak-network.md)列出单端缺数据、心跳延迟叠加限速的两种恢复顺序、重复断线、写入中止和直连统计乱序的输入和判据。快速重跑可用下列命令。两组都使用模拟网络，不依赖外站。

```bash
pnpm --filter @local-party/client exec vitest run continuity.test.ts PlaybackClock.test.ts PlaybackController.test.ts TransferSession.test.ts transferSamples.test.ts useAppStore.test.ts Details.test.tsx ChatPanel.test.tsx SeriesBanner.test.tsx foregroundConnection.test.ts resume.test.ts resumeDisk.worker.test.ts RoomPage.test.tsx
pnpm --filter @local-party/server exec vitest run syncHandler.test.ts sourceHandler.test.ts p2pHandler.test.ts adminLogin.test.ts
```

</details>

**何时加浏览器。** 需要验证换址、双端出画和界面提示时，按下列范围选一项。

- `pnpm verify edge bilibili` 跑播放器和时钟、[连续观看策略](../../packages/client/src/features/player/playback/__tests__/continuity.test.ts)、成员面板、片源、历史、同步处理和房间媒体单测，再跑较快的换址浏览器用例。用可控时钟模拟五分钟内的双向追平，覆盖 5 秒预缓冲目标、6 秒超时、短停累计领先上限、过时观测、状态清理和显式跳转。无需实际等五分钟。
- `pnpm verify edge bilibili --slow` 追加首个请求挂起和[晚播十秒的双端浏览器回归](../../e2e/specs/online-video.continuity.spec.ts)。后者实际等待播放和提示出现，核对逐帧媒体时间、起播偏差超过 250 ms 时的首次定位、持续观看期间零自动定位、房主提示、各自暂停的位置以及明确跳转。保留在在线分组和完整验收，不加到 `@quick` 或 `@release`。
- `pnpm verify bilibili` 单独跑片源、历史、原生播放控制器单测及不涉及 YouTube 的在线点播浏览器回归。用例放在常规测试目录，[完整 CI](../TESTING.md#github-actions) 已包含这些单测与浏览器场景，无需重复调用专项命令。
- `pnpm test online-video --grep '哔哩哔哩网络|出错端刷新|双端首播失败|单片首帧连续' --repeat-each=3` 在独立房间重复三轮首个请求挂起、成员晚播、单端手动重试、双端一次或连续两次 403。服务端拦截平台接口，浏览器拦截封面、媒体请求，未匹配的外部 HTTP 请求会被阻止。日常验证不调用真实平台。

#### 失败和重试的预期结果

- [片源测试](../../packages/server/src/__tests__/unit/sourceHandler.test.ts)对识别、取址和换址注入 429、503、无效 JSON 和超时，核对失败保留原片、允许重试，七人同时换址只产生一次模拟上游调用。[控制器测试](../../packages/client/src/features/player/playback/__tests__/PlaybackController.test.ts)以可控时钟验证跳转后停滞、慢速下载、离线恢复、重复错误、暂停和片尾。重复 100 次相同错误不会重复上报本次故障。
- [浏览器回归](../../e2e/specs/online-video.bilibili.spec.ts)挂起房主首个 CDN 请求，检查换址一次、健康成员保留原地址、两端真实解码且进度差小于 0.5 秒。管理页验证自动与手动恢复分类、平均用时及历史不含媒体标识或播放位置。

单片首帧专项给桌面房主和触屏成员连续返回两次 `403 text/html`，第 3 个地址提供正常视频。检查两端使用同一组三个地址、都能解码、未自动开播，房主播放后成员跟随。故障仅发生在成员端且第 3 条也失败时，检查手动重试可以跟上新进度，房主保留原地址。真实平台的响应类型、剩余有效期和浏览器报错要用[独立实验](../research/multi-video-sources/bilibili/2026-12-29-orb.md)观察，页面拿不到跨域媒体的具体 HTTP 状态。

### 媒体限速与公网实验

- [本机限速实验](../research/playback/2026-12-31-bilibili/weak-network.md#只让成员的媒体供给变慢)用本地 MP4 和真实 HTTP 响应测缓存耗尽、慢端恢复与房主播放。需要 FFmpeg，单独运行。
- [公网限速和心跳延迟复测](../research/playback/2026-12-31-bilibili/implementation.md)须单独运行。下载量、第三方地址的有效性和实际网络会影响测量，日常回归不访问 B 站。

### 覆盖范围

#### 选片与连播

[服务端单测](../../packages/server/src/__tests__/unit/sourceHandler.test.ts) 覆盖输入、权限、过期候选、换片、并发刷新去重、请求与成员统计、首帧恢复到实际跟随的耗时。[播放器单测](../../packages/client/src/features/player/playback/__tests__/PlaybackController.test.ts) 验证换址期间的原生事件隔离、恢复、移交和旧请求失效。[快照测试](../../packages/client/src/stores/__tests__/useAppStore.test.ts) 覆盖重连、字幕更新和同一影片新版本的地址选择。[选片回归](../../e2e/specs/online-video.picker.spec.ts)从正常选片入口操作。

Playwright 的测试服务预加载[平台响应样本](../../e2e/fixtures/bilibili.mjs)，浏览器以工程 MP4 模拟 CDN 的 206 和 403，不依赖平台在线。[双端用例](../../e2e/specs/online-video.admin.spec.ts)还会从管理页核对单端换址恢复与首次共同开播的时间线，并检查管理响应不含片名、候选封面、视频 ID 和播放地址。取消自动识别后的预览只留下识别结果，不显示放映进度。

`pnpm test online-video --grep 看板区分` 单独复测来源筛选、成员加载失败与手动重试、换片失败保留原进度、窄屏展示和关房后可按昵称查询且不含媒体标识的历史。

B 站连播用 `pnpm test online-video --grep 连播` 从粘贴入口验证普通单片、合集与分 P、片尾续播、末集停止、平板网页全屏、手机暂停、播放权限拒绝与首帧连续 403。首两条地址返回 403 时双端应合并取址，第三条正常时自动播放，第三条仍失败时显示手动重试。服务端[片源测试](../../packages/server/src/__tests__/unit/sourceHandler.test.ts)覆盖目录校验、失败处理和过期请求。外网与真机需按[验收案例](../research/multi-video-sources/bilibili/2026-12-13-bilibili-autoplay.md#从用户入口验收)另测。

#### 手机成员恢复播放

运行 `pnpm test --grep '手机成员刷新并重选同一文件|哔哩哔哩成员刷新后|手机成员待授权时'`。在[触屏模拟](../../e2e/specs/mobile-safe-area.spec.ts)中分别刷新静音跟随、静音且临时暂停的成员页面。重选同片后检查首次播放调用即为静音，临时暂停时等本人点击才播放。原页授权提示出现和消失时检查草稿、焦点、阅读位置与视频尺寸。[哔哩哔哩](../../e2e/specs/online-video.bilibili.spec.ts)使用离线样片。另用 iOS Safari、Android Chrome 验证锁屏、系统回收、实际声音与软键盘，手动刷新只模拟页面重建。

手机回归模拟首帧时长为 0、缺失 `loadeddata` 和有声播放受限，检查补报、只读进度条、静音跟随及开启声音。成员临时暂停后房主快进只更新画面。房间暂停期间成员点播放，应回到跟随状态并等待房主开播。[本地文件回归](../../e2e/specs/multiplayer.spec.ts)检查房主拖动前后暂停画面、普通成员的操作权限、三端成员列表和聊天记录。控制器单测还覆盖连续跳转、换址和重连错过跳转、元数据延迟与静音播放也被拒绝。

### 触屏拖动进度条

`pnpm --filter @local-party/client exec vitest run timeline.test.tsx FollowPolicy.test.ts PlaybackController.test.ts YouTubePlayback.test.ts` 可离线复测。[时间轴](../../packages/client/src/features/player/__tests__/timeline.test.tsx)按原片时长和五次跳转顺序检查进度写入，覆盖拖动中的 `input`、松手后迟到的 `change`、切到后台和换址清空旧手势。手指按住时，鼠标按下和松开都不能接管拖动。[原生播放器](../../packages/client/src/features/player/playback/__tests__/PlaybackController.test.ts)在上一帧尚未解码时接受第二次微调，只从新目标开始计时等待。[跟随策略](../../packages/client/src/features/player/playback/__tests__/FollowPolicy.test.ts)检查重连时同一跳转只更新一次暂停画面。[YouTube](../../packages/client/src/features/player/youtube/__tests__/YouTubePlayback.test.ts)检查回调与定时采样读到同一位置时只报告一次。

`pnpm test screening-player --grep 手机房主拖动进度条` 运行[触屏回归](../../e2e/specs/screening-player.spec.ts)。用哔哩哔哩离线样片让成员临时暂停，房主播放中前后拖动五次。拖动中成员画面不动，每次松手后更新到目标并保持暂停，两端各见五条记录。本地文件暂停时分别用 Esc 和失焦取消拖动，手指继续移动不能引起跳转。再拖到 22.2 秒、点到 22.8 秒，两次都应生效，聊天应保留两条显示为 00:22 的记录。

`pnpm --filter @local-party/server exec vitest run syncHandler.test.ts media.test.ts` 检查[服务端广播与聊天](../../packages/server/src/__tests__/unit/syncHandler.test.ts)。两倍速下模拟 100 毫秒上行延迟，房主跳到 22.8 秒和 22.9 秒。播放进度已过 23 秒，聊天仍应分别记录两次 00:22。换片后忽略旧版本的跳转，新片越界时按片尾记时。[播放快照](../../packages/server/src/__tests__/unit/media.test.ts)还检查房主在片尾附近解码失败时，房间进度最多走到片尾，保留上次跳转目标。

<details>
<summary>历史实测 · 修复拖动一次发两条指令</summary>

2026-12-21 在 Chromium 160 模拟 390 × 844 手机，用本地生产构建播放哔哩哔哩 `BV1yJUfz5E3r`，依次拖到 16、41、18、36、21 秒。修复前收到十条跳转命令，修复后五条，聊天记录与命令数一致。暂停后点按一次也只新增一条。部分尝试在出帧前遇到 `ERR_BLOCKED_BY_ORB`，重试后成功播放。

另用离线样片从分 P、合集连播、聊天推荐、待播和本地文件分别跳转五次，各从十条降至五条。YouTube 使用独立的嵌入播放器，测试替身的五次进度变更前后均记录五条。代理拒绝访问官方播放器脚本（HTTP 403），真实 YouTube 播放和手机实机仍待复测。

</details>

### 暂停后从邀请链接进房

`pnpm test online-video --grep '暂停后手机入房'` 模拟两台手机忽略预加载，其中一台还忽略首次主动加载。房主停在第 10 秒后两人加入，再跳到第 20 秒。核对自动加载、提示时间、点击后只加载本机、三端暂停画面一致和恢复播放。[播放器界面单测](../../packages/client/src/features/player/__tests__/VideoStage.test.tsx)检查慢网络下延后提示与换片清理，控制器单测检查重复的 `suspend` 事件、仅有元数据时重载和最新定位。

小米自带浏览器仍需真机验收。用同一手机分别在系统浏览器和 Chrome 打开邀请链接，先让房主保持暂停，再测试播放中加入。暂停时应自动出帧或能点击加载，期间房主拖动时取最新位置。确认手机没有提前出声、没有进入「临时暂停」，出帧后计入可播放人数，房主开播后自动跟随。

### 哔哩哔哩真实平台验收

仅在需要验证真实平台时，执行 `pnpm build` 后手动运行 `node e2e/smoke/bilibili.mjs`。若 Node 环境需使用已有 HTTP 代理，可加 `--use-env-proxy`。脚本启动临时生产房间，用两个 Chromium 上下文从「粘贴选片」开始，检查首播、音视频解码、同步暂停、跳至约 82% 的未缓冲位置和恢复播放。可指定另一条公开长视频链接，例如 `node e2e/smoke/bilibili.mjs https://www.bilibili.com/video/BV1PnnK61E6r/`。只打印状态码、字节区间和解码统计。会产生真实流量，不纳入 CI。

### 实测记录

<details>
<summary>暂停画面、跳转与真实平台解码记录</summary>

2026-12-12 使用 `BV1WJyFzvEzD` 在旧版复现进度差。移动触屏模拟页面自行拖到 02:04，房主连续快进后拖到 00:34，成员仍停在 02:04。新版在本地生产构建用三个独立 Chromium 会话复测。房主和一位成员使用桌面页面，另一位使用移动触屏模拟。三端均解码 720p，显示 3/3 可播放。模拟手机点暂停，所有人看到该成员「临时暂停」。房主先拖到 02:04，再拖回 00:34，手机分别停在 124.01 和 33.99 秒，另外两端继续播放。手机点播放后，房主、模拟手机、另一位成员的同次采样分别为 37.66、37.63、37.50 秒。房主暂停时三端均暂停。

旧版复现时两端均已就绪。时长为零导致上报被拒是在受控测试中复现，未取得用户手机的媒体事件记录。真机需对照系统浏览器与 Chrome，检查房间可播放人数、画面控件及实际进度。

2026-12-13 用生产构建从「粘贴选片」输入调研两条 BV 详情页。两个 Chromium 会话都能解码 1280 × 720 视频与音频，同步暂停后拖到约 82%，均收到新的 206 分段响应并恢复播放。`BV1wLyTzHEHN` 首次未在 60 秒内双端就绪，复测通过，恢复后取样约 972 秒。`BV1Uqga6eEDk` 恢复后取样约 693 秒。首次失败未捕获明确的外部响应原因。上述播放结果与[真实短域跳转和详情验证](../proposals/0004-video-sharing.md#平台实测与边界)分开记录。

2026-12-12 在同一云环境使用生产构建复测，两个 Chromium 会话均通过房间界面选片或跟随。默认样本 `BV1B7411m7LV` 第 1 P 解码为 1080p，跳至约 484 秒。`BV1PnnK61E6r` 返回单段 `mp4720`，首次未在 20 秒内双端就绪，复测两端均解码为 720p，跳至约 4514 秒。两条样本跳转时均收到新的 206 响应并恢复音视频播放。换用自动识别入口后再次验证 `BV1PnnK61E6r`，预览时房主浏览器成功解码封面，成员尚未加载影片。确认后两端均解码 720p 并通过同步暂停、跳转和恢复播放。这些结果无法推断跨公网、真机或整片播放的稳定性。平台限制和故障样本见[前期调研](../research/multi-video-sources/bilibili/README.md)。

</details>

## 横片全屏与屏幕方向

运行 `pnpm test --grep '横片全屏|竖持平板播放本地横片'`。[B 站离线样片](../../e2e/specs/online-video.bilibili.spec.ts)保留浏览器的解码、全屏和方向接口。用 Chromium 的 `screenOrientationLockEmulation` 模拟设备，等浏览器报告接受横屏请求后再转动视口。检查播放时没有提前锁定，进入全屏只锁定一次，系统退出全屏时解锁，旋转和退出后原视频的进度各自继续前进。[本地横片](../../e2e/specs/mobile-safe-area.spec.ts)模拟拒绝锁定，检查全屏、退出按钮和暂停位置。`pnpm --filter @local-party/client exec vitest run VideoStage.test.tsx` 覆盖方向接口缺失、尺寸变化、同片换址、切集、快速退出重入及卸载。

[YouTube 横片回归](../../e2e/specs/online-video.embed.spec.ts)用[反馈短链的嵌入比例](../research/playback/2026-12-29-fullscreen.md#2026-12-30-追查-youtube-横片)和测试 MP4。手机房主在 390 × 844 下点播放保持内嵌，点全屏后只请求一次横屏，转为 844 × 390 后检查退出图标在 iframe 右侧。退出时解锁，原 iframe 继续播放。另用手机成员和电脑房主验证系统拒绝全屏时的网页展开与跟随。真机用原链接重试，核对官方控件、方向、进度和系统返回。

真机验收时用 Android 手机、iPhone 和平板分别试两条原片和一段竖片。记录系统自动旋转设置、浏览器版本及全屏接管方式。横片用按钮和系统返回分别退出，检查旋转策略恢复。竖持看竖片应保留网页内全屏。方向锁受限时检查仍可手动横持、播放和退出。

<details>
<summary>历史实测 · 横屏请求与方向锁</summary>

2026-12-29 用修复后的本地生产构建复测下方两条原片。Chromium 156 的触屏模拟默认返回 `NotSupportedError`，两片均保留系统全屏并可手动旋转。开启方向锁模拟后，两片均收到一次横屏确认，视口从 390 × 844 变为 844 × 390，退出时收到一次解锁，恢复 390 × 844，视频仍在播放。克洛普一片加载时曾遇到 `ERR_BLOCKED_BY_ORB`，用展开后的详情链接重试成功。

</details>

### 修复前的版本对照

<details>
<summary>横片样本、旧版操作和模拟限制</summary>

2026-12-29 在 Linux 和 Chromium 156.0.8078.79 上对照两次本地生产构建。B 站接入首版 `1065a78` 用展开后的详情链接，`5129db3` 用原短链 [克洛普](https://b23.tv/35qnSov)（`BV17LyWzxEJf`）和[阿森纳](https://b23.tv/8MgiIMp)（`BV1rAp46vE76`）。两片详情均为 3840 × 2160，旋转标记为 0，房间实际解码均为 1280 × 720。

在 390 × 844 触屏视口建房，确认播放进度开始前进后点右下角全屏。记录 `requestFullscreen` 的调用对象、`document.fullscreenElement`、`screen.orientation.lock` 调用次数和视口尺寸。两版两片均由 `.cinema-player` 进入系统全屏，方向锁请求均为零。竖持时按原比例计算的画面约为 390 × 219。保持全屏，把视口改为 844 × 390 后约为 693 × 390，视频仍在播放。

在 `5129db3` 模拟竖持平板（768 × 1024）时，两片也保留竖屏。横向桌面（1366 × 768）上两片都能铺满高度。克洛普一片的媒体请求曾遇到 `ERR_BLOCKED_BY_ORB`，桌面端用详情链接重试，换址成功后才测全屏。手机模拟中打开[本地横片](../../e2e/test-assets/small-video.mp4)也走同一全屏路径。

模拟能核对网页请求与布局，无法验证设备传感器、系统方向锁和浏览器接管。定位真机上的变化需要在同一手机、浏览器和旋转设置下对照此前可用的版本。

</details>

## 竖屏影片

运行 `pnpm test --grep '竖片播放时'`，在[手机触摸回归](../../e2e/specs/mobile-safe-area.spec.ts)中发送 12 条消息，确认底部上拉放大、翻看历史、标题栏下拉还原、按钮切换、短屏输入、全屏退出和旋转后保留视频、进度与草稿。连续改变视口时，浏览器可能先触发滚动，再通知消息列表尺寸发生变化。测试分别检查读到末尾时继续显示最新消息、翻看历史时不跳到底部。[本地文件测试](../../packages/client/src/features/player/__tests__/localMedia.test.ts)覆盖只有音轨可用和画面尺寸迟到。

运行 `pnpm test online-video --grep '竖屏推荐|竖屏全屏'`。[浏览器回归](../../e2e/specs/online-video.embed.spec.ts)在原生播放器和 YouTube 替身中解码带 440 Hz 测试音的 [270 × 480 色条](../../e2e/test-assets/portrait.mp4)。检查聊天推荐与普通短链、全屏图标与 iframe 不相交、手机和平板竖持时不调用系统全屏、桌面系统全屏、请求被拒绝时网页展开。成员在全屏内开启跟随，Web Audio 采样检查退出前后均有非静音信号，保留原 iframe 与音量。再换回横片检查布局和聊天草稿。

[服务端回归](../../packages/server/src/__tests__/unit/sourceHandler.test.ts)检查宽高来自同一次查询、正方形和无效数据。[原生播放器回归](../../packages/client/src/features/player/__tests__/VideoStage.test.tsx)覆盖仅支持视频接管的浏览器、解码尺寸变化、竖持时绕开系统旋转、模拟返回手势退出和横持后系统全屏。

真机待验收。在 Android 浏览器、iPhone、iPad 与电脑上分别从原链接和聊天推荐进入。竖持点右下角全屏，检查方向、字幕、安全区和跟随按钮。手动旋转、退回房间、切换横片，检查没有重播、静音或误发暂停。支持 `CloseWatcher` 的设备还要在操作官方控件后试一次系统返回手势。浏览器工具栏可能保留。

<details>
<summary>历史实测 · 竖片聊天高度、解码和全屏尺寸</summary>

2026-12-15 模拟 390 × 844 手机，原生竖片在空输入框显示首次引导时，旧布局的消息列表高 69 像素，调整后高 131 像素，上拉后高 389 像素。另在 390 × 651 手机模拟 YouTube 竖片，嵌入区已达到最小可用高度。放大聊天会暂时收起画面，消息列表从 177 增至 470 像素，还原后仍是原播放器。用同一段竖片对照，测试环境 Chromium 加载 H.265 版时就绪状态为 4，画面却为 0 × 0。新页面提示无法读取画面，转为 H.264 后正确显示竖片。浏览器对 H.265 的支持因设备而异。这项检查与网络直连分开。

下列链接和尺寸记录来自调整聊天高度前的版本。2026-12-15 在云环境用生产构建从「粘贴选片」复测了两条链接。

- 哔哩哔哩短链 `8WHoE93` 展开为 `BV138kozMEow`，详情为 1080 × 1920。此前部分请求遇到 Chromium 的 `ERR_BLOCKED_BY_ORB`。本次正常解码 720 × 1280。模拟 390 × 844 手机时播放器从 370 × 506 放大到 390 × 844，再回到 370 × 506。三个时点均未静音，播放位置依次约为 0.56、1.23、1.89 秒，音频解码字节持续增加。
- YouTube `J0SsvMpSXv4` 的 Data API 返回 720 × 1280，识别为 9∶16。云环境的网络代理拒绝标准播放器脚本。单独测试官方隐私增强嵌入页时能读出标题与时长，媒体域名连接失败。另用测试适配器在房间布局里加载该嵌入页，只检查外框与按钮位置，未验证真实 Shorts 音视频播放。

另用有声色条在生产构建的 YouTube 替身中测试。模拟 390 × 651 的短屏手机时，房间内嵌入区为 282 × 365，放大后为 341 × 607。保持放大，依次模拟手机和平板的横竖屏切换，最后退回房间。八次采样中媒体位置从 0.45 秒持续前进到 3.73 秒，始终使用同一个播放器，音量保持 65%，均测到非零音频信号。采样验证的是浏览器音频数据，未测设备扬声器。

下表对照竖片全屏调整前后的尺寸，尚未应用聊天高度调整。房主视角按 9∶16 和 iframe 可用宽高等比计算，取整到 CSS 像素，排除留白和控件。模拟的 13 种视口中全屏按钮均在官方 iframe 之外。

| 视口 | 全屏调整前的房间 | 全屏调整后的房间 | 放大后 |
| --- | --- | --- | --- |
| 手机 390 × 844 | 258 × 458 | 282 × 501 | 390 × 693 |
| 平板 768 × 1024 | 318 × 566 | 346 × 614 | 576 × 1024 |
| 电脑 1366 × 768 | 324 × 576 | 351 × 624 | 432 × 768 |

</details>

## YouTube 点播

`pnpm test --grep YouTube` 在独立房间服务和 Chromium 上运行[浏览器回归](../../e2e/specs/online-video.embed.spec.ts)。测试服务使用[Data API 样本](../../e2e/fixtures/youtube.mjs)，测试页面用[播放器替身](../../e2e/fixtures/youtube-player.js)在 iframe 内实际播放工程 MP4，保留真实计时、解码和 Socket 通信。覆盖密钥无效、配额耗尽或限流时只提示房主、哔哩哔哩双端继续同步且可换片，以及封面预览、首次跟随、前后跳转、成员临时暂停、跳转纠正与恢复跟随、倍速、移交、晚加入、脚本和播放器错误、重试、切回本地或哔哩哔哩。

[控制器单测](../../packages/client/src/features/player/youtube/__tests__/YouTubePlayback.test.ts)覆盖缓冲、过期会话、授权和重连。暂停时同一次采样读到跳转和变速，只发一条带新倍速的跳转。成员因倍速不支持而停下后，即使漏收调速通知，也能从下一条带可用倍速的心跳或跳转恢复。

[服务端单测](../../packages/server/src/__tests__/unit/sourceHandler.test.ts)检查平台返回值、权限、未配置密钥时零外部请求和分平台限流。[本地生产冒烟](../../e2e/smoke/production.mjs)在无密钥环境验证提示，检查浏览器没有加载 YouTube 资源。

[播放器回归](../../packages/client/src/features/player/youtube/__tests__/YouTubePlayer.test.tsx)模拟第 95 秒才就绪，验证保留原 iframe、恢复播放、手动重试和清理旧事件。

### YouTube 真实平台验收

真实平台验收需[配置服务端密钥](../DEPLOYMENT_GUIDE.md#youtube-点播)，用 `pnpm dev` 或目标 HTTPS 部署打开两个独立浏览器会话。此项会调用平台并消耗配额，未纳入默认浏览器套件。

1. 房主先选本地影片，尝试识别已删除、禁止嵌入或直播链接，确认失败保留原片。再粘贴一条有权共同观看、至少两分钟的公开 YouTube 点播链接，核对封面、标题与时长，确认换片。
2. 成员开启跟随，房主在官方播放器点播放，确认两端实际播放后为 2/2 可播放。遇到自动播放限制时用成员端授权入口。分别在播放和暂停时由房主前跳至约 90 秒、退回约 10 秒，再切换两端均支持的倍速。记录两端实际时间差、缓冲及广告影响。
3. 成员自行暂停，确认房主继续播放。房主跳转，确认成员只更新画面并保持暂停。成员点播放后自动对齐最新进度，刷新后需再次开启跟随。检查换片后旧播放器停止，手机横竖屏、全屏和侧栏切换不遮挡控件。单端网络故障应能重试。记录浏览器与网络环境，不记录密钥、邀请令牌或媒体地址。

<details>
<summary>历史实测 · 平台脚本慢加载、网络限制与密钥配置</summary>

2026-12-13 从聊天发送公开视频后，服务器成功返回 1:46 的片长，封面解码为 320 × 180。浏览器已加载官方 IFrame API 和嵌入页，播放器内部脚本在 60 秒时仍未完成，旧版释放 iframe 会中断请求。另行请求同版本 `base.js`，HTTP 200 但在 65 秒内未收完 802482 字节。用不含房间逻辑的独立嵌入页对照，约 147 秒时同一个脚本报 `ERR_CONNECTION_CLOSED`。仅凭密钥有效、缩略图或 HTTP 状态不能判定可播。

保留原 iframe 后，同一条聊天分享在 Chrome 默认网络设置下有一次嵌入页脚本中途断连，另一次主脚本用时约 74 秒。后一次从创建 iframe 到就绪约 76 秒，点击播放后约 33 秒看到画面，解码宽度 640 像素，进度持续前进，暂停成功。独立测试进程禁用 QUIC 和 HTTP/2 后也有主脚本耗时约 148 秒才开播的情况，未修改设备网络设置。两轮均在房主端实际播放后暂停，再让独立的手机尺寸浏览器加入。等待 200 秒仍未见「开启跟随」，房主端随后也出现加载异常，未验证真实双端持续播放。

2026-12-13 在本机 Chrome 的两个独立上下文中使用真实 Data API。390 × 844 成员从聊天发送同一视频的短链、带时间和列表参数的 watch、Shorts 和 embed 形式，电脑房主收到同一标题和 22:24 时长，待播只加入一次。开启封面后成功解码 320 像素宽的缩略图。放入房间后两端均成功请求官方脚本及嵌入页，但未在 20 秒内就绪，重试仍超时。另用单独页面加载官方嵌入页，超过两分钟没有出现可播放画面。更换为另一条 1 分 46 秒的公开样本，在仅本次测试禁用 QUIC 和 HTTP/2 的独立 Chrome 进程中重试，已解码 640 像素宽的画面并播放超过两秒。未修改网站的网络协议或系统代理。

2026-12-20 云环境复测，代理拒绝连接官方 `iframe_api`（HTTP 403），Chromium 报 `ERR_TUNNEL_CONNECTION_FAILED`。长缓冲后的跳转判定已用[模拟时钟](../../packages/client/src/features/player/youtube/__tests__/YouTubePlayback.test.ts)复测。真实平台需对照进入缓冲和恢复时的播放位置，确认拖动时能读到跳转目标，普通缓冲时临时暂停的成员画面保持不变。

2026-12-12 合并后在生产构建做了三项复测。

- 移除密钥后，粘贴 YouTube 链接不会发出平台请求。房主在六种视口尺寸（包括 320 × 480 和 568 × 320）均可看到完整的「暂不支持」提示。
- 保持哔哩哔哩测试片双端播放，先移除密钥，再使用无效测试密钥调用真实 Google 接口（HTTP 400）。两次只提示房主，双端播放继续，随后同步跳转至第 9 秒。配额耗尽使用受控响应验证。
- 清空密钥后另用真实哔哩哔哩样本 `BV1B7411m7LV`，两端均解码 1080p、暂停、跳至未缓冲的约 484 秒并恢复播放。

使用测试样本另行验证了密码房邀请加入，第三方脚本加载前地址栏已清除邀请令牌。开发云环境缺少有效平台密钥，且访问官方播放器脚本时代理返回 HTTP 403。真实 YouTube 播放、广告、地区和设备兼容性仍待验收。

</details>
