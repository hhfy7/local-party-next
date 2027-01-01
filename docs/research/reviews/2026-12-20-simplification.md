# 保留现有功能，哪些逻辑值得精简？

2026-12-20 · `master` · [22478a7](https://github.com/hhfy7/local-party-next/commit/22478a7eaf103f5ce21f5b65700fc58362c8ce80) · 调研建议，尚未实施

**最值得先做的是让传输和诊断共用同一份连接身份。** 今天接收者重连后，服务端必须在两处更新连接编号。少更新一处，视频仍有可能继续传，后台却看不到新的接收进度。第二个值得处理的问题是同一部影片多次分享失败后，每张失败卡都在查同一条本机暂存记录。两项都有对照结果，可以分开验证。

项目所有者希望保留现有功能和体验，让维护者容易找到一条规则由谁决定，减少需要同步修改的地方，也让程序少做无用功。本文据此检查每个候选项。能指出哪份状态会失去同步、哪项工作被重复执行，才有理由改。遇到相似判断，先看两次判断之间是否发生了等待、换人或资源转移。

## 规模能解释什么

在仓库根目录运行 `scc`，TypeScript 一栏共 72,274 行，扣除空行和注释为 68,674 行。其中三个包的产品源码占 31,426 行，单测和辅助代码占 24,241 行，E2E 与夹具占 12,832 行，配置占 175 行。测试合计占 54%。这里只取 TypeScript 一栏，声明文件和 CSS 单列，和[上次生产源码统计](2026-12-19-code-complexity.md)的范围略有不同。

沿主分支第一父提交按北京时间取样，12 月 10 日的 `f822baa` 有 7,943 行产品 TypeScript，12 日合入在线点播、管理后台等功能后，`4b5a23f` 达到 16,350 行。19 日的 `833e2be` 有 23,348 行，20 日又合入回房、开播交互、续传和换片校验等功能。合入日期只能说明何时进入主分支。判断这些代码是否值得保留，还要看它们保护的实际行为。

行数、文件长度和测试占比都不设削减目标。此前[维护性审查](2026-12-20-maintainability-and-tests.md)针对较早版本，其中选集匹配已有[独立实现](../../../packages/client/src/features/player/episodeSelection.ts)，不重复安排。

| 何时值得动 | 优先解决的问题 | 判断改动有效的依据 |
| --- | --- | --- |
| 可以单独做 | 传输重连要更新两份身份，多个组件各写一遍同一条连接判断 | 改一处即可生效，旧连接仍不能推进任务，重连中的按钮仍不可用 |
| 下次维护对应功能时 | 多卡重复查暂存、看板字段重复、聊天卡片滚动算法重复 | 同一次刷新减少读取，显示与操作一致，调用方少判断一种数据形态 |
| 等出现具体问题再做 | 整体拆分传输状态机、增加专用数据库请求、合并不同的发布流程 | 先取得当前结构导致误改、实测变慢或反复需要同步改动的证据 |

## 优先处理一处需要双写的身份

### 重连后谁可以报告接收进度

[邀请建立时](../../../packages/server/src/state/transferState.ts#L75)，服务端把同一个传输对象交给 [TransferQuality](../../../packages/server/src/sessions/transferQuality.ts#L64)。诊断任务持有这个对象，同时复制发送端和接收端的 Socket ID。[重入成功后](../../../packages/server/src/state/transferState.ts#L371)，服务端先改传输对象，再调用 `transfers.rebind()` 改诊断任务。诊断判断是否正在等待重入时读原对象，判断上报者身份时读副本。

**对照实测。** 沿用 [P2P 服务端测试](../../../packages/server/src/__tests__/unit/p2pHandler.test.ts#L161) 的 `negotiated()`，模拟一笔 7 字节的分享。接收端写到 3 字节后断线，用原入房请求号重入。两组都确认传输对象已绑定新 Socket。对照组仅在临时测试里把诊断的 `rebind` 替换为空操作。

| 观察时点 | 当前实现 | 对照组，跳过诊断身份更新 |
| --- | ---: | ---: |
| 原连接报告已写 3 字节 | 42% | 42% |
| 重入后新连接报告已写 5 字节 | 71% | 42% |
| 直接向场次模块传入旧成员的 6 字节反馈 | 71% | 85% |

最后一步刻意绕过 [Socket 成员查找](../../../packages/server/src/socket/diagnostic.ts#L24)，用于判断诊断模块读的是哪份身份。正常重入通过了对照，实验没有证明旧连接能通过线上入口，也没有传输真实视频。

**建议。** 让诊断任务以只读方式从现有传输对象取两端 Socket ID，删除额外的两个字段、`rebind()` 和调用点。当前 [TransferEvidence](../../../packages/server/src/state/iceStatus.ts#L208) 没有声明这两个字段，只在诊断任务的输入类型上要求它们即可。同步调整直接构造任务的测试。保留稳定的成员 `clientId`、邀请时昵称和终态快照，它们用于跨连接识别与历史记录。

**验收。** 把正常组的断言保留在重入回归里。再对调发送端和接收端，验证新发送端能上报首次发送里程碑，旧身份不能推进任务。两端都断开、只有一端回来时继续等待，换页或超过期限仍结束旧任务。原有[重入与超时测试](../../../packages/server/src/__tests__/unit/p2pHandler.test.ts#L582)还要继续覆盖信令和结束权限。

## 减少重复读取，先限定在同一份暂存记录

[聊天列表](../../../packages/client/src/features/chat/ChatPanel.tsx#L203)逐条渲染消息。[分享卡](../../../packages/client/src/features/transfer/ShareCard.tsx#L204)各自调用 [useResume](../../../packages/client/src/features/transfer/useResume.ts#L31)，监听暂存变化和页面可见性。每张符合条件的卡先查记录，读取后才知道记录属于哪次失败。[存储键](../../../packages/client/src/features/transfer/resumeStore.ts#L43)只包含场次、接收者和影片版本，同一范围内只有一条记录。

**对照实测。** 用真实的 `ShareCard` 和 `useResume`，把存储访问替换为可计数的函数。接收者、房主、影片版本和文件均相同，分享编号各异，没有活动邀请。模拟 256 MiB 影片已有 192 MiB 暂存，记录属于第一张卡。各次观察前清零计数。

| 单次触发 | 1 张失败卡查询记录 | 5 张失败卡查询记录 | 两组检查首段数据 | 两组显示删除暂存入口 |
| --- | ---: | ---: | ---: | ---: |
| 首次挂载 | 1 次 | 5 次 | 各 1 次 | 各 1 个 |
| 本页通知暂存变化 | 1 次 | 5 次 | 各 1 次 | 各 1 个 |
| 页面可见性变化 | 1 次 | 5 次 | 各 1 次 | 各 1 个 |

重复的是查找记录。现有代码已经避免了重复检查首段数据。实验未测真实 IndexedDB 耗时、手机耗电或掉帧，也没有证据表明五张失败卡是常见情况。

**建议在下次调整续传界面时处理。** 同一轮刷新只查询一次，把结果交给各卡按分享编号判断。先比较能否借用已有的分享上下文共享这次读取。没有符合条件的卡片时应保持零次查询。如果为此需要长期缓存、跨页同步第二份记录或让所有聊天消息随传输进度刷新，保留现状更合算。

**验收。** 五张卡在上述三个时点各查一次，仍只有正确的卡片提供操作。新邀请到达后，旧失败卡让出入口，接收者仍须确认。换片、房主移交、过期、他页删除及旧查询迟到都不能恢复过期入口。真正接受或删除时仍需[持锁核对最新版本](../../../packages/client/src/features/transfer/resumeStore.ts#L350)，继续接收前仍要[验证已有数据](../../../packages/client/src/features/transfer/resumeSink.ts)。界面显示与用户点击之间，文件可能已经变化。

## 局部改动就能减少的维护成本

以下来自源码、LSP 引用和测试断言复核。每项可单独处理，尚未验证改写后的实现。

| 位置 | 可以少维护什么 | 必须保持的行为 |
| --- | --- | --- |
| [房间标题](../../../packages/client/src/features/room/RoomHeader.tsx#L22)、[选片](../../../packages/client/src/features/player/SourcePicker.tsx#L85)、[字幕](../../../packages/client/src/features/subtitle/useSubtitle.ts#L18)等 | 10 处使用同一表达式判断连接是否对应当前成员。用同一个只读 selector 供 UI 调用，不另存布尔状态。 | Socket 已重连但尚未恢复成员时，操作仍不可用。只合并相同判断。[选片授权](../../../packages/client/src/features/player/localMedia.ts#L13)还要核对房主、入房回执、请求和媒体版本。 |
| [发送会话](../../../packages/client/src/features/transfer/TransferSession.ts#L527)和 [FileSender](../../../packages/client/src/features/transfer/FileSender.ts#L39) | ACK 的整数、递增和上限检查集中在知道实际入队量的发送器。会话保留文本格式检查、失败反馈和首个 ACK 标记。 | 二进制、倒退、重复、超过已入队字节的确认都要拒绝。续传从已有偏移算起，失败结算后不能更新进度。见[发送窗口测试](../../../packages/client/src/features/transfer/__tests__/FileSender.test.ts#L57)。 |
| [推荐卡](../../../packages/client/src/features/chat/Recommendation.tsx#L209)和[聊天内选集](../../../packages/client/src/features/player/SourcePicker.tsx#L172) | 共用整卡能否放下、上下越界和 6 px 留白的计算。目标选择和焦点仍由各自组件决定。 | 空间不足时分别露出确认操作、错误或选集区。弹窗打开时不抢焦点，旋转屏幕后仍能操作。[聊天选集回归](../../../e2e/specs/online-video.chat.spec.ts#L141) |
| [服务端测试工具](../../../packages/server/src/__tests__/utils/testUtils.ts)与[基础样式](../../../packages/client/src/components/ui/cinema-ui.css) | `createMockFn`、`createMockRequest`、`createMockResponse`、`createMockNext`、`wait`、`flushPromises` 没有找到调用方。`.tool-icon`、`--film-spectrum` 和两组淡入动画也未找到产品引用。 | 可先清理测试工具及其专用导入。样式先复核动态类名和构建输出，核对按钮、焦点、转场及减少动态效果设置。 |

## 管理后台的三处取舍

**下次调整看板数据时统一读取路径。** [快照](../../../packages/server/src/sessions/transferQuality.ts#L33)和[实时任务](../../../packages/server/src/sessions/transferQuality.ts#L313)同时提供 `percent` 和末次反馈时间。重连对照中，顶层进度与 `diagnosis.percent`、顶层 `feedback` 与 `diagnosis.feedbackAt` 分别相等。[任务行](../../../packages/client/src/features/admin/Details.tsx#L158)和[成员行](../../../packages/client/src/features/admin/Details.tsx#L427)却有不同的读取方式。可以统一读取诊断快照，同时更新共享类型、服务端、界面和测试。无需改 SQLite。只在原有位置显示实时反馈，保留历史详情的末次反馈、缺失值、停滞和过期提示。已经打开的旧管理页依赖顶层字段，若要求跨部署保留原显示，先保留接口字段。

**关房的两次核对都要保留。** [关房](../../../packages/server/src/admin/rooms.ts#L80)在意图落盘前后都调用[完整看板](../../../packages/server/src/sessions/screening.ts#L292)，只用到受影响的成员、任务和数量。可以让两处复用同一个影响范围计算，直接从当前成员和活动任务取值。模拟房间里两人在线、一人待回执，影响范围含三人。还要比较成员别名和具体任务编号，防止[人数未变但换了人或任务](../../../packages/server/src/__tests__/unit/admin.test.ts#L482)。若要为此再维护一份成员或任务索引，保留当前计算方式。

**暂不增加数据库请求类型。** [房间不存在时](../../../packages/server/src/admin/rooms.ts#L66)用空时间区间查历史，只取关房操作。路径绕远，但没有测到它影响使用。为这一处分支扩大 Worker 协议收益有限。继续保留[场次过期后还能查关房记录](../../architecture/admin.md#存储关房与补写)的能力。

## 哪些相似逻辑先保留

| 看起来可以合并的处理 | 目前分开的理由 |
| --- | --- |
| [传输阶段更新](../../../packages/client/src/features/transfer/TransferSession.ts#L723)与诊断采样 | `update({})` 还负责把新速度和诊断交给界面。下次改采样时可明确命名这条路径，核对采样结束、恢复和渲染节流。先不整体改写状态机。当前 ICE 状态、每轮峰值和最终文件通道回答不同问题。[协商证据](../../architecture/transfer.md#协商与诊断) |
| [片源请求](../../../packages/server/src/socket/handlers/sourceHandler.ts#L116)发出前与返回后的权限检查 | 等待平台时可能换房主、换片或停止连播。识别请求看代次，手动选片看候选与有效期，连播还看序号和目录。只在共同条件发生变化时再考虑合并。 |
| [诊断入口](../../../packages/server/src/socket/diagnostic.ts#L24)与[场次处理](../../../packages/server/src/sessions/screening.ts#L273)的场次及版本检查 | 入口先拒绝错误场次和版本，随后才推进反馈序号。直接删入口校验可能让有效反馈被当作重复包。[同序号对照](../../../packages/server/src/__tests__/unit/admin.test.ts#L211)覆盖了这个顺序。 |
| [本地发布](../../../packages/server/src/socket/handlers/syncHandler.ts#L107)、[在线发布](../../../packages/server/src/socket/handlers/sourceHandler.ts#L222)和[房主移交](../../../packages/server/src/state/roomMembership.ts#L162) | 三处都广播媒体和成员，但保留原片、时钟、字幕和连播权限的规则不同。只复用相同的广播顺序就能解决问题时，不引入统一发布流程。 |
| [原通道重入](../../architecture/transfer.md#协商与诊断)、[断点续传](../../architecture/transfer.md#未完成文件的短时暂存)及[本机交付](../../architecture/transfer.md#交付与清理) | 原页面仍可能保有连接，刷新后的新页面只有暂存记录。保存到设备、房间确认、播放器接收也可能分别成功或失败。合并会丢失用户下一步该做什么的信息。 |

## 测试可以少搭环境，原有断言仍有价值

[RoomHelper.joinRoom](../../../e2e/fixtures/room-helper.ts#L46) 的 105 处 E2E 调用里，69 处传入 `true` 跳过固定昵称检查。所有调用都会先等「邀请朋友」出现。建议把进入房间与检查特定房主分开，先让其余 36 处明确保留房主断言，再移除跳过开关。仅凭按钮可见不能证明房主身份正确。

服务端的[认证](../../../packages/server/src/__tests__/unit/authHandler.test.ts#L39)、[片源](../../../packages/server/src/__tests__/unit/sourceHandler.test.ts#L40)、[同步](../../../packages/server/src/__tests__/unit/syncHandler.test.ts#L30)和[直传](../../../packages/server/src/__tests__/unit/p2pHandler.test.ts#L29)各自搭建 Socket。可以复用从 mock 中查找事件处理函数的代码。不同测试对回执、定向发送和调用顺序有各自的观察需求，保留各自的场景准备。无需再实现一套 Socket.IO 模拟器。

## 复测方法与局限

环境为 macOS 27.2.1 arm64、Node 24.24.0、pnpm 10.34.10、Vitest 5.1.2、scc 4.1.0。对照在基准提交的临时副本运行，未改动工作区源码或测试。客户端用 jsdom 31.2.0，服务端用模拟 Socket。下列命令可以复核静态计数和相关既有测试。复核历史规模时，在相应提交的独立副本中运行第二条命令。

```sh
scc
git ls-files packages | grep -E '/src/.*\.(tsx?|mts)$' | grep -vE '(__tests__|\.test\.|\.spec\.|\.d\.ts$)' | xargs scc
rg -n -F 's.connected && s.currentUser?.id === s.socket?.id' packages/client/src -g '!*.test.*'
rg -o '\.joinRoom\(' e2e/specs | wc -l
rg -o '\.joinRoom\(.+, true\)' e2e/specs | wc -l
node scripts/lsp.mjs callers packages/server/src/sessions/transferQuality.ts TransferQuality.rebind
node scripts/lsp.mjs refs packages/shared/src/admin.ts LiveTask.percent
pnpm --filter @local-party/server exec vitest run p2pHandler.test.ts admin.test.ts
pnpm --filter @local-party/client exec vitest run ShareCard.test.tsx ResumeActions.test.tsx FileSender.test.ts TransferSession.test.ts
```

**临时对照的复现步骤。** 上述命令只运行仓库已有用例。要重做两组对照，在独立副本按以下方式增加临时用例。

1. 在 `p2pHandler.test.ts` 用 `negotiated()` 创建任务 `t-guest`。调用 `screening(room).report` 上报 `receive`，阶段为 `transferring`，`stalled` 为假，场次、版本取当前房间。依次用旧成员报 3、重入的新成员报 5、旧成员报 6，每步读取 `live(false).tasks[0]`。重入步骤沿用原测试的 `leave('guest')`、同一 clientId 的新成员、`connect('new')` 和 `rejoinTransfers(io, room, user, 'previous')`。仅对照组在重入前将 `s.transfers.rebind` 替换为空函数。
2. 另建临时组件测试，沿用 [ResumeActions 测试](../../../packages/client/src/features/transfer/__tests__/ResumeActions.test.tsx)的记录与上下文，保留真实 `useResume`。让 `supportsResume` 返回真、`findResume` 返回该记录、`hasResumeData` 返回真。在已连接的接收者视角分别挂载 1 张和 5 张失败卡，逐次触发 `notifyResume()` 和 `visibilitychange`，等待异步渲染后分别计数。测试未启用 StrictMode。

服务端 58 项、客户端 128 项通过，包含两端各 2 项临时对照，共 182 项既有测试。没有执行全量验收、真实跨网传输或真机存储性能测试。后续实施时按各节的行为差异补回归，再依[测试与验收](../../TESTING.md#选择验证范围)选择专项。当前结果只描述基准版本。
