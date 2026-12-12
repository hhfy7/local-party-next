# YouTube 和抖音能否像哔哩哔哩一样同屏？

> 本文保留接入前的调研结论与实测数据。后续已合并 YouTube 支持，抖音暂缓。实施范围与尚待验收的场景见[提案 0003](../../../docs/proposals/0003-youtube-sync.md)。

2026-12-12 · Local Party Next · 基线 [`origin/work @ 14c9208`](https://github.com/hhfy7/local-party-next/tree/14c9208011df0ca6bdf8b921411f71f78a12f0cc) · [多视频源目录](../README.md) · [复测脚本](probe.mjs) · [浏览器记录](logs/2026-12-12.jsonl)

**优先验证 YouTube 官方播放器同步。抖音可以内嵌观看，暂不列为同步片源。** 如果必须保留当前自有播放器、外部字幕、细粒度调速和故障换址，目前没有足够证据将两者作为直连片源接入。本次未改产品功能。

| 判断项                                   | 哔哩哔哩公开点播                       | YouTube 公开点播                                     | 中国大陆抖音公开视频                                   |
| ---------------------------------------- | -------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------ |
| 现在能在 `work` 选片吗                   | 能，支持 BV 详情页与分 P               | 不能                                                 | 不能                                                   |
| 房主粘贴后能先看候选吗                   | 已有标题、分 P、时长                   | 可用 Data API 查询，需项目凭据                       | 免申请接口实测返回标题、尺寸和嵌入代码，缺时长         |
| 只加解析器，继续用自有 `<video>`         | 符合条件的单段 MP4 可以                | 未找到获支持的通用直链方案                           | 未找到获支持的通用直链方案                             |
| 外层页面能控制播放、暂停、跳转并读进度吗 | 能，原生媒体事件                       | 官方 IFrame API 提供这四项能力，需单独适配           | 样本在框内可操作，未找到公开的外部控制和进度接口       |
| 成员追赶、重连、房主移交                 | 已实现                                 | 可复用房间快照，播放时序和就绪判定待测               | 缺少可验证的当前时间与播放状态                         |
| 证据到哪一步                             | 本轮真实双端房间验证通过，另有回归测试 | 官方文档与多个开源同步实现。本环境未能加载播放器脚本 | 两个公开视频均可播放，其中一个做了双端对照，未接入房间 |

**第一步是验证每位成员能否访问 YouTube。** 用目标设备和网络分别检查官方播放器和媒体请求。服务器能查到片名也无法替成员完成播放。若只想在聊天中展示抖音，可另做“各自播放”的卡片，保留房间当前影片和进度。

## 1. 哔哩哔哩基准与可复用的房间能力

本次从远端 `work` 建立 `research/youtube-douyin-sources`。拉取时 `work` 与 `feature/bilibili-video-source` 指向同一提交。早期的[哔哩哔哩调研](../bilibili/README.md)使用占位文件，当前已经有真实入口和[生产构建复测](../../../docs/TESTING.md)。后者记录了 1080p 和 720p 两个样本的双端解码、跳到未缓冲位置、收到新 206 并恢复播放。早期[同一地址一端 206、另一端 403](../bilibili/logs/retained.jsonl)也说明，解析成功无法保证全房就绪。

**本轮基准实测**使用[生产房间脚本](../../../e2e/smoke/bilibili.mjs)从实际选片入口播放 `BV1B7411m7LV` 第 1 P。两端均解码为 1920 × 1080。暂停时都只缓冲到 19.77 秒。房主点击进度条 82% 处，双方都收到新的 `206 bytes 100761600-125096321/125096322`，定位后恢复播放。[两路采样](logs/bilibili-2026-12-12.log)分别为 485.145 和 485.130 秒，帧数与音频解码计数均增长。采样并非严格同时，不能用差值推算长期同步精度。

本轮直接调用 [`parseVideoLink`](../../../packages/shared/src/videoLinks.ts)。哔哩哔哩详情页保留 `p=1`、去掉测试分享参数。YouTube 的 `watch`、`youtu.be`、`shorts` 和抖音的 `/video/`、`v.douyin.com`、开放平台播放页六种输入均返回 `unsupported_source`。[服务端注册表](../../../packages/server/src/sources/registry.ts)也只配置了哔哩哔哩。

| 环节                                                                                                                                                                     | 已有契约                                                                                                            | 对新来源的影响                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [选片](../../../packages/client/src/features/player/SourcePicker.tsx)与[确认](../../../packages/server/src/socket/handlers/sourceHandler.ts)                             | 房主识别，候选五分钟有效。确认时校验房主、候选和 revision。成功才清掉旧片、字幕和传输                               | 同一输入框、权限和确认过程可复用。拿不到时长的卡片不能填假值                                          |
| [解析器](../../../packages/server/src/sources/types.ts)与[哔哩哔哩实现](../../../packages/server/src/sources/bilibili.ts)                                                | `view` 识别，`playurl` 取址。每集 `resolve()` 返回字符串，筛选单段、非预览、受信 HTTPS CDN 的 MP4                   | iframe 地址指向 HTML，填入 `stream.url` 无法播放。格式标记也不能代替音视频解码验证                    |
| [媒体身份](../../../packages/shared/src/types.ts)与[播放快照](../../../packages/server/src/state/media.ts)                                                               | revision、平台、视频、分集标识会话。服务端校验房主命令并递增 sequence，重入按单调时钟推算时间                       | 可跨平台沿用。重选同一视频也要丢弃旧回调，真实换片从零暂停                                            |
| [播放控制](../../../packages/client/src/features/player/playback/PlaybackController.ts)与[漂移修正](../../../packages/client/src/features/player/playback/syncPolicy.ts) | 依赖 `HTMLVideoElement`。播放中每 2 秒心跳，常规跟随误差小于 0.2 秒维持原速，0.2–1.5 秒按 ±4% 微调，大于 1.5 秒跳转 | 目标时间计算可复用。第三方播放器需要自己的事件、时钟与纠偏逻辑                                        |
| [就绪与换址](../../../packages/client/src/features/player/playback/StreamRecovery.ts)和[房主移交](../../../packages/server/src/state/roomMembership.ts)                  | 原生首帧就绪且时长有效才计入，错误撤销。只给失败端换址。移交优先选已就绪成员，新版本暂停                            | 不能把 iframe 加载完成计为已就绪，否则可能把房主交给无法播放的人。平台自己取流时不发 `refresh_stream` |

### 星靛同屏的公开页面能说明什么

复核了[首页](https://niknight.cn/)、[入口](https://niknight.cn/static/js/index.js?v=20241257)、[同步逻辑](https://niknight.cn/static/js/sync.js?v=2024110)、[播放器](https://niknight.cn/static/js/player.js?v=20241203)和[域名配置](https://niknight.cn/static/js/config.js?v=20260705)。五份文件均与[前期哈希清单](../bilibili/scripts/scripts.sha256)一致。普通模式向后端提交链接，读取 `real_url`，普通直链交给 `video.src`。这五份文件没有检出 YouTube、youtu.be、抖音或 Douyin 的专用逻辑。没有向对方提交房间或解析请求，后端支持范围未知，不能据此断言其能否解析这两个平台。

## 2. YouTube 可以试做房主控制的同步点播

### 选片和实际播放分别走两条接口

1. 在共享规则中精确匹配 `www.youtube.com/watch?v=…`、`m.youtube.com/watch?v=…`、`youtube.com/watch?v=…` 和 `youtu.be/<id>`。短域名直接取路径，无须访问分享链接。可将 `/shorts/<id>` 作为后续同 ID 测试项。保留大小写，检查 11 位字母、数字、下划线或连字符，剔除 `si`、`t`、片段和列表上下文。仅收单条公开点播，排除纯播放列表、直播、预告和首映中视频。
2. 服务端按 ID 调 [`videos.list`](https://developers.google.com/youtube/data/reference/rest/v3/videos/list)，一次请求 `part=id,snippet,contentDetails,status`。检查返回 ID、标题、`privacyStatus`、`liveBroadcastContent`、ISO 8601 时长、`embeddable`、地区限制和 `madeForKids`。空结果或条件不符时保留原片。[视频资源说明](https://developers.google.com/youtube/data/reference/rest/v3/videos)明确指出，允许嵌入的作品仍可能受其他权利或平台政策限制。年龄限制也可能[要求回到 YouTube 观看](https://support.google.com/youtube/answer/171780?hl=en)。
3. [IFrame Player API](https://developers.google.com/youtube/iframe_api_reference) 本身无需用户 OAuth。查询公开元数据可用[受限制的项目 API Key](https://developers.google.com/youtube/data/guides/authentication)，放在服务器端。[配额表](https://developers.google.com/youtube/data/determine_quota_cost)列出 `videos.list` 每次 1 单位。由房主识别一次，七人加入无须重复查七次，也不需要搜索接口。
4. [开发者政策 III.E.4.j](https://developers.google.com/youtube/terms/developer-policies#III-E-4-j)要求逐条核对[儿童向标记](https://developers.google.com/youtube/data/guides/made_for_kids_status)，对相应播放器关闭跟踪并满足适用的数据处理要求。建议首版暂不接收标记为儿童向或无法确认状态的内容。只取标题的 oEmbed 无法完成这些检查。
5. 确认后，房间只分发平台、ID、展示信息及播放快照。每端独立加载 `YT.Player`，用 `cueVideoById` 准备单片，保留官方控件。成员首次明确点击“播放并跟随”，随时可脱离。房主媒体字节、登录信息和临时地址均不经业务服务器或 P2P 转发。

### 需要处理的同步差异

| 场景                 | 官方能力与限制                                                                                                              | 原型应如何处理                                                                                                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 开始与就绪           | `onReady` 仅说明可调用 API，`CUED` 可仅有缩略图。元数据加载前 `getDuration()` 可为 0                                        | 分开表示“播放器已加载”“待点击”和“已确认播放”。用目标视频、有效时长、实际播放状态及推进的时钟确认，避免等待全员就绪才允许房主首次播放                                     |
| 播放、暂停、手动拖动 | 有 `playVideo`、`pauseVideo`、`onStateChange` 和 `getCurrentTime`，公开事件表没有原生 `seeking/seeked` 或精确的操作来源标记 | 监听状态并采样实际时钟，暂停中也检查位置变化。给远端命令记下目标和有效期，过滤回声。成员明确的个人操作进入本地观看，无法判定时允许手动恢复跟随                           |
| 追赶与暂停时跳转     | `seekTo(t,true)` 可请求未缓冲区域，可能落在前一关键帧。从暂停态调用会保持暂停，从 CUED 调用可能开始播放                     | 初始暂停且未获播放许可时暂存目标。快照只保留最新一份。等待跳转稳定后再纠偏，禁止每次心跳都硬跳                                                                           |
| 倍速                 | `setPlaybackRate` 是请求，档位由 `getAvailablePlaybackRates` 决定。重新载片会回到 1×                                        | 先验收 1×，再取支持档位交集并用 `onPlaybackRateChange` 确认。不要发送 0.96×、1.04× 微调。偏差持续超限才做一次跳转并设冷却                                                |
| 单端卡顿、广告和权限 | 各端可能经历不同的广告、登录提示或缓冲。公开事件表没有可依赖的广告起止信号                                                  | 不能把所有缓冲都解释为广告。时钟不可信时停止自动纠偏，避免把异常时间广播为正片时间。房主冻结最后可信进度，成员单端自行等待，恢复后按最新快照追赶。保留平台广告           |
| 错误与移交           | `onAutoplayBlocked`、错误 2/5/100/101/150/153 的含义不同                                                                    | 自动播放被拒提供点击入口。分别处理参数、HTML5 播放、不可用、禁止嵌入与来源标识问题。不要调用直连换址流程。原房主重连核对当前版本，成员接任房主等待新版本定位完成后再上报 |

上述行为依据 [IFrame 方法、事件与错误定义](https://developers.google.com/youtube/iframe_api_reference)。广告期间能否可靠维持同一正片时间、暂停时手动拖动能否及时识别、移动端能否顺畅追赶，都是上线前必须用真播放器回答的问题。

### 页面布局和访问条件

- [播放器参数](https://developers.google.com/youtube/player_parameters)建议指定实际 `origin`，复用已有 iframe 时开启 `enablejsapi=1`，移动端启用 `playsinline=1`。保留浏览器的来源标识，避免全局 `no-referrer` 引发错误 153。第三方脚本加载前先清理邀请参数，不传房间凭据。
- 按[最低功能要求](https://developers.google.com/youtube/terms/required-minimum-functionality)预留至少 200 × 200 像素的可视区域，控件还要有足够空间。现有[手机舞台](../../../packages/client/src/features/player/VideoStage.tsx)高 35dvh，在 568px 高的视口只有约 199px。需要调整短屏布局。播放和追赶提示放在框外，保留官方链接、品牌、控件和字幕，首版关闭房间外挂字幕与覆盖式手势层。
- 成员主动选择跟随。脚本启动播放时播放器要可见且露出超过一半，每屏至多一个自动播放的 YouTube 播放器。页面不可见时不设计后台播放。上线前按[开发者政策](https://developers.google.com/youtube/terms/developer-policies)复核隐私披露、用户同意、广告和内容使用范围。
- 本轮在同一云环境中，浏览器请求 `www.youtube.com/iframe_api` 得到 `ERR_TUNNEL_CONNECTION_FAILED`，命令行对脚本及 oEmbed 的 CONNECT 请求被代理以 403 拒绝。另向 `youtube.googleapis.com` 发出的无密钥 `videos.list` 请求收到服务端 403 `PERMISSION_DENIED`。两种 403 发生在不同环节。没有取得播放器事件或有效元数据，不能从这里判断样片禁嵌、目标地区可达性或双端误差。

## 3. 抖音能播放，外层房间拿不到同步所需的状态

### 已经确认的公开接口

[按 VideoID 获取 iframe](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/video-management/douyin/iframe-player/get-iframe-by-video)无需申请权限。可从 `www.douyin.com/video/<十进制ID>` 取 ID，**全程保存为字符串**，样本均超过 JavaScript 安全整数上限。首轮只考虑完整详情链接，暂不在服务器跟随 `v.douyin.com` 短链跳转，也不将图集、直播或任意分享文案当作点播。以下为本轮对该接口的三次实测。

| 请求中的 `video_id`   | HTTP / `err_no` | 响应数据                                                 |
| --------------------- | --------------- | -------------------------------------------------------- |
| `7122698345268743431` | 200 / 0         | 标题、720 × 1280、官方 iframe                            |
| `6961737553342991651` | 200 / 0         | 标题、1080 × 1920、官方 iframe                           |
| `1`（负对照）         | 200 / 28003004  | 空数据，接口提示“非公开视频”。不能仅凭 HTTP 200 接受候选 |

成功时只有 `iframe_code`、`video_title`、`video_width`、`video_height` 四个字段。另一个[按 ItemID 获取 iframe](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/video-management/douyin/iframe-player/get-iframe-by-item)需要编码后的 ItemID 和 `client_key`。[投稿任务的基础信息查询](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/video-management/posting-task/video-basic-info)要求权限和用户授权，限该用户上传的作品。这两项都没有补上任意公开点播的房间控制能力。

### 双端对照中，播放器与外层页面各自能看到什么

Linux、Node 24.22.3、Playwright 1.65.1、Chromium 156.0.8078.79。同一云环境的本地 HTTP 测试页加载官方 HTTPS iframe，不登录、不注入 Cookie、不改写媒体请求。长样本开两个独立浏览器上下文，A 点击，B 不操作。没有运行房间同步代码。测试器可进入框内读诊断值，产品父页面只有浏览器允许的跨域能力。[逐步记录](logs/2026-12-12.jsonl)中的 `diagnostic` 和 `parent` 对应这两个视角。

| 长样本，总长约 140.12 秒           | A 端框内实测                                         | B 端框内实测 | A 端父页面                        |
| ---------------------------------- | ---------------------------------------------------- | ------------ | --------------------------------- |
| 初始加载                           | 0 秒，暂停                                           | 0 秒，暂停   | 收到一次 load 和 `[tea-sdk]ready` |
| 点击播放                           | 2.135 秒，69 帧，音频解码计数 40,201 字节            | 0 秒，暂停   | 无新增消息                        |
| 点击暂停                           | 2.441 秒，缓冲至 69.656 秒                           | 0 秒，暂停   | 无新增消息                        |
| 点击进度条 82% 处，约 3.5 秒后采样 | 已到 117.221 秒，播放中，新增 105.350–135.183 秒缓冲 | 0 秒，暂停   | 无新增消息                        |

- 跳转触发新的 `206 bytes 5439488-7234591/7234592`。117.221 秒是稍后采样值，不能据此计算定位误差。短样本总长 19.735 秒，点击后采到 2.121 秒、68 帧和 40,254 字节音频解码计数，再点击后在 2.428 秒暂停。这些值仅证明框内媒体实际推进，未检查扬声器输出。
- 两端父页面读取 iframe 文档均抛出 `SecurityError`，符合[浏览器同源策略](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy)。监听限定为该 iframe 窗口和 `https://open.douyin.com` 来源。观察期内只见一次启动字符串，未见播放、暂停、定位或时间消息。B 没有自行跟随本属预期。判断依据是**外层没有可依赖的观测和控制契约**，不能把测试器的权限装进普通网页。
- 已查[移动及网站 OpenAPI 清单](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/list)、两个嵌入接口、[网站 JS SDK 说明](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/sdk/web-app/js-overview)和下列 GitHub 代码。JS SDK 适用抖音 App 内 WebView。[TikTok Embed Player](https://developers.tiktok.com/doc/embed-player)确实列出 `seekTo`、`onCurrentTime` 等消息，适用的是 TikTok。未发现中国大陆抖音面向外站公开的等价协议。不能排除未公开合作能力或日后变化。
- 抖音返回的片段含 `referrerpolicy="unsafe-url"`，按[浏览器规则](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy)可能发送路径与查询串。[本项目邀请链接](../../../packages/client/src/features/room/RoomInviteButton.tsx)可携带 `?token=`。若提供独立卡片，先剥离敏感参数，仅按白名单来源与纯数字 ID 构造 iframe，禁止直接插入返回的 HTML。本轮两个样本均在 `strict-origin-when-cross-origin` 下播放成功。此项是接入风险，当前产品未嵌入抖音。

### 如果先提供“各自播放”

把卡片放在聊天或预览区，标明“各自播放，不跟随房主”，点击后再加载，失败可回原站。不发 `select_video`、`online_ready` 或 `playback_command`，不改变当前影片、字幕、移交资格或传输。若用户目标只有同步观看，建议直接暂缓这项功能。

## 4. GitHub 交叉核验

检索覆盖同屏产品、嵌入组件、下载器源码和故障单。重点检索了 `YouTube seekTo onStateChange`、`get_iframe_by_video`、`open.douyin.com/player/video` 配合 `postMessage`、`seekTo`、`currentTime`，以及 `SABR`、`Douyin fresh cookies`。下列源码固定到查阅的提交。开源实现用于识别技术路径与风险，无法替代平台授权或本项目验收。

| 可核查的证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 观察及对本项目的意义                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [WatchParty 播放器](https://github.com/howardchung/watchparty/blob/f43c32b6eb839bfe9fceca1b15578edec3660089/src/components/App/YouTube.ts#L36-L74) · [就绪与状态回传](https://github.com/howardchung/watchparty/blob/f43c32b6eb839bfe9fceca1b15578edec3660089/src/components/App/App.tsx#L950-L997)                                                                                                                                                                                                      | 把 YouTube 封装成独立播放器。就绪后重新向房主取状态，处理回调回声。其 [iPhone 全屏报告](https://github.com/howardchung/watchparty/issues/725)提示需要真机验证                                                          |
| [CyTube 播放模块](https://github.com/calzoneman/sync/blob/a6561272463367a05f83b6cc6031813ec7288f77/player/youtube.coffee#L37-L70) · [同步处理](https://github.com/calzoneman/sync/blob/a6561272463367a05f83b6cc6031813ec7288f77/player/update.coffee#L62-L106)                                                                                                                                                                                                                                           | 单独处理首次播放、跳零和暂停紧邻发生的竞态。按偏差决定是否定位                                                                                                                                                         |
| [PopSpace](https://github.com/with-labs/popspace/blob/a9eab7b6ac475dbca060e5293a86acb5985fab2c/noodle/src/features/room/widgets/youtube/useSyncYoutube.ts#L172-L184) · [TogetherJS](https://github.com/jsfiddle/togetherjs/blob/2cc8be754db0109f5cbd17596adf34ecdadbdd56/src/sync/youtube.js#L202-L234)                                                                                                                                                                                                  | 用已过时间推算新加入者目标，抑制远程跳转产生的二次广播。可对照现有快照，不能据此承诺同步精度                                                                                                                           |
| [yt-dlp 的 YouTube 格式检查](https://github.com/yt-dlp/yt-dlp/blob/c404ebb1d95c121005dccef65b551abe3b785cca/yt_dlp/extractor/youtube/_video.py#L3624-L3640) · [缺少令牌时的 403 风险](https://github.com/yt-dlp/yt-dlp/blob/c404ebb1d95c121005dccef65b551abe3b785cca/yt_dlp/extractor/youtube/_video.py#L3279-L3284) · [#17666](https://github.com/yt-dlp/yt-dlp/issues/17666)                                                                                                                           | 部分客户端和会话只有 SABR 流或缺少可直接使用的 URL。偶有单文件格式也不能保证多个浏览器共享、跳转、续期                                                                                                                 |
| [FixIt](https://github.com/hugo-fixit/FixIt/blob/1ddc451b1d990dadb345e71e0980a143aa1fd6df/layouts/_shortcodes/douyin.html#L1-L21) · [SKIT 开放接口模型](https://github.com/fudiwei/DotNetCore.SKIT.FlurlHttpClient.ByteDance/blob/c34017f02990a6ca64a53f2f2edd7e01b5336bc4/src/SKIT.FlurlHttpClient.ByteDance.DouyinOpen/Models/ApiDouyinVideo/Iframe/DouyinVideoGetIframeByVideoV1Response.cs#L12-L38)                                                                                                  | 与实测的 VideoID 接口和四个字段一致。长样本来自 [VLOOK 示例](https://github.com/MadMaxChow/VLOOK/blob/272b8ab4b1e5c9b7a9f1ef030c3c4b8d45d8666a/released/samples/sample-sp-video.md#L39)                                |
| [pwa-player 的抖音适配](https://github.com/trcrsired/pwa-player/blob/3dd2d3e9fc38a2ea1ae1efd27d68876ac9d4a94e/source/platforms/douyin.js#L181-L188) · [Vue 嵌入组件](https://github.com/itwanger/toBeBetterJavaer/blob/7144887bcdc94fee190a42675779241f6404bc0c/docs/src/.vuepress/components/DouyinPlayer.vue#L21-L33)                                                                                                                                                                                  | 前者的 play/pause 为空、时间恒为 0。后者明确区分 iframe 导航成功与视频可播。不能只看依赖库是否列出“支持抖音”                                                                                                           |
| [Evil0ctal 解析器](https://github.com/Evil0ctal/Douyin_TikTok_Download_API/blob/f8333fe68d088d99df334adf1153df94c632d892/src/dtk/platforms/douyin/parser.py#L341-L362) · [lux](https://github.com/iawia002/lux/blob/dd00f6d258d80b6684a0b9402d7124e5c18ef42f/extractors/douyin/douyin.go#L105-L137) · [yt-dlp DouyinIE](https://github.com/yt-dlp/yt-dlp/blob/c404ebb1d95c121005dccef65b551abe3b785cca/yt_dlp/extractor/tiktok.py#L1495-L1508) · [#17981](https://github.com/yt-dlp/yt-dlp/issues/17981) | 第三方能解析部分作品的媒体字段，详情请求也有 403 和 Cookie 相关失败。短样本来自 [DouyinIE 测试](https://github.com/yt-dlp/yt-dlp/blob/c404ebb1d95c121005dccef65b551abe3b785cca/yt_dlp/extractor/tiktok.py#L1371-L1377) |
| [RSSHub 路由说明](https://github.com/DIYgod/RSSHub/blob/ebd7fce56ce87aedf876409bff7e0a53af8550d4/lib/routes/douyin/namespace.ts#L4-L11) · [OneFeed 对照记录](https://github.com/publieople/onefeed/blob/2248686f6686be547149ccecc37a8cfcd0b86c75/specs/005-detail/embedding-routes.md#L88-L104)                                                                                                                                                                                                          | 第三方报告抖音部分 CDN 地址受 Referer 影响。样本域名与本轮官方 iframe 内的媒体域名不同，不能推断所有抖音 CDN 都按同一规则拒绝                                                                                          |

### 在服务器部署下载器能否解决直连问题

当前服务在视频播放链路中负责识别、取址、信令和快照，不接收视频字节。即使工具在某次请求里找到 URL，浏览器仍须从各自网络独立获得带音轨、可定位的资源。服务端中转会改变带宽和信任边界，也没有解决授权问题。[YouTube 开发者政策](https://developers.google.com/youtube/terms/developer-policies)对抓取、下载存储、干预广告、分离音画和规避地域限制有明确约束。[抖音移动及网站应用服务协议](https://developer.open-douyin.com/docs/resource/zh-CN/dop/operation-standard/service-protocol/mobile-web-app-protocal)第 3.7、7.2 节涉及非正常获取、标识和个人信息。接口无需申请权限也不代表可以任意再分发。首版仅评估平台允许的嵌入路径，不依赖用户 Cookie、逆向取流、改写请求头或第三方解析站。

## 5. 对 `work` 的最小改造建议

先在目标 HTTPS 域名用两个独立浏览器运行 YouTube 原型。确认网络、自动播放、时钟与跳转可用后，再把它接进真实房间。抖音预览无需为此扩展房间协议。

1. 在**选片与媒体模型**中保留 `kind: 'online'`、平台和单集身份。让[解析结果](../../../packages/server/src/sources/types.ts)和[共享媒体类型](../../../packages/shared/src/types.ts)显式区分直连与 YouTube 嵌入。仅直连分支持有 `stream` 和换址函数。YouTube 用已有 `videoId` 和固定单集 ID，禁止从客户端提交 iframe HTML。识别和确认失败保留旧片，确认后个别成员播放失败仅影响该成员。
2. **服务端**的[选片处理器](../../../packages/server/src/socket/handlers/sourceHandler.ts)按类型提交媒体，只有直连初始化 `room.stream` 并接受换址。[同步处理器](../../../packages/server/src/socket/handlers/syncHandler.ts)继续核验房主和版本，并按平台约束倍速、字幕。保留[播放快照](../../../packages/server/src/state/media.ts)和现有移交规则。成员尚未实播时不计入可接任名单。
3. **客户端**的 [RoomPage](../../../packages/client/src/pages/RoomPage.tsx)、[播放身份](../../../packages/client/src/features/player/videoIdentity.ts)和[快照合并](../../../packages/client/src/stores/useAppStore.ts)目前依赖 `stream`，这三处都要区分来源。原生播放器继续服务本地和哔哩哔哩。新增独立 YouTube 播放组件，共用目标时间、权限和快照，隔离异步回调。切源时销毁旧实例。在线片一律不进入文件分享。
4. **验收**时沿用[现有在线回归](../../../e2e/specs/online-video.spec.ts)，补上平台之间切换、同片重选、旧命令、成员越权、故障端独立恢复。先用可控的播放器替身覆盖事件乱序，再用真实平台验证以下场景。

| 决策点                   | 通过的依据                                                                                                                                                                                                        | 未通过怎么办                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| YouTube 能否进入房间原型 | 两个目标公网、桌面与手机均能明确授权播放，校验公开可嵌入、禁嵌、删除、地区和年龄限制反馈                                                                                                                          | 保留原片，显示具体失败环节，暂停该网络上的同步承诺 |
| 同步能否发布             | 测 1× 连播、暂停跳转、快速连点、迟到、手动脱离和追赶、单端广告、房主重连与移交。记录首播等待、纠偏次数和同一时基的双端偏差分布。建议稳态绝对偏差 P95 ≤ 0.5 秒，单列缓冲、广告及恢复耗时。此为拟定目标，尚无实测值 | 若反复硬跳或影响用户个人控制，继续限于原型         |
| 抖音是否重新评估         | 获得外站可用的官方控制和状态接口，或获授权的可直连点播资源。用两台不同公网设备复测播放、暂停、未缓冲跳转、重连与故障恢复                                                                                          | 保留独立观看，不显示同步就绪人数                   |

## 6. 复测方法与边界

在仓库根目录、已安装项目依赖与 Playwright Chromium 的环境执行。命令会请求真实平台并产生媒体流量，不加入常规 CI。使用系统浏览器时可设置 `PLAYWRIGHT_CHROMIUM` 为其可执行文件路径。将每轮结果保存在仓库外，避免覆盖本次证据。

```bash
LAB=research/multi-video-sources/youtube-douyin
node --use-env-proxy "$LAB/probe.mjs" > /tmp/online-embed.jsonl
pnpm build
node --use-env-proxy e2e/smoke/bilibili.mjs
```

- [探针](probe.mjs)只检查 YouTube 脚本与播放器初始化，不自动播放 YouTube。对抖音先查元数据，再用独立页面执行点击。界面结构、网络、视频状态和编解码器均会影响复测。检查 `incomplete`、`network`、`events`、`parent` 和 `diagnostic`，不能用退出码或 HTTP 200 代替播放证据。取消旧请求可能产生 `ERR_ABORTED`，需结合后续 206、缓冲段、时间和解码计数判断。
- [基准脚本](../../../e2e/smoke/bilibili.mjs)从生产构建的双端房间操作真实视频。[本轮脱敏记录](logs/bilibili-2026-12-12.log)仅保留 HTTP 区间和媒体采样。两类测试使用同一环境。抖音测试没有房间、没有给 B 下发指令，也没有将框内地址复制到自有播放器。本轮没有测试跨公网、七人真机或长时间连续播放。
- 仓库基线的 `pnpm verify` 通过，含 205 个单元测试、44 个常规浏览器测试、构建、生产冒烟和 15 个 P2P 测试。常规在线选片测试使用受控的哔哩哔哩响应和本地测试视频。其结果不代表 YouTube 或抖音已经接入。
