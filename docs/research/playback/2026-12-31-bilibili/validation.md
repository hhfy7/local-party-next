# 一起看时，谁应该等谁？

2026-12-31 · 第二轮 · [第一轮 B 站原片实测](README.md#实测) · [业务建议和上线验收](../../../proposals/0017-playback-continuity.md)

本文描述修复前的 `693cb868` 和研究原型。当前普通暂停与迟到心跳的行为见[实施复测](implementation.md)。

**建议让持续落后可见，把「等他看完这段」和「全房暂停」分成两个操作。** 普通暂停会把落后成员定位到房主位置。三次三端对照里，普通暂停后的进度差都是零，成员却跳过了约 8 秒画面。衡量体验必须同时看播过了什么、停了多久和最终是否同步。

## 其他项目的实际行为

下列开源链接固定到本次阅读的提交。核对了判断条件、调用方向和退出逻辑。Apple 依据官方技术讲解。这里没有测这些产品线上运行时的卡顿率，也没有证据表明它们使用统一的十秒阈值。

| 项目 | 能从一手资料确认什么 | 适合本项目的部分和限制 |
| --- | --- | --- |
| [WatchParty 成员卡片](https://github.com/howardchung/watchparty/blob/24f23f1a2b3a2fb60fd16e359339106c39c6ef9f/src/components/VideoChat/VideoChat.tsx#L1227-L1238) | [服务端](https://github.com/howardchung/watchparty/blob/24f23f1a2b3a2fb60fd16e359339106c39c6ef9f/server/room.ts#L97-L110)每秒清理离房者并在有视频时广播时间表。成员卡片显示各自时间。自动模式等条件下，[落后超过 0.5 秒会加速，上限 1.1×](https://github.com/howardchung/watchparty/blob/24f23f1a2b3a2fb60fd16e359339106c39c6ef9f/src/components/App/App.tsx#L811-L836)。[两人取较快者，多人取中位数](https://github.com/howardchung/watchparty/blob/24f23f1a2b3a2fb60fd16e359339106c39c6ef9f/src/components/App/App.tsx#L2139-L2144) | 借成员可见性。这里继续以房主为准，用「缓冲中」「约慢 10 秒」代替所有人常驻秒表。仅看到时间差还不能认定谁的网差。 |
| [VideoTogether 成员汇总](https://github.com/VideoTogether/VideoTogether/blob/3c61f12b84523abed497f690754487b5c21ec6d3/source/go-server/service.go#L369-L398) | 同页或符合共享条件、最近 10 秒内有更新的成员，任一报告加载就可能触发等待，片尾排除。[房主](https://github.com/VideoTogether/VideoTogether/blob/3c61f12b84523abed497f690754487b5c21ec6d3/source/extension/vt.js#L3302-L3321)区分代为暂停和原本暂停。[等待开关](https://github.com/VideoTogether/VideoTogether/blob/3c61f12b84523abed497f690754487b5c21ec6d3/source/extension/vt.js#L3574-L3578)控制是否采纳，有[「等待成员加载视频」提示](https://github.com/VideoTogether/VideoTogether/blob/3c61f12b84523abed497f690754487b5c21ec6d3/source/extension/localization/zh-cn.json#L34)。[卡住的成员有例外](https://github.com/VideoTogether/VideoTogether/blob/3c61f12b84523abed497f690754487b5c21ec6d3/source/extension/vt.js#L3478-L3543)，仍可能被定位 | 采用上报过期、片尾排除、区分自动和本人暂停。10 秒是该实现的成员有效性条件，不能当作落后容限。七人房避免任一人就能反复停全房。 |
| [Jellyfin SyncPlay](https://github.com/jellyfin/jellyfin/blob/035e2cdfbd61feb6505a238b8f33558d233ae576/MediaBrowser.Controller/SyncPlay/GroupStates/PlayingGroupState.cs#L117-L128) | [Web 端报告缓冲与就绪](https://github.com/jellyfin/jellyfin-web/blob/e43c4f89ecbe79a7a2af462bc443d28970374f32/src/plugins/syncPlay/core/PlaybackCore.js#L121-L158)。服务端可进入[组等待并暂停](https://github.com/jellyfin/jellyfin/blob/035e2cdfbd61feb6505a238b8f33558d233ae576/MediaBrowser.Controller/SyncPlay/GroupStates/WaitingGroupState.cs#L334-L370)，[就绪后协调恢复](https://github.com/jellyfin/jellyfin/blob/035e2cdfbd61feb6505a238b8f33558d233ae576/MediaBrowser.Controller/SyncPlay/GroupStates/WaitingGroupState.cs#L482-L505)。[默认 30 秒](https://github.com/jellyfin/jellyfin/blob/035e2cdfbd61feb6505a238b8f33558d233ae576/Emby.Server.Implementations/SyncPlay/Group.cs#L30-L33)的[等待期限](https://github.com/jellyfin/jellyfin/blob/035e2cdfbd61feb6505a238b8f33558d233ae576/Emby.Server.Implementations/SyncPlay/Group.cs#L738-L810)不会随重复缓冲报告续期，排除忽略等待的会话，超时按先前播放意图处理 | 采用独立等待状态、明确参与者和绝对截止时间。这里由房主主动选择等待。没有据此推断 Jellyfin 前端提供点名等人的按钮。 |
| [Apple SharePlay 技术讲解](https://developer.apple.com/videos/play/wwdc2021/10225/) | 在讲解 automatic suspensions 时明确包含网络停顿。受影响设备暂离协调，其他设备可以继续，恢复时对齐到当前组状态 | 采用单端短暂隔离。恢复到全组当前时间可能跳过内容。浏览器也没有相同的原生协调能力。 |
| [Syncplay 客户端](https://github.com/Syncplay/syncplay/blob/49e2a1bf36e5be1fc397c5bea14bed350609a9ed/syncplay/client.py#L457-L478) | 主动跳转、领先回退、减速和落后快进走不同条件。快进受配置和控制权限制，同时检查差距、持续时间，操作后重置检测时间 | 采用按方向和持续时间处理。这里暂不建议默认自动跳过未看的内容。 |

可迁移的共同点是把**谁遇到问题、谁可以控制、什么条件下恢复**分别处理。下文的「等到房主停下的位置」是结合本项目提出的原型。前一轮的[术语、邻近领域和测量依据](README.md#下次怎么描述和验收)解释了为什么时钟误差、媒体再缓冲和组内等待需要不同测试。

## 三端对照

同一份 `master@693cb868` 生产构建，一个内存房间，Linux、Node 24.24.0、Playwright 1.66.0、Chromium 160.0.8195.19，三个隔离页面，三次串行新房。用[项目的离线 B 站接口和 MP4](../../../../e2e/fixtures/online.ts)，浏览器实际解码。为单独制造约 8 秒落后，代理等房主播到第 8 秒才把开播发给两人，截住两人的播放态心跳，防止现行纠偏提前抹掉差距。到约第 11 秒房主暂停。

- A 收到正常暂停。[跟随逻辑](../../../../packages/client/src/features/player/playback/FollowerPlayback.ts)在 `apply` 中先对齐再暂停，超过 0.15 秒即可写 `currentTime`。B 由测试代理暂存这一个暂停，到目标前约 30 毫秒再交付，模拟独立「等人」动作。用户主动暂停在正式方案中仍应立即生效。
- [脚本](checkpoint.mjs)和[三次结果](checkpoints.jsonl)中 `before` 依次为点击前房主、A、B 的进度。`target` 为暂停生效位置。`widest` 是相邻出帧回调的**媒体时间**最大正向跨度，和第一轮按墙钟计的画面停顿分开统计。`seeks` 记录定位事件时的进度。

| 轮次 | A 定位次数 | A 最大帧跨度 | B 定位次数 | B 最大帧跨度 | B 停下时距目标 |
| --- | --- | --- | --- | --- | --- |
| 1 | 1 | 8.000 秒 | 0 | 33 ms | 20.5 ms |
| 2 | 1 | 7.967 秒 | 0 | 67 ms | 15.5 ms |
| 3 | 1 | 8.033 秒 | 0 | 33 ms | 18.7 ms |

A 的最终偏差每次都是 0。B 花约 8 秒继续播放，房主需要等待这段时间。**这验证了保留画面的可能性，也量出了代价。** 此处没有让 CDN 变慢，没有实现正式等待协议，没测多人就绪、恢复播放和超时。代理知道目标，不能直接用延迟暂停包实现业务功能。

## 迟到的进度从哪里来

[时钟实验](clock-check.mjs)调用现有两端 [PlaybackClock](../../../../packages/client/src/features/player/playback/PlaybackClock.ts)、[服务端 recordPlayback](../../../../packages/server/src/state/media.ts) 和 [FollowerPlayback](../../../../packages/client/src/features/player/playback/FollowerPlayback.ts)。用可控时钟、立即完成定位的媒体替身，从同一已知播放位置开始。第 2 秒的普通心跳只在一段链路上迟到，第 4 秒送达新鲜样本。各策略覆盖 1×、2×，单向 0、999、1000、1001、1500、1501、1800 ms。每格统计发生过至少一次定位的轨迹数，分母 14。

| 策略 | 房主到服务器 | 服务器到成员 | 无校时、单段迟到 1.8 秒、1× |
| --- | --- | --- | --- |
| 当前版本 | 6/14 | 6/14 | 两个方向分别测试，均回跳再前跳 |
| 成员只检查服务器采样年龄 | 6/14 | 0/14 | 未测 |
| 两段各自检查年龄 | 0/14 | 0/14 | 两个方向仍各跳两次 |
| 两段检查，加上和上次可信进度的推进量对照 | 0/14 | 0/14 | 两个方向均无跳转 |

- **断点。** 当前补偿上限是 1000 ms。2× 下由 1000 变成 1001 ms，目标从正确位置变成落后 2.002 秒，随后又向前跳。1× 下 1001 和 1500 ms 触发调速而非跳转。算上无故调速，当前 28 条中 16 条有动作，其中 12 条跳转。这是专门挑选的边界集合，不能按发生率解读。
- **为何只改成员不够。** 房主上行超过上限后，服务端用旧位置和新的 `sampledAt` 发布。成员看见的下行年龄接近零。校时不可用时，`capturedAt` 还可能缺失。原型额外比对同一连续播放段里相邻房主进度增量除以倍速，和本地单调接收间隔的差，超过 1 秒就暂缓一次普通纠偏。该判断不依赖成员自己是否已经落后。
- **防止假通过。** 每次都断言下一条正常样本能进入处理链。四种策略各测 8 个「迟到普通心跳后立刻收到正常暂停或显式定位」组合，32 个通过。没有校时时另测 6 条。校准场假定完美回声，没有模拟持久排队、时钟偏差、重连或 `afterSequence` 冲突。持续异常时反复过滤可能永远不再同步，必须补[失效恢复与正向对照](../../../proposals/0017-playback-continuity.md#验收矩阵)。
- **红灯。** 普通运行比较候选，`--accept` 只要求当前正式路径达到目标，当前版本会在 16 条有动作的断言处退出非零。这是保留的复现，不能据候选为零宣称线上已修复。它没有跑完整 Socket、状态仓库、媒体解码和交互链路。

## 容限和追赶的代价

[独立参考模型](continuity.test.mjs)步长 25 ms，单位均为毫秒。房主停顿时冻结基准，有余量的成员继续，领先触顶才等。房主稳定推进 2 秒后开启最多 ±4% 的微调，已停住的端等到领先不超过 0.5 秒才放行。模型里播放和状态交付都是理想的，**7 个模型测试通过仅表明规则能满足这些示例**。

1. 从 [t-host 原始记录](runs.jsonl)中按同一段 `waiting` 首包到首个 `playing` 取出 288、617、1727 ms，期间的等待心跳不重计。实测成员停 3 次。只把这三个等待区间输入候选模型，得到 0 次跟停、最多领先 2.445 秒、窗口结束领先 1.315 秒。这不是新版本实测。
2. 1× 下分别让房主停 10、14、20 秒。领先上限取 8 秒，三场都会停。取 12 秒，后两场停。取 16 秒，只有最后一场停。每次长停均只进入一次等待。12 秒是**试验起点**，能覆盖已接受的 10 秒短差，又比 16 秒更早限制剧透。可接受的提前量需要真人看同一段有剧情的片子判断。2× 时相同媒体时间只需一半墙钟时间，连续短停也会累积。
3. 成员在 1× 下落后 10 秒，增加 4% 倍速的理想追平时间是 250 秒，另加稳定观察时间。模型中 60 秒后仍落后约 7.68 秒。没有安全余量时维持原速，差距不会自己消失。若一边坚持不跳过内容、一边不允许其他人等，持续缺数据时无法保证何时追平。
4. 另测持续提示、恢复滞回、过期、本人暂停、七人模型中只等指定成员、超时与控制打断。等待模型只返回退出原因，没有计入真正的网络竞态、权限或定时器取消。这些属于后续服务端与浏览器验收。

## 原片预缓冲对照

同一条 `BV1aBKn6bEHn`，生产构建，1×，只限制成员 CDN 下载上限到 115 kB/s。每次新房，从点击播放起采 58 秒。额外等待从出现「2/2 可播放」算起，起播余量取成员的 `play` 事件。数据和第一轮分开存放在[第二轮原始记录](preload.jsonl)。`until5` 每约 100 ms 查看两个页面当前位置所在连续缓冲段，首次两端都达到 5 秒或等待达到 6 秒就点击。`atDecision` 仅记录点击决策时两端的余量。代理可观察两个页面，正式产品不具备这项全知条件。

| 场次 | 额外等候 | 成员就绪时余量 | 成员起播时余量 | 定位次数 | ≥500 ms 出帧间隙 | 窗末状态 |
| --- | --- | --- | --- | --- | --- | --- |
| pre-6 | 6 秒 | 0.405 秒 | 13.784 秒 | 0 | 0 | 余 1.719 秒 |
| pre-0 | 未能开播 | — | — | — | — | 两端 ORB，60 秒内未就绪 |
| pre-retry | 0 秒 | 0.981 秒 | 1.117 秒 | 7 | 10 | 正在定位，余 0.168 秒 |
| pre-until5 | 2.911 秒 | 0.981 秒 | 11.718 秒 | 0 | 1 次，953 ms | 再次等待，余 0.087 秒 |

- 立即开播的有效场 `pre-retry` 有 5 次定位时目标报告的缓冲余量为零，最长出帧间隙 2.495 秒。三场有效样本房主均无跳转和半秒以上的出帧间隙。`pre-0` 失败发生在施加额外等待之前，不能算入任何一种起播方案的播放中表现。
- `pre-until5` 点击决策时两端分别有 30.788、11.483 秒。缓冲读数可以整块增长，这一轮没有恰好在 5 秒时起播。`pre-6` 的成员读数也曾在相邻半秒从 2.325 增至 11.456 秒。不能用这些增量计算瞬时吞吐，不能推论 5 秒一定足够。
- **仍在缺数据时加速。** `pre-until5` 第 55.448 秒成员进入 `waiting`，第 56.208 秒还没恢复出帧、就绪度 2、余量仅 0.341 秒，已有 `ratechange` 到 1.04×。第 56.327 秒才 `playing`。第 57.922 秒又在 0.087 秒余量进入等待，采样结束时仍未恢复。只算已结束的间隙会漏掉最后一段。时间顺序能证明缺数据时仍下发了加速，无法单凭这一场判断最后一次等待是否由加速引起。
- **隔离播放器纠偏。** 时钟脚本另设本地停住 800 或 1800 ms，保持房主、上下行、校时都正常。跟随端 `paused=false`、`readyState=2`、余量 0.341 秒，现行处理分别选择 1.04× 和一次定位。`--accept-buffer` 检查这种情况下不额外加速也不定位，两个样本均未达标。此处时钟测试的 `--accept` 和本地等待的 `--accept-buffer` 是两条独立的红灯。
- **建议。** 按余量提示并给出继续选项，和「低余量撤销追赶」一起验证。固定多等 6 秒在本次窗口表现最好，代价是起播更晚。按余量试播这一场节省了约 3.09 秒等候，也更早见底。每种策略只有一条成功公网轨迹，流量上限不等于实收速度，缓存、CDN 与解码条件无法完全复刻。继续用可控供流和长片段做配对试验，再定默认值。

## 如何复测

从仓库根运行。预先完成依赖安装和 Chromium 配置，Node 24。离线浏览器实验使用生产构建、内存房间与工程 MP4。`--accept`、`--accept-buffer` 在基线预期失败，在实施后预期通过。`checkpoint.mjs` 断言基线会跳过内容，只在基线运行。不要把专门复现旧版错误的断言当作新版行为要求。

```bash
lab=docs/research/playback/2026-12-31-bilibili
node --test "$lab/continuity.test.mjs"
(cd packages/server && node --import tsx "../../$lab/clock-check.mjs")
pnpm build
node --import ./e2e/fixtures/bilibili.mjs "$lab/checkpoint.mjs"

# 下面两条各自独立运行，基线预期红灯
(cd packages/server && node --import tsx "../../$lab/clock-check.mjs" --accept)
(cd packages/server && node --import tsx "../../$lab/clock-check.mjs" --accept-buffer)
```

真实原片实验需可访问 B 站并消耗流量，单独串行运行。在同一时段交替顺序、多次换房才适合评估收益。以下每轮创建新房，除指定的成员媒体下载上限和点击前的额外等待外，保留正式同步逻辑。

```bash
lab=docs/research/playback/2026-12-31-bilibili
for pre in 6 0 until5; do
  node --use-env-proxy "$lab/probe.mjs" member 115 58 "$pre"
done
```

[第一轮复测说明](README.md#如何复测)包含数据字段和既有回归的完整命令。第二轮重跑既有回归，客户端 118、服务端 170、离线浏览器 2 个通过。另有 7 个独立参考模型用例和 3 轮浏览器代理对照。这些结果没有覆盖手机真机、异地网络、七端实播或待实现的等待协议。
