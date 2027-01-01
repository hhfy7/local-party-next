# Local Party Next 维护性审查 · 文件拆分与测试改进

2026-12-20 · [主分支 9d8933e](https://github.com/hhfy7/local-party-next/commit/9d8933e397e2c9427de4a860658910fc87288280) · V1–V3 已合入 · 本文为实施建议

**第一轮建议先纠正回房测试，再拆选集规则。** 前者能同时减少误报和漏报，后者能直接避免房主把错误的集数放进全房。保留 client、server、shared 的现有分工。每次围绕一个可观察的结果拆分，让一次改动有明确的验证范围。

## 实施顺序

| 顺序 | 工作范围 | 排在这里的原因 | 完成的标志 |
| --- | --- | --- | --- |
| 1 | 回房、后退和换页测试 | 断线时机错误会误报，原本就暂停的播放器又掩盖了漏发暂停的问题 | 正常流程稳定通过，去掉暂停广播或连播清理时测试能失败 |
| 2 | SourcePicker 的选集规则 | 用户已选第二集，重新识别后却可能提交第一集 | 目录调序仍提交原集，原集消失时提示重选 |
| 3 | 直传文件结果、分享卡与大文件测试 | 用户可能误判文件是否保存，排查时还会混淆慢传与回房失败 | 能分别说明文件是否完整、房间是否确认、播放器是否接收 |
| 4 | YouTubePlayback 的房主指令 | 模拟缓冲达到两秒后漏发跳转，真实平台时序仍待核实 | 跳转能更新暂停画面，普通缓冲不会移动它 |
| 5 | 在线点播测试分组、聊天滚动测试 | 降低定位成本和偶发失败，可独立于业务逻辑完成 | 三份用例清单不变，滚动测试保留原断言并能稳定复跑 |

以下章节按实施顺序排列。每项先说明触发条件，再给拆法和验收方法。已有功能被故意改坏的对照实验只用于衡量测试是否有效，不能算作当前产品缺陷。

## 1　回房测试要区分三种操作

### 已经一起看了，断线后能否继续控制

[lifecycle.spec.ts](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/e2e/specs/lifecycle.spec.ts#L93-L125) 给房主和成员注入视频后，检查房主姓名可见便断开连接。[injectVideoFile](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/e2e/fixtures/room-helper.ts#L88-L107) 等待本地媒体元数据和验证提示消失。此时房间可能还未收到房主发布，更不能证明两端都已匹配。

**现场。** 原用例不加观察代码独立重复三次，在第 125 行全部失败。再加状态观察重复三次，三次都显示“连接已恢复，影片还未放入房间”。用户此时按规则要手动重试。用例却直接要求成员跟随播放，误把发布前的中断当成发布后的恢复。实验中只在断线前等待房主页面显示“2/2 可播放”，连续三次通过。

**建议。** 只给这条用例补上双端匹配的前提。重连后仍检查房主身份，再让房主开播，验证成员播放器实际开始播放。不要给所有调用文件助手的用例增加双人等待，单人、尚未匹配和故意选错文件的场景各有自己的目标。发布前断线已有[房间页面测试](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/pages/__tests__/RoomPage.test.tsx#L737-L761)检查手动重试和新的入房请求号。

### 播放中房主后退，成员能否真正停下

[现有多人用例](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/e2e/specs/multiplayer.spec.ts#L401-L495)设置到第 8 秒和 1.5 倍速，但后退前没有开播。它很适合验证还原位置、字幕和移交，不足以证明播放中的成员收到了暂停。

建议另补一条短的双端浏览器测试。

1. 两端匹配，房主开播。确认成员视频的 `paused` 为假，且实际进度已经前进。
2. 房主后退。成员看到房主离线提示后，检查视频 `paused` 为真、`ended` 为假，避免把片尾自然结束当成暂停。
3. 对照实验只移除[冻结时的播放广播](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/server/src/state/roomMembership.ts#L113-L125)，仍更新服务端快照和房主离线提示。

**结果。** 去掉广播后，296 项服务端单测、原多人用例和补好前提的密码房短断测试仍然通过。新增用例在正常实现上通过，去掉广播后能发现成员仍在播放。

### 房主换标签页，能否保留当前集并停止旧连播

[接管流程](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/server/src/socket/handlers/authHandler.ts#L329-L360)现已调用房主保护逻辑，当前行为正确。[已有接管测试](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/server/src/__tests__/unit/authHandler.test.ts#L789-L810)主要检查身份确认与计时器。单独删掉[离线时清除连播目录和下一集提示](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/server/src/state/roomMembership.ts#L97-L112)后，296 项仍全部通过。在现有测试夹具中追加片尾换页，原实现通过，移除清理后失败。建议同时看新连接收到的当前集、是否还显示下一集，以及旧连播是否仍能推进。无需再跑一轮完整视频下载。

**复测入口。** 在项目根目录运行。现有场景用原名称筛选，新增场景应随所在测试文件一并运行。

```sh
pnpm test lifecycle --grep '密码房的房主在 WebSocket 短断' --repeat-each=3 --workers=1
pnpm test multiplayer --workers=1
pnpm --filter @local-party/server exec vitest run authHandler.test.ts
```

## 2　从 SourcePicker 提取选集规则

[SourcePicker.tsx](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/player/SourcePicker.tsx#L51-L126) 共 561 行，主函数圈复杂度 70，内部 [confirm](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/player/SourcePicker.tsx#L275-L330) 为 42。近 60 笔涉及 packages 的非合并提交里，10 次修改这个文件，7 次同时改 RoomPage。

面板同时管理链接默认集、用户点选的集和服务端认可的候选。候选随媒体版本失效是合理的，但 [showPreview](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/player/SourcePicker.tsx#L241-L257) 重新展示预览时会把用户点选的合集位置一并清掉。单个视频的分 P 有自己的保留逻辑，因此原有分 P 测试能通过。

**实验。** 房主在本地视频校验期间选中合集第二集，本地文件发布导致在线候选重新识别。用两个 BV、相同的 P1 标识，直接检查 `select_video` 请求，确认发给服务端的集数也错了。

| 新目录 | 应提交 | 当前提交 |
| --- | --- | --- |
| 第一集、第二集 | 下标 1 | 下标 0 |
| 第二集、第一集 | 下标 0 | 下标 1 |
| 原第二集的 CID 被替换 | 明确提示重新选片 | 没有重选提示 |

**怎么拆。** 在播放器目录提取一个只做目录匹配的函数。输入是最新目录和房主主动选择的 BV、CID。未选过时用链接默认项，原集仍在时返回新位置，找不到原集时提示重选。用户主动换链接才重置选择。

- 面板保留输入、焦点、展开和滚动。预览和提交使用同一次匹配结果。
- 提交仍用最新候选编号，重新核对场次、房主、入房请求和媒体版本。[待播确认期间目录变化](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/player/__tests__/SourcePicker.test.tsx#L396-L441)仍应阻止按旧目录直接连播。

**验收。** 复用[分 P 回归](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/player/__tests__/SourcePicker.test.tsx#L150-L214)的本机发布时序，覆盖上表三行。核对预览标题以及 `select_video` 的 `candidateId`、`revision`、`partId` 和 `episodeIndex`。只检查输入框保留原链接会漏掉错误提交。临时原型提取目录匹配后，选片与房间页面合计 35 项通过，含三种目录变化。

```sh
pnpm --filter @local-party/client exec vitest run SourcePicker.test.tsx RoomPage.test.tsx
pnpm test online-video --grep '待播|聊天选集|合集按选中集' --workers=1
```

## 3　直传要分别判断文件、房间和播放结果

### 先拆文件结算，再整理分享卡

[TransferSession.ts](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/TransferSession.ts#L679-L775) 有 775 行，[ShareCard.tsx](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/ShareCard.tsx#L106-L250) 有 425 行，ShareCard 的圈复杂度为 88。这里最费力的是同一个用户结果由四个文件共同决定。

**为什么现在值得做。** 单独模拟设备文件创建、写入、关闭失败，三种情况都提示检查浏览器暂存。提交后回读失败也没有说明文件可能已写到设备。再用 3 字节文件做顺序实验，关闭写入器时断开房间，随后只读回 2 字节。房间的失败原因和本机详情里只有断线与“写入 3 B”，没有说明实际回读短缺。未见文件被交付播放器或用户文件被删除的证据。

**建议分两步。** 第一步让接收器明确报告写入目标及结果，会话据此结算。第二步让管理传输的模块和分享卡用同一套规则保留、显示本机结果。这样可以分别验证写入故障和界面展示，不必为每种按钮状态重传大文件。

| 现在的代码 | 建议保留的职责 | 建议集中处理的判断 |
| --- | --- | --- |
| [FileReceiver](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/FileReceiver.ts#L317-L355) | 区分网站暂存和用户文件，写入、校验、关闭、回读 | 按目标和操作步骤分类，分别报告暂存、设备写入与回读失败 |
| [TransferSession](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/TransferSession.ts#L714-L775) | 管理通道、计时器、等候写入完成、只结算一次 | 将是否可交付、未交付时本机保留什么结果，整理成独立判断 |
| [useP2PManager](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/useP2PManager.ts#L46-L80) | 绑定当前用户与播放器、处理重入 | [聊天消息更新](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/useP2PManager.ts#L242-L263)和会话结束应共用本机结果保留条件 |
| [ShareCard](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/ShareCard.tsx#L151-L250) | 按角色提供按钮，显示状态、详情和进度 | 从 JSX 中移出房间结果和本机结果的优先级、可取消阶段、百分比 |

**验收。** 复用[写入器关闭期间断线的夹具](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/__tests__/useP2PManager.test.ts#L505-L560)和[分享卡测试](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/__tests__/ShareCard.test.tsx#L87-L135)。每次只改变一个条件，同时检查文案、可执行操作、文件交付和释放次数。

| 本机观察 | 房间结果 | 接收者应看到或能做什么 |
| --- | --- | --- |
| 站点配额不足，或用户选定位置拒绝写入 | 准备或写入失败 | 前者提示释放暂存或改用设备文件，后者提示检查权限或更换位置 |
| 设备文件已提交且回读长度正确 | 房间未确认 | 保留已保存提示，允许符合条件的接收者手动打开 |
| 已提交但回读失败 | 任意 | 明示无法确认本机文件，建议先检查，不能当成完整影片交付 |
| 回读短缺 | 断线或取消 | 同时说明本机写入不完整，不能让断线提示盖住它 |
| 普通暂存，期间已换片 | 迟到的完成确认 | 当前影片不变，旧文件交付零次、暂存释放一次 |

本机判断不能授权播放。当前场次、入房请求、连接、媒体版本和本机选片仍由 useP2PManager 在交付时复核。保留已有 [ICE 协商](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/IceNegotiation.ts) 和 [区间采样](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/transferSamples.ts) 模块，无需再包一层。上轮分享卡拆分的 672 组等价对照只覆盖旧版，当前 V3 增加了常亮和本机详情，不能照搬旧结论。

### 把 129 MiB 用例分段计时

**为什么值得查。** [P1-07 用例](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/e2e/specs/p2p.spec.ts#L1188-L1247)等待卡片变为“本机已保存”，会把建连、收发、写入和确认都算在同一段等待里。产品也有跨网传片慢的实际反馈。两者可能相关，现有记录不能证明原因相同。测试网卡选项会改变 Chromium 的连接条件，不宜据此修改生产默认值。

**历史证据。** [原 AI 审查](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/docs/research/reviews/2026-12-19-code-complexity.md)与旧版复测都在默认设置下超时，最后一次上报分别为 45,618,384 B 和 39,611,196 B。两次仍在接收，均没有走到截断完成确认的步骤。这组结果不能用来判断 V3 的跨网速度。

| 同机观察 | 结果 | 能说明什么 |
| --- | --- | --- |
| 默认设置，原断言 | 120 秒仍在接收 | 该次没有进入断线验证 |
| 启用全部测试网卡 | 整条用例 13.0 秒通过 | 在另一组连接条件下可以走完流程 |
| 启用全部测试网卡，分段计时实验 | 点击保存到发出确认 7.98 秒，拦截确认到两端重新匹配 2.92 秒，整条 13.9 秒 | 后半段含重连、文件摘要核对和重新打开。整条用例还含建房等准备工作 |

**怎么验。** 在原用例中记录点击保存、拦截接收端完成确认、重新匹配三个时刻。第一段超时应明确报告尚未触发断线。第二段仍检查房间未确认时不自动交付、文件摘要一致、手动打开后两端可播。保留默认网络条件，再用全部测试网卡做对照。不要用延长总超时来代替定位。

```sh
pnpm --filter @local-party/client exec vitest run src/features/transfer
pnpm test --grep 'P1-07 目标文件已提交后断线' --workers=1
P2P_ALL_INTERFACES=1 pnpm test --grep 'P1-07 目标文件已提交后断线' --workers=1
```

[项目 V3 的 60 轮对照](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/docs/research/reviews/2026-12-19-transfer-bench.md)给出了取舍依据。人为延迟确认时，窗口从 4 MiB 增至 8 MiB，吞吐中位数从 8.68 升到 16.02 MiB/s。慢写时积压峰值从 4 增到 8 MiB。建议继续保留每人 4 MiB，利用已有采样定位原因，避免增加一套新监控。

真机复核时，电脑和手机互换方向，用同一份大文件，按分享编号对齐两端连续区间。若到达快、写入慢且积压增长，先查存储。若写入快、积压小而发送端持续等确认，再比较往返时间和窗口。单端数据不足以归因。切应用、锁屏和切回分别记录页面是否仍存活及首个新增写入时间。

## 4　分开 YouTube 房主指令和成员追赶

[YouTubePlayback.sample](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/player/youtube/YouTubePlayback.ts#L346-L445) 圈复杂度 72。一轮采样同时做平台读取、缓冲判定、房主指令、成员纠偏和反馈。更改缓冲时序时容易顺带改变成员暂停画面。

**实验。** 模拟房主从 3 秒拖到 70 秒，进入缓冲时已经读到 70 秒。缓冲 1,750 ms 发 seek，2,000 和 3,000 ms 发 restore。服务端[只有 seek 才记录最近跳转](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/server/src/state/media.ts#L102-L116)，暂停成员又依赖[最近跳转](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/player/playback/syncPolicy.ts#L103-L119)更新画面。仅断言房主最终时间为 70 秒会遗漏差异。

**怎么拆。** 提取房主指令判断函数，输入前一次有效样本、缓冲起点、恢复样本和重连状态，返回指令或“不发送”。只有在缓冲入口已观察到超出正常播放进度的跳变、恢复时仍在目标附近，才把它判为跳转。播放器仍负责读取平台、操作视频和发消息。成员继续使用现有跟随规则。避免另建第二套播放器状态机。

**验收。** 模拟不同缓冲时长，核对发出的指令和目标时间。另测普通停顿、临时读到零后回到原处、重连恢复，避免把所有长缓冲都当成跳转。隔离原型保留缓冲入口位置并在恢复后再次确认目标，7 项针对性测试通过。

真实平台还需两人对照。成员先临时暂停，房主拖到明显不同的画面。成员应更新到新画面，仍保持暂停且没有声音。只发生自然缓冲时，成员画面应留在原处。建议先核实平台能否在缓冲入口读到目标，再决定采用哪条判断。

```sh
pnpm --filter @local-party/client exec vitest run YouTubePlayback.test.ts FollowPolicy.test.ts syncPolicy.test.ts
pnpm --filter @local-party/server exec vitest run media.test.ts
```

## 5　拆开大型测试文件，修正不可靠的等待

### 在线点播按七组拆，保留原来的测试入口

[online-video.spec.ts](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/e2e/specs/online-video.spec.ts) 已有 2,491 行。首页建房、聊天推荐、平台播放、管理诊断都要在同一文件里找入口。仅把几段移去另一文件会带来新风险，[专项命令](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/package.json#L20-L22)同时用文件名和标题筛选。

建议使用 `online-video.<分组>.spec.ts`。把平台离线拦截、媒体响应、播放器和推荐样本放在共同的 `e2e/fixtures/online.ts` 中，原型为 152 行。每组在测试开始前注册离线拦截，只在单组使用的操作和断言留在该组。

| 分组 | 负责验证 | 原型行数 |
| --- | --- | ---: |
| picker | 选片、待播、候选复用 | 357 |
| bilibili | 原生播放、换址、暂停和恢复 | 441 |
| embed | 嵌入式播放器及全屏 | 492 |
| admin | 播放失败和后台诊断 | 150 |
| series | 合集、分 P、连续播放 | 328 |
| chat | 推荐、封面、聊天内选集 | 443 |
| home | 从首页确认到建房开播 | 172 |

**实测发现。** 第一版用了 `youtube` 文件名，完整列表仍为 46 条，但排除 YouTube 的专项列表从 36 条变成 35 条。漏掉的是“竖屏全屏被拒绝时在网页内展开，退出后换回横片恢复聊天与布局”。改成 `embed` 后，完整 46 条、专项 36 条、压力筛选 3 条的标题清单均与拆分前一致。TypeScript 检查通过，七组各选一条实际运行，7/7 通过。拆分后尚未跑完全部 46 条。

**实施时的验收。** 拆前拆后都对照以下命令的标题清单，忽略文件名和行号，保留重复次数。若采用拆分，更新测试说明和原文件链接，再跑全部在线点播用例。

```sh
pnpm test online-video --list
pnpm test online-video --grep-invert YouTube --list
pnpm test online-video --grep '哔哩哔哩网络|出错端刷新|双端首播失败' --list
pnpm typecheck
pnpm test online-video --workers=1
```

### 聊天测试等滚动事件送达后再切换布局

**原因。** [测试](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/e2e/specs/performance.spec.ts#L41-L50)给 scrollTop 赋值再读回，读取成功时浏览器可能尚未派发滚动事件。[聊天列表](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/chat/ChatPanel.tsx#L98-L132)依赖事件判断用户是否正查看历史，并忽略尺寸改变期间的滚动事件。切屏太早，列表仍会跟随到底部。

**旧版对照。** 从桌面切到手机布局，期望聊天列表保持在 150，失败时实际到了 7128。原测试独立重复 6 次失败 2 次。实验中等待原布局的滚动事件送达再切屏，6 次均通过。这组样本只能说明调整等待时机值得复测。

**建议与验收。** 在原尺寸下等滚动事件，再改变视口。保留消息数量、列表实例、草稿、输入时历史格式化次数和最终滚动位置的断言。不要增加固定休眠或靠重跑掩盖失败。若稳定派发后真实用户仍丢位置，再调查页面。

```sh
pnpm test performance --grep '百条聊天' --repeat-each=6 --workers=1
```

## 哪些测试无需重复，哪些文件可以暂缓

### 现有测试能捕获的错误

下表每行只在副本中改变一种行为。即使某一层全部通过，另一层也可能准确识别错误。优先保留已经有效的断言，不按覆盖率数字重复补测。

| 对照中故意引入的错误 | 实际观察 | 建议 |
| --- | --- | --- |
| 首页无视指定的 P2，始终提交 P1 | 565 项客户端单测通过，[首页浏览器测试](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/e2e/specs/online-video.spec.ts#L2386-L2404)发现实际 CDN 地址从 102 变成 101 | 保留对实际视频地址的断言，无需重复整条建房流程 |
| 成员传到一半重连，不更新接收连接 ID | 565 项客户端单测通过，[真实直传恢复](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/e2e/specs/p2p.spec.ts#L304-L415)等不到两端可播，原实现可以通过 | 保留真实通道用例。需要更快反馈时再单测连接重绑 |
| 换片后仍把旧文件交给播放器 | [useP2PManager 测试](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/transfer/__tests__/useP2PManager.test.ts#L325-L373)失败 | 现有“交付次数和释放次数”检查有效 |
| 聊天收到终态后立即丢弃本机详情 | 同一组两个用例失败 | 不必为每类状态各加一条完整 E2E |
| 成功切到在线影片后没有结束旧分享 | [sourceHandler 测试](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/server/src/__tests__/unit/sourceHandler.test.ts#L580-L625)失败 | 保留当前验证层级 |
| 房主移交时让播放器继续播放 | 服务端两个用例失败，包含[共同进度、字幕与倍速](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/server/src/__tests__/unit/authHandler.test.ts#L885-L973) | 不重复加同义断言 |

### 暂缓拆分的文件与重新考虑的条件

| 位置 | 判断 |
| --- | --- |
| [sourceHandler.test.ts](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/server/src/__tests__/unit/sourceHandler.test.ts#L1088-L1176)，1,796 行 | 下次改相关测试时，把独立的字幕上限、倍速和旧序号用例归入对应同步测试。预览、识别、确认与失败后仍保留原片的链路继续用同一套房间夹具。迁移时核对 test:bilibili 的文件筛选，避免减少原有测试范围 |
| [authHandler.ts](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/server/src/socket/handlers/authHandler.ts#L78-L214)，549 行 | 暂不拆开预确认、席位、最终回执和撤销。近 7 次修改都同时涉及 roomMembership，重点是共同验证角色和时钟。如果后续增加成员操作，可先把第 386 行以后的改名、邀请、移交和移除独立注册，保留一个连接生命周期 |
| [RoomPage.tsx](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/pages/RoomPage.tsx#L183-L208)，555 行 | 页面的组装工作本身合理。下次改回房重试时，再把重试是否可见和点击时重新核对的规则放在一起。必须保留点击时读取最新状态，不能把渲染时结论直接当授权 |
| [Details.tsx](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/client/src/features/admin/Details.tsx#L217-L329)，603 行 | 实时、历史、关房已有独立函数。仅搬文件不会改善回执丢失的处理，暂不优先。关房的操作号和不确定状态应保留在同一处 |
| [playbackQuality.ts](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/packages/server/src/sessions/playbackQuality.ts#L201-L300)，421 行 | player 的圈复杂度 64，含样本校验、异常起止和共同开播计数。改采样时再单独提取样本有效性判断，用同一组反馈核对事件次序、持续时间和共同开播计数 |

保留已有 SQLite 事务和补写队列。旧版容器实验中，重建后历史仍可读，模拟写满恢复后补交两批、丢弃零批。这项结果只验证了该次恢复，不代表持续写满也能无损。

## 证据范围

- 2026-12-20，以 9d8933e 为审查基准。隔离副本与主分支 packages、e2e 的 293 个跟踪文件逐一核对。未改动的副本中，客户端 37 个文件的 565 项、服务端 12 个文件的 296 项单测均通过。
- macOS arm64，Node 24.24.0，pnpm 10.34.10，项目自带 Vitest、Oxlint 与 Chromium。浏览器按场景单 worker 运行。当前直传实验用 `P2P_ALL_INTERFACES=1`，平台返回使用测试样本。文中单列的旧版计时和聊天实验来自 833e2be 阶段，不能当作当前版完整复测。
- 行数用于定位，圈复杂度沿用[原审查统计口径](https://github.com/hhfy7/local-party-next/blob/9d8933e397e2c9427de4a860658910fc87288280/docs/research/reviews/2026-12-19-code-complexity.md)。共同修改次数来自 `git log -60 --no-merges --format=%h --name-only 9d8933e -- packages`，只用于判断应一起阅读哪些文件。
- 以上为两次审查的合并结果。实验原型没有合入。命令是后续实施时的复测入口。本轮整理核对了引用和用例清单，未重新运行完整 `pnpm verify`。真机、真实 YouTube 和原跨网环境仍待验收。
