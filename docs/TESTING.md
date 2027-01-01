# 测试与验收

[常用命令](#常用命令) · [按改动选测](#怎样按改动选测) · [按功能复测](#按功能复测) · [CI](#github-actions) · [判断漏测](#怎样判断还缺哪些测试) · [单测与覆盖率](#单测与覆盖率) · [浏览器与分组回归](#浏览器与分组回归) · [场景验收](#场景验收) · [工程回归](#工程回归)

## 选择验证范围

**先选要验证的结果，再选测试。** 弱网、并发和极端输入都可以在多个层面测试。比如成员播放卡住时，用单测交换媒体与心跳的恢复顺序，用端到端测试观察两端能否继续播放，用压力测试测量边播放边传文件时的延迟。

| 我想确认什么 | 适合的测试 | 看什么结果 |
| --- | --- | --- |
| 一条规则、一次操作是否正确 | [单元与组件测试](#单测范围) | 输入、权限、状态变化、界面反馈和不该发生的副作用 |
| 服务端、数据库或多个模块能否配合 | [集成测试](#管理与存储回归) | 真实请求的回执、落盘记录、重启后读取的状态是否一致 |
| 用户能否从头走完一条流程 | [端到端测试（E2E）](#场景验收) | 双方浏览器中的画面、播放进度、收到的文件是否与原件一致 |
| 断网、乱序、超时或极端输入会怎样 | [异常与边界](#怎样判断还缺哪些测试) · [弱网](#受限网络和移动控制) · [大文件](testing/transfer.md#断点续传) | 先控制输入和时间验证恢复顺序，涉及真实等待、网络或磁盘时按需加专项 |
| 高负载下还能否流畅使用 | [性能与压力测试](#生产与组合负载) | 对照正常和受限环境的延迟、丢帧、吞吐、资源释放 |
| 交付的产物能否正常启动和使用 | [生产与容器冒烟](#生产与容器冒烟) | 构建产物的入口、资源、建房、重连和数据恢复 |
| 实际设备或网络是否支持 | [真机验收](#真机与站外验收) · [跨网对照](testing/transfer.md#跨网对照) · [真实平台](testing/online.md) | 系统权限、锁屏恢复、实际连通性和真实平台播放 |

**覆盖率是找线索的工具。** [`pnpm test:gaps`](#列出漏测分支) 读取 Vitest 覆盖率报告，列出未命中的分支和未调用的函数。它看不到断言是否正确，也不会统计单独运行的浏览器、压力或真机测试。

### 常用命令

**本地按改动选测，`master` 默认每三次推送由 [CI](#github-actions) 跑一次全量。** 在仓库根目录使用 [.nvmrc](../.nvmrc) 的 Node 和 [package.json](../package.json) 指定的 pnpm，首次运行先执行 `pnpm install --frozen-lockfile`。命令帮助见 `pnpm test --help`。

| 要确认什么 | 命令 | 范围与成本 |
| --- | --- | --- |
| 这次改动影响了什么 | `pnpm test --list` | 只看 Git 基准、选测原因和真实文件里的测试标题。脚本可读 `pnpm -s test --json` |
| 改动后的行为 | `pnpm test` | 运行[自动选中的单测](#怎样按改动选测)，不启动浏览器 |
| 最近一次提交 | `pnpm test --since HEAD~1` | 包含该提交和当前未提交的改动。与分支比较用 `--since origin/master` |
| 一个功能 | `pnpm test room --list` | 去掉 `--list` 跑该组。模块和文件都可多选，与 Git 状态无关 |
| 一条规则 | `pnpm test roomRequests.test.ts -t '重复提交'` | 指定文件最快。`-t` 用正则匹配标题，省略它跑整个文件 |
| 快速检查多项业务规则 | `pnpm test --logic` | 客户端 Node 用例和服务端内存逻辑，约 [10–13 秒](PERFORMANCE.md#单测选取与耗时)。不含页面、真实 HTTP 和 SQLite |
| 交付前检查 | `pnpm verify` | `pnpm lint` 后按当前改动选测。已单独验证相关用例时只补 `pnpm lint` |
| 只改文档 | `node scripts/check-doc-links.mts` | 检查链接和锚点，另核实示例是否能选中预期场景 |
| 断线后是否只恢复一个席位 | `pnpm test:e2e room-session.spec.ts --grep '@quick P1-04'` | 明确指定 Playwright 场景，启动服务与 Chromium。加 `--list` 只看清单 |
| 全部单测或[分支缺口](#列出漏测分支) | Actions → Verify → `unit` | CI 用 `pnpm test:coverage` 跑全部单测并生成报告。`pnpm test:unit` 是不采集覆盖率的完整套件，无需再跑一次 |
| 大规模重构等需提前完整验收的改动 | Actions → Verify → `full` | 包含单测、七组浏览器回归、构建、重启和冒烟。已有同一提交的完整验证时直接看结果 |

### 怎样按改动选测

1. **找改动。** 默认比较 `HEAD`、暂存区和工作区，另计未被忽略的新文件。删除保留旧路径，改名同时检查新旧路径。`--since <ref>` 再计入该版本与 `HEAD` 的共同祖先到 `HEAD` 之间的差异。命令使用本地 Git 引用，比较远端前先更新引用。测试始终运行磁盘上的当前版本。
2. **找用例。** [选择脚本](../scripts/test-selection.mts)从 Vitest 发现的文件中选取改过的测试、同名测试、直接和间接依赖变更源码的测试，再补上 Socket 两端和 Worker 等关系，按文件去重。共享代码同时查前后端。手动指定模块、测试文件或 `--logic` 会替代 Git 选测。
3. **看遗漏。** 静态分析可追踪导入、转导出和固定路径的动态导入。纯类型变动由类型检查兜底。运行时拼接的路径、跨端事件、样式和环境变化需要对照下表。没有改动或没有关联用例时会说明原因，不能据此判断业务通过。改了公共配置或测试环境时优先在 CI 验证。
4. **核对结果。** `--list` 和 `--json` 直接读测试文件中的标题和行号。参数化用例显示一条模板，用固定文字搜索，实际数量看运行结果。例如下表的弱网标题展开为两档倍速、两种恢复顺序，共四条。运行时标题全未匹配会返回失败。

### 按功能复测

共享入口里一个字段的变化就可能选中几十个文件。只复查房主长按变速时，可先用 `pnpm test --list -t '长按'` 看哪些标题命中，再用 `pnpm test VideoStage.test.tsx PlaybackController.test.ts syncHandler.test.ts sourceHandler.test.ts -t '长按'` 检查触屏、心跳和服务端进度。只加 `-t` 仍会加载所有选中的文件。

| 改动 | 先在本地验证 | 还需留意 |
| --- | --- | --- |
| 播放同步、弱网恢复 | `pnpm test playback`，只查叠加故障用 `pnpm test PlaybackController.test.ts -t '缺数据且心跳迟到'` | 真正的下载限速、解码和跨端追赶见[在线专项](testing/online.md#离线网络专项) |
| 入房、鉴权、移交 | `pnpm test room` | 回执丢失、重连后席位和权限，见[中断恢复](#房间状态与中断恢复) |
| 分享邀请、直连 | `pnpm test p2pHandler.test.ts -t '8 GiB'` 或 `pnpm test network` | 邀请只传大小。真实传输、大文件和磁盘压力见[直传专项](testing/transfer.md) |
| 暂存与续传 | `pnpm test storage` 或 `pnpm test resume` | 跨页锁、刷新和磁盘写入需对应浏览器场景 |
| 字幕、聊天或选片 | `pnpm test subtitle`、`pnpm test chat` 或 `pnpm test player` | 按需验证双端显示、换片和取消后的实际效果 |
| 管理与持久化 | `pnpm test admin` 或 `pnpm test database` | 含真实 HTTP 或数据库测试。进程重启与容器恢复见[工程回归](#工程回归) |
| 手机房间布局、主题 CSS | `pnpm test:e2e mobile-safe-area.spec.ts --grep '缩短手机视口'` 等对应场景 | 先查受影响的页面、主题和视口。jsdom 无法验证真实排版 |

### 怎样判断还缺哪些测试

先从[使用说明](USAGE.md)或[协议](COMMUNICATION_PROTOCOL.md)找出用户应看到的结果，再检查已有测试的断言。即使分支覆盖率达到 100%，两个事件的先后顺序、重复次数和失败后保留的数据也可能没有验证。

| 要查的风险 | 改变什么 | 应当检查的结果 |
| --- | --- | --- |
| 正常操作与权限 | [发布影片](../packages/server/src/__tests__/unit/syncHandler.test.ts)时换成普通成员或旧请求 | 房主能发布，越权请求被拒绝，原片和字幕不变 |
| 临界值 | [分享邀请](../packages/server/src/__tests__/unit/p2pHandler.test.ts)传入 8 GiB，再多 1 字节 | 上限可邀请，超限整批拒绝，不建卡也不通知 |
| 重复与迟到 | [入房](../packages/client/src/features/room/__tests__/roomRequests.test.ts)重复提交，或超时重试后收到旧确认 | 只确认有效请求，旧回执不能替换新凭据或退出新场次 |
| 多个故障叠加 | [成员缺少媒体数据且心跳延迟](testing/online.md#离线网络专项)，分别先恢复媒体、先恢复心跳 | 只恢复一项时保持原倍速，两项恢复且进度可信后才加速追赶，全程不误暂停或跳转 |
| 并发与清理 | [确认清理暂存后](../packages/client/src/features/transfer/__tests__/temporaryFiles.test.ts)，删除前另一页已替换文件 | 保留新进度，只清理确认过且仍闲置的记录 |
| 写入失败与恢复 | [存储写入失败](../packages/server/src/__tests__/unit/storageWorker.test.ts)，先让探测失败再成功 | 失败期间拒绝写入，恢复后可以再写，不会自动重放失败的操作 |

优先补**结果错了，现有测试却仍会通过**的情况。修缺陷时先让用例在旧实现上因该错误失败，再验证修复后通过。难以判断断言是否有效时，可在独立副本里故意改错一处，检查失败原因。已有用例能拦住同一故障时，通常无需再加一条。见[回退验证与故障注入](research/reviews/2026-12-29-unit-tests.md#回退验证与故障注入)。

## 单测与覆盖率

[按模块找用例](#单测范围) · [操作约束](#操作约束) · [列出漏测分支](#列出漏测分支) · [只重测一个文件](#只重测一个文件) · [共享代码](#共享代码的覆盖率)

`pnpm test:unit` 运行前后端 Vitest 套件。其中也有小范围的集成测试，例如[管理登录](../packages/server/src/__tests__/unit/adminLogin.test.ts)会真的发出本地 HTTP 请求。[端到端回归](#浏览器与分组回归)另外启动服务与浏览器，核对用户操作后的跨端结果。

### 单测范围

客户端用例放在[所属模块的 `__tests__` 目录](decisions/README.md#客户端测试与样式目录)，例如 [PlaybackClock.test.ts](../packages/client/src/features/player/playback/__tests__/PlaybackClock.test.ts)。用 `describe` 和 `it` 写清触发条件与应有结果，清单直接读取标题。普通用例无需另写映射。新增跨端事件或 Worker 时，用 `--list` 核对两端，确有漏选再补[跨模块关系](../scripts/test-selection.mts)和[选测用例](../scripts/test-selection.test.mts)。迁移后运行 `pnpm --dir packages/client exec vitest list --filesOnly` 核对发现的文件，按文件名选跑的命令保持不变。

纯逻辑优先用 Node。客户端在文件首行加 `// @vitest-environment node` 即可进入 `--logic` 组。服务端默认都是 Node，只把无需数据库、HTTP 或独立线程的快速文件加入[选择脚本](../scripts/test-selection.mts)的 `logic`。依赖页面、FileReader 或存储事件的测试用 jsdom。用可控时钟、受控回执和小分片验证超时、乱序与边界。涉及[异步媒体事件](research/reviews/2026-12-29-unit-tests.md#媒体事件与假时钟)时，给事件队列执行机会，再检查用户看到的按钮和数值。真实解码、浏览器存储、跨页锁和 WebRTC 互通按[场景验收](#场景验收)另测。

| 从哪里找相近的单测 | 适合在这里验证 |
| --- | --- |
| [共享规则](../packages/server/src/__tests__/unit/sharedRules.test.ts)、[房间媒体](../packages/server/src/__tests__/unit/media.test.ts)、[跟随策略](../packages/client/src/features/player/playback/__tests__/FollowPolicy.test.ts)、[纠偏](../packages/client/src/features/player/playback/__tests__/syncPolicy.test.ts) | 影片身份、临时暂停、重连、移交、时间偏差 |
| [房间页面](../packages/client/src/pages/__tests__/RoomPage.test.tsx)、[选片卡](../packages/client/src/features/player/__tests__/SourcePicker.test.tsx)、[字幕上传](../packages/client/src/features/subtitle/__tests__/useSubtitle.test.tsx) | 取消、过期回执、角色变化、换片后停止发送旧字幕 |
| [原生播放](../packages/client/src/features/player/playback/__tests__/PlaybackController.test.ts)、[YouTube](../packages/client/src/features/player/youtube/__tests__/YouTubePlayback.test.ts)、[播放器控件](../packages/client/src/features/player/__tests__/VideoStage.test.tsx) | 换址、跳转和倍速恢复，全屏、画中画及投屏订阅释放 |
| [影片摘要](../packages/client/src/features/player/__tests__/videoIdentity.test.ts)、[文件切换](../packages/client/src/features/player/__tests__/useFileHandler.test.ts)、[导出](../packages/client/src/utils/__tests__/fileHelpers.test.ts)、[断点读写](../packages/client/src/features/transfer/__tests__/indexedStorage.test.ts) | 末尾分片、迟到缓存、写入失败、回滚和文件完整性 |
| [入房与接管](../packages/server/src/__tests__/unit/authHandler.test.ts)、[传输会话](../packages/client/src/features/transfer/__tests__/TransferSession.test.ts)、[通道选择](../packages/client/src/features/transfer/__tests__/DirectConnection.test.ts)、[直传处理器](../packages/server/src/__tests__/unit/p2pHandler.test.ts) | 排队、信令方向、协商失败和超时释放 |
| [会话状态](../packages/client/src/stores/__tests__/useAppStore.test.ts)、[本地存储](../packages/client/src/utils/__tests__/storage.test.ts)、[选片](../packages/server/src/__tests__/unit/sourceHandler.test.ts)、[维护接口](../packages/server/src/__tests__/unit/app.test.ts) | 旧场次通知、缓存删除失败、限流与恢复 |
| [外观和候场](../packages/client/src/components/ui/__tests__/Appearance.test.tsx)、[聊天与推荐](../packages/client/src/features/chat/__tests__/ChatPanel.test.tsx)、[成员操作](../packages/client/src/features/room/__tests__/RoomPanel.test.tsx) | 后台停止绘制、换房时取消旧封面、房主权限变化后重新确认 |
| [管理接口](../packages/server/src/__tests__/unit/adminLogin.test.ts)、[登录与查询](../packages/client/src/features/admin/__tests__/AdminPage.test.tsx)、[管理详情](../packages/client/src/features/admin/__tests__/Details.test.tsx)、[诊断](../packages/server/src/__tests__/unit/admin.test.ts) | 关房冲突、回执丢失后按操作号核对、停滞与缺报 |

[存储消息](../packages/server/src/__tests__/unit/storageWorker.test.ts)用内存 SQLite 在进程内检查消息分派，[Journal](../packages/server/src/__tests__/unit/journal.test.ts)另测跨线程通信。主线程报告看不到的执行记录，需对照[实际测试结果](research/reviews/2026-12-29-unit-tests.md#反馈到期与存储回滚)。

### 操作约束

新增状态时，先检查已经打开的面板和等待确认的请求。逐项改变[选片授权](../packages/client/src/features/player/__tests__/localMedia.test.ts)，旧选择应无法发布。[分享名单](../packages/client/src/features/transfer/SharePicker.tsx)中失去资格再恢复的人不应自动勾选，其他合格成员仍保留勾选。

`pnpm lint` 能检查类型和[关键事件的发送位置](../scripts/check-doc-links.mts)，无法证明每次发送都有权限。单独验证行为可运行 `pnpm test localMedia.test.ts ShareCard.test.tsx RoomPage.test.tsx`。

### 列出漏测分支

先查同一提交的 [Verify](#github-actions) 结果。源码、测试或依赖有变且没有对应报告时，选 `unit` 刷新。下载 `coverage-<提交哈希>` 解压后可直接看 `gaps.txt`，或在相同版本的仓库根目录查询其中的 JSON。

```sh
pnpm test:gaps client.json server.json
pnpm test:gaps client.json --file indexedSink.ts
```

省略报告路径时，`pnpm test:gaps` 读取本机已有的 `packages/{client,server}/node_modules/.cache/coverage/coverage-final.json`。默认只统计各包自己的源码，[共享代码单独测量](#共享代码的覆盖率)。语句、分支、函数和行覆盖率各自至少 70%。`pnpm test:unit` 和本地 `pnpm verify` 不刷新覆盖率报告。

**分支覆盖率 = 至少执行过一次的分支数 ÷ 报告中的分支总数。** 同一个判断即使执行了一百次，如果条件始终成立，也只覆盖了 `if` 的两条路之一。只读代码和测试文件可以找到判断位置，实际走了哪条路要看测试运行记录。

| 命令 | 输出 |
| --- | --- |
| `pnpm test:gaps` | 分包显示覆盖率，按未命中分支数从多到少列出文件。分支行号去重，未调用函数单独列出。 |
| `pnpm test:gaps --file indexedSink.ts` | 按路径片段筛选，逐条显示文件、行、列和分支类型。也可用 `--file features/transfer/` 查整个目录。 |
| `pnpm test:gaps --all` | 展开全部缺口，同一行的多个分支分别列出。 |
| `pnpm test:gaps --min-branches 80` | 按报告分别检查分支覆盖率，低于 80% 时返回失败。可与 `--file` 组合，只统计匹配范围。不会改动 CI 门槛。 |
| `pnpm test:gaps packages/client/node_modules/.cache/coverage/coverage-final.json` | 只读指定的报告。仅生成一个包的报告时用这种方式，省去对另一份报告的依赖。 |

#### 怎样从输出找到该补的测试

先查现有单测和浏览器用例是否已经验证了这个结果，再决定是否补测。下列例子保留当时的输出，后续加入测试后重跑，结果会变化。

**已有浏览器测试。** 一次复核中，`pnpm test:gaps --file temporaryFiles.ts` 列出了[删除前复查断点索引](../packages/client/src/features/transfer/temporaryFiles.ts)的分支。扫描时文件没有索引，删除前索引又恢复了，原文件必须保留。[浏览器用例](../e2e/specs/resume-cleanup.spec.ts)已核对跳过的文件数和保留的字节数。用 `pnpm test:e2e resume-cleanup.spec.ts --grep '恢复索引后仍受保护'` 复测。[单测](../packages/client/src/features/transfer/__tests__/temporaryFiles.test.ts)另外验证了读不到清单时不得删除。

**值得补单测。** 以下是另一个文件补测前的真实输出。列出的条件表示测试缺少的那一侧。

```text
packages/client/src/features/transfer/indexedSink.ts:22:7  三元表达式假值分支
packages/client/src/features/transfer/indexedSink.ts:52:3  if 成立
```

[临时存储代码](../packages/client/src/features/transfer/indexedSink.ts)第 52 行第 3 列是 `if (!factory.databases)`。「if 成立」表示**条件成立时的逻辑还没测到**。这里的感叹号表示取反，所以要模拟浏览器缺少数据库枚举接口的情况。第 22 行则是从本地标记找回传输的备用路径。

[新增单测](../packages/client/src/features/transfer/__tests__/indexedStorage.test.ts)验证缺少该接口时仍能找到临时传输，清理后数据库和标记都消失，其他记录保留。当时只运行这个测试文件，第 52 行的结果如下。

| 测试范围 | 条件成立，缺少接口 | 条件不成立，有接口 | `test:gaps` 如何显示 |
| --- | ---: | ---: | --- |
| 原有 5 项 | 0 次 | 1 次 | 列出第 52 行的「if 成立」 |
| 加上新用例，共 6 项 | 1 次 | 1 次 | 两侧都已命中，第 52 行消失 |

Vitest 用 V8 记录执行情况并映射回源码。[查询脚本](../scripts/coverage-gaps.mts)把 JSON 中同一编号的 `branchMap`（类型和位置）与 `b`（执行次数）配对。上表的两次计数分别是 `[0, 1]` 和 `[1, 1]`。只有正数算命中。没有显式 `else` 时，缺少的另一侧也可以标在 `if` 所在行。「逻辑表达式第 2 项」表示从未执行到该项。例如 `a && b` 中，若 `a` 一直为假，就不会求值 `b`。

#### 只重测一个文件

下面只运行一个测试文件，只统计一个源码文件，结果写到独立目录，不覆盖全量报告。

```sh
pnpm --filter @local-party/client exec vitest run indexedStorage.test.ts --coverage \
  --coverage.include=src/features/transfer/indexedSink.ts \
  --coverage.reportsDirectory=node_modules/.cache/coverage-indexed
pnpm test:gaps packages/client/node_modules/.cache/coverage-indexed/coverage-final.json --all
```

上例中，原有 5 项命中 15/20，加到 6 项后命中 17/20。其他测试文件也可能执行同一段代码。判断全仓还缺哪些分支时，用完整报告。`test:gaps --file` 只筛选已有结果，不改变运行过的测试范围。

#### 报告时效与断言质量

报告内的源码被删除或修改时间晚于报告时，脚本会警告，指定下限时会失败。新增文件、改动测试或更新依赖可能不会触发警告，需重新测量。

在独立副本中故意写错上例的临时传输标记名后，原有 5 项仍通过，新增测试会因找不到传输而失败。这条断言可以发现备用路径失效。

#### 共享代码的覆盖率

共享规则在服务端的 Node 环境中直接测试。只统计共享规则用例命中的共享源码，可运行 `pnpm --filter @local-party/server exec vitest run sharedRules.test.ts --coverage --coverage.allowExternal --coverage.include="../shared/src/**/*.ts" --coverage.reportsDirectory=node_modules/.cache/coverage-shared`。再用 `pnpm test:gaps packages/server/node_modules/.cache/coverage-shared/coverage-final.json --all` 查缺口。两端都调用共享代码，例如 SRT 转换只在客户端发生。合并统计要核对两份报告的分支位置和次序，对相同分支取命中并集。

## 浏览器与分组回归

单测和覆盖率检查无需浏览器。首次跑 E2E 前执行 `pnpm test:install`。项目使用固定版本的完整 Chromium，无头运行，默认一个 worker，避免多人解码和性能采样互相干扰。服务端和客户端单独使用 4310、4311 端口，不占用开发房间。

多人场景请为每个成员创建独立的浏览器上下文。普通标签页会共享身份，可能触发连接替换。移动视口和触摸输入可用 Chromium 模拟，系统回收、真机权限和跨运营商直连需另测。

<details>
<summary>需要模拟同一出口或排查入房限额时查看测试代理配置</summary>

Playwright 的 Vite 代理仅在 `e2e` 模式为每个浏览器上下文分配独立测试地址，以免不同用例共用建房、入房额度。后台和房间连接都用 `LP_TRUSTED_PROXY=127.0.0.1`，测试代理在 `/api/admin/` 和 `/socket.io/` 覆盖来源头。要复测同一出口的限制，参照[移除回归](../e2e/specs/kick-ban.spec.ts)给相关页面设置 `x-e2e-network: shared`。生产服务不读取这个测试头。

</details>

### 验证分组

日常仅选受影响的浏览器场景，包含全部单测或全量浏览器回归的命令交给 CI。`pnpm verify` 系列命令末尾加 `--list` 可以先看执行步骤、单测范围和浏览器清单，不会启动服务。只看浏览器清单用 `pnpm test:e2e --list`。

| 需要的范围 | 命令 | 实际成本 |
| --- | --- | --- |
| 单个浏览器场景 | `pnpm test:e2e p2p-network.spec.ts --grep 'UDP slow'` | 启动测试服务和 Chromium，按文件和标题筛选。可加 `--ui` 或 `--repeat-each=3` |
| 一组边界条件 | `pnpm verify edge resume` | 相关单测和短流程。可换成 `storage`、`network`、`room`、`bilibili`，省略组名跑全部边界组 |
| 在线片源 | `pnpm verify bilibili` | 相关单测和排除 YouTube 的[离线浏览器回归](testing/online.md#离线网络专项) |
| 快速浏览器组与全部单测（CI） | `pnpm verify quick` | 静态检查、全部单测和 `@quick` 的[断线](../e2e/specs/room-session.spec.ts)、[跟播](../e2e/specs/lifecycle.spec.ts)、[直传](../e2e/specs/p2p.spec.ts)、[关房](../e2e/specs/admin.spec.ts) |
| 发布前 | `pnpm verify release` | 静态检查、播放和字幕及服务端同步单测、`@release` 浏览器回归、生产构建与冒烟 |
| 完整验收 | [GitHub Actions 的 Verify](#github-actions) | 浏览器分七组并行执行，各组内部串行。另有单测覆盖率、构建和冒烟等检查 |
| 串行全量清单（CI） | `pnpm verify full --list` | 查看静态检查、全部单测、串行执行全部默认浏览器用例、生产构建和冒烟。通常只需复现 CI 失败的用例 |

**长耗时和大文件分开选。** `pnpm verify edge resume --slow` 追加真实中断续传。其他组的 `--slow` 覆盖实际超时、网络恢复或排队，具体看[分组定义](../scripts/verification.mts)。`pnpm verify full --large` 另加四条 GiB 级用例，预留至少 20 GiB 磁盘。`edge`、`edge resume`、`edge storage` 也支持 `--large`，与 `--slow` 独立。

`pnpm verify full` 的串行计划与 [CI 的 full](#github-actions) 范围不同，前者不含覆盖率采集、容器冒烟、GiB 级样片、性能压测或真实在线平台。

## 场景验收

| 要复测的功能 | 从这里开始 |
| --- | --- |
| 房间与互动 | [入房与中断恢复](#房间状态与中断恢复) · [聊天选集](#聊天选集) · [选片与待播](#选片与待播) |
| 播放与弱网 | [跟随与字幕](#播放与字幕) · [受限网络和移动控制](#受限网络和移动控制) · [在线片源和竖屏](testing/online.md) |
| 文件直传 | [P2P 快速检查](#p2p-快速检查) · [定位传输故障](testing/transfer.md#按进度定位故障) · [断点续传](testing/transfer.md#断点续传) · [受控丢包](testing/transfer.md#本地-udp-网络回归) |
| 界面与设备 | [建房到开播](#从建房到开播的验收) · [读屏与键盘](#读屏与键盘复核) · [真机与站外验收](#真机与站外验收) |
| 后台与数据 | [管理与存储](#管理与存储回归) · [本地后台调试](#本地后台调试) · [服务端日志](#服务端日志) |

### 房间状态与中断恢复

对应[需求 0012 的操作组合](proposals/0012-room-consistency.md#验收)。先按改动选择单测，需要观察多个浏览器之间的状态时再跑端到端用例。

- 客户端执行 `pnpm test RoomPage.test.tsx SourcePicker.test.tsx UpNext.test.tsx localMedia.test.ts useFileHandler.test.ts verifyVideoFrame.test.ts VideoActions.test.tsx ShareCard.test.tsx useP2PManager.test.ts`。模拟选择器迟回、首帧不足、取消、旧回执和同一批次内交接又归还。在[房间页面回归](../packages/client/src/pages/__tests__/RoomPage.test.tsx)中交换链接识别、在线提交和本地首帧的先后顺序，核对只发送一笔写入。另测核对首片未送达后再次重连或直接改选、同连接重入及接任者保留新片时原房主回房。
- 服务端执行 `pnpm test authHandler.test.ts syncHandler.test.ts sourceHandler.test.ts`。控制时钟跑保护期到期前后 1 毫秒和确认超时，核对签收顺序、权限、版本和字幕正文。真实一分钟保护期另跑 `pnpm test:e2e screening-transfer.spec.ts -g '双人房手机房主断线超时'`。

**双端检查。** 运行 [`pnpm test:e2e room-recovery.spec.ts`](../e2e/specs/room-recovery.spec.ts)。用真实文件和独立浏览器上下文检查另一端的影片、字幕、位置、邀请和发送次数。分别在发送前断开、服务端已换片后截断下行、仅丢弃一条媒体广播。最后一种应只补读一次，原连接保持可用。另测首片广播延迟、资格短暂失效、接任后断线保留未另存的直传副本。

[会话](../e2e/specs/room-session.spec.ts) 在 WebSocket 升级后分别推迟预确认、最终回执 8.45 秒，核对首页缓存、重试和对端人数。另在落盘后截断最终确认，检查恢复后只保留一个席位。还覆盖两轮主动离开、存储不可读／不可写／不可删除、配额耗尽。密码房邀请只在 fragment 携带凭据。

**人数与身份。** 总数含房主，第七人可加入，第八人被拒，空位可重入。建房、邀请失效后改密、从首页/链接加入、修改昵称、手动离开、短断后恢复、60 秒到期移交和手动移交归还。同名成员改名后，等房主和改名者都看到新昵称、本人编辑框关闭，再刷新检查编号和旧消息的归属。[邀请与回房](../e2e/specs/auth-security.spec.ts)从首页粘贴同号旧场链接，核对普通与免密邀请均被拒，手机按新邀请入房再回房仍显示同一场次编号与昵称。[迟到的确认](../packages/client/src/features/room/__tests__/roomRequests.test.ts)不得影响同号新场。

**真机复测。** 在原影片播放时选择一部较大的本地视频，分别测试取消、从后台切回和成功换片。检查原片、进度、分享和保存入口。单独记录手机能否在播放原片时解码候选首帧，浏览器模拟视口不能验证设备解码器与内存上限。

### 聊天选集

- [共享解析](../packages/server/src/__tests__/unit/sharedRules.test.ts)与[来源测试](../packages/server/src/__tests__/unit/sourceHandler.test.ts)检查嵌套标题、多链接、短码、跳转目标和分 P。检查 HEAD 不带分享参数、不跟跳，再次识别不能使用旧候选。
- [服务端聊天测试](../packages/server/src/__tests__/unit/syncHandler.test.ts)同一场内七人重复发长短链，预期一次展开、一次详情、七条消息。还覆盖限流、缺密钥、重复重试、清聊、历史淘汰与关房后的迟到结果。
- [浏览器回归](../e2e/specs/online-video.chat.spec.ts)对照房主与成员卡片，检查推荐不创建播放器、可见卡片默认自动加载封面、隐藏聊天不请求图片、不发送来源页、坏图可关闭、刷新保留本机偏好、当前片和待播去重、换片失败保留进度。用同一房间连续切换 13 种窗口，断言输入框和操作可见、按钮至少 44 × 44、卡片不溢出、私有候选只识别一次。真机另测软键盘、读屏、放大字号和跨设备访问。
- [聊天确认与去重](../packages/server/src/__tests__/unit/syncHandler.test.ts)覆盖消息滚出可见历史后重试。浏览器[百条聊天回归](../e2e/specs/performance.spec.ts)在浏览器预置 99 条历史消息，真实发送第 100 条并等待输入框清空，核对消息总数、输入时的渲染开销和切换布局后的滚动位置。这样准备历史记录不会触发成员限频。

运行 `pnpm test:e2e online-video --grep '聊天选集|YouTube 聊天分享|YouTube 移动端|YouTube 慢加载'`。从聊天发送合集推荐，检查候场和播放中的舞台尺寸、重复标题、按集筛选、换片取消与连播确认。另用手机成员向电脑房主推荐 YouTube 单片，核对加入待播、加载、开启跟随和打开另一张推荐的目录，检查后来消息不会挤走选集列表。短屏除检查 iframe 尺寸外，还要确认播放区和状态栏完整可见。常规回归使用受控平台响应。

复测短链与推荐可运行 `pnpm test:e2e online-video --grep '三条分享|私有候选|推荐失败|仅发文字|隐藏聊天|切换横竖屏'`。两条哔哩哔哩 App 文案使用模拟短码，YouTube 使用固定 ID 和受控的 Data API 响应。对照[样本与真机清单](proposals/0004-video-sharing.md#验收与留档)。

<details>
<summary>历史实测 · 聊天选集时的画面尺寸与解码</summary>

2026-12-13 在本机 Chrome 用一条真实 B 站分享复测，目录共 47 集，默认第 2 集。视频解码为 1280 × 720，播放中打开选集前后视频区域均为 984 × 717，解码帧数由 35 增至 61。手机与平板为浏览器模拟视口。YouTube 平台实测见[点播记录](testing/online.md#youtube-点播)。

</details>

### 选片与待播

选片见 [链接与换片](../e2e/specs/online-video.picker.spec.ts)、[过时回复](../packages/client/src/features/player/__tests__/SourcePicker.test.tsx) 和 [本地拖放](../e2e/specs/room-interaction.spec.ts)。验证粘贴到房间会识别，粘贴到聊天只保留草稿，取消预览或拒绝替换不会中断原片。常规回归使用受控的平台响应、封面和 MP4。

运行 `pnpm test SourcePicker.test.tsx localMedia.test.ts SeriesBanner.test.tsx UpNext.test.tsx`，检查首帧或识别结果迟到时的发布权限、同一片尾的连播确认和待播提示。成员操作、聊天推荐、选片或直传确认尚未结束时，片尾询问不应抢占当前操作。

运行 `pnpm test:e2e --grep '首片发布晚到|待播|P1-07 目标文件' --workers=1` 可集中复测选片和恢复入口。[手机回归](../e2e/specs/mobile-layout.spec.ts)先拦住首片发布，打开换片面板并输入后再放行，核对输入和焦点。[待播回归](../e2e/specs/online-video.picker.spec.ts)覆盖推荐和加入待播不申请房主候选、双端分享与字幕保留、置顶和分集重识别、片尾稍后再说、本地换片及在线失败保留列表。[直传回归](../e2e/specs/p2p.spec.ts)在指定文件写入后切断完成确认，重连后从卡片打开已校验的文件，检查双方恢复可播放。

用 `pnpm test:e2e room-recovery.spec.ts --grep '原页重连保留本地待播'` 单独复测[双端待播与移交](../e2e/specs/room-recovery.spec.ts)。房主打开待播列表后断线，确认面板应关闭。原页回房后还能看到原文件。移交时新房主看不到这份列表，归还后原房主再添加一部，应只看到新文件。[待播单测](../packages/client/src/features/player/__tests__/UpNext.test.tsx)另测识别途中重新入房，旧响应不能触发换片或关闭重开的列表。

用 `pnpm test:e2e --grep '长分 P|合集连播从|管理页窄屏筛选|管理员确认关房' --workers=1` 复测选择控件。[选集与倍速](../e2e/specs/online-video.series.spec.ts)覆盖 164 个分 P 的当前项定位、键盘选择、筛选后切换屏幕尺寸、清空与取消、从指定 P 连播、平板全屏以及片尾打开倍速菜单时继续切集。[管理页](../e2e/specs/admin.spec.ts)覆盖即时筛选、提交和重置查询、关房前必选原因与 Esc 只收起当前菜单。

### 播放与字幕

- **控制与手势。** 拖动中两端保持播放，松手仅跳转一次，取消拖动或失焦不跳转。暂停时点选、方向键长按与反向微调、[触屏拖动](testing/online.md#触屏拖动进度条)要核对最终位置和指令数。触屏单点只收放控件，中央双击切换播放。鼠标中央双击切全屏，两侧双击跳过。
- **播放状态。** 成员可临时暂停并恢复跟随。快速播放、暂停产生迟到事件或中止播放 Promise 时，不能误报临时暂停或播放受限。同名同大小的不同影片不跟随旧命令。换片、取消和恢复后旧 Worker 不回写。
- **字幕。** 晚加入和重连要取得当前字幕，换片清除旧字幕，个人开关互不影响。导入 ASS 后检查晚加入者实际显示的文本、时间、换行与对齐。
- [字幕](../e2e/specs/subtitle.spec.ts)从房主上传入口验证 WebVTT 首句误入文件头时能提示行号。房主、在场成员、晚加入者的原生轨道都应保留原文件名、两句对白和时间。

### 受限网络和移动控制

先区分变慢的是哪条链路。媒体、房间心跳和文件直传可以独立出问题，聊天正常也不能证明视频可播或直连可用。

- **媒体与心跳。** [离线网络专项](testing/online.md#离线网络专项)先交换两种恢复顺序。需要核对缓存耗尽时的真实播放表现，再做[本机限速实验](research/playback/2026-12-31-bilibili/weak-network.md#只让成员的媒体供给变慢)。
- **文件直传。** [本地 UDP 回归](testing/transfer.md#本地-udp-网络回归)可分别控制丢包方向、候选到达和恢复时机。写入慢与网络不通的判据见[传输详情](testing/transfer.md#按进度定位故障)。
- `pnpm test:e2e --grep '大字幕只广播|手机房主能通过字幕|暂停后手机入房'` 验证 5,000 句 WebVTT 的分块、晚加入、字幕开关下的可见高度、触屏唤醒和横屏补加载。额外用真实 iOS、Android 和 iPadOS 验证系统全屏、软键盘、后台与旋转。
- `pnpm test:e2e --grep '房间先收到成功卡|IndexedDB 慢速' --workers=1` 分别延迟实际 WebRTC 传输的房间确认、模拟 128 kbps 分片到达间隔并写入真实 IndexedDB。传输单测还覆盖 30 秒后的过期确认。
- 低带宽验收时，限制七人房业务服务器的**总出口**为 1 Mbps。先发布接近上限的字幕，再让六人同时加入。匹配后分别在上传和分发过程中暂停，记录最后一位成员收到指令的耗时。区分按钮到事件发出的时间、业务网络耗时和媒体缓冲时间。

### P2P 快速检查

本地 P2P 卡在建立连接时，先用[同页直连用例](../e2e/specs/transfer-limits.spec.ts)做对照。它不经过房间信令，也不依赖外部 STUN。第一条通过就按原配置复测目标场景，超时再跑第二条。

```sh
pnpm test:e2e --grep 'P2P 协商 16384 B' --workers=1 --timeout=10000
P2P_ALL_INTERFACES=1 pnpm test:e2e --grep 'P2P 协商 16384 B' --workers=1 --timeout=10000
```

第一条超时、第二条通过时，在原测试命令前加 `P2P_ALL_INTERFACES=1` 复测，例如 `P2P_ALL_INTERFACES=1 pnpm verify edge network`。两条都失败或传输开始后才报错时，保留日志继续排查。10 秒超时仅用于快速检查。

2026-12-12 在启用代理隧道的 Mac 上复测，禁用 Chromium 代理后仍超时。分别限制直连接口时，`utun` 失败，`en0` 成功。该开关通过虚拟媒体设备和测试许可让 ICE 尝试其他接口，应用不请求麦克风或摄像头，传输、写入和校验仍为真实过程。仅限隔离的本地测试（含大文件、组合负载和开场专项），CI 和部署保留默认设置。

[文件直传与暂存](testing/transfer.md#文件完整性与大文件)覆盖正常收发、断线恢复、写入失败、导出校验和回收。用 `pnpm test:e2e --grep P2P --list` 找到相关场景，再按文件和标题复测。

### 从建房到开播的验收

[提案 0011](proposals/0011-screening-interaction.md#验收) · [界面规范](DESIGN.md) · [19 种窗口与改名对照](research/reviews/2026-12-19-screening/README.md#正式客户端复测)

集中跑开播流程用 `pnpm test:e2e screening- --workers=1`，包含真实直传。下方清单还列有其他文件的配套用例，按链接单跑或用 [CI](#github-actions) 做完整验收。生产构建后按[复测入口](research/reviews/2026-12-19-screening/README.md#复测入口)检查 76 个页面状态，配合[截图与无障碍扫描](#读屏与键盘复核)复核明暗主题、邀请、已放片、分享面板和接收卡。性能测量单独跑，避开并行浏览器与构建。

<details>
<summary>逐项验收清单 · 首页、邀请、候场、选片、移交、播放与直传</summary>

| 正式客户端入口 | 重点复核 |
| --- | --- |
| [首页与主题](../e2e/specs/screening-entry.spec.ts) | 旧标签页即使存有山林，默认也只请求当前主题的一张图。检查日月开关、刷新、进房、恢复跟随系统和关闭动效。触屏首次切换延迟返回夜景，旧图保留到新图就绪，结束只留一张图。 |
| [日月开关](../e2e/specs/cinema.spec.ts) | 暮色停住后继续拖动并折返。三层共用同一画框，灯室不动，同一位置的透明度和近鸥缩放、位移一致。回到白天后近鸥恢复原有大小，入夜后撤下。手机横竖屏、竖持平板上下布局时，开关完整可见，外观面板避开候场画面。 |
| [候场变化](../e2e/specs/screening-entry.spec.ts) | 晴海连点检查余光共存、上限和回收。独处、结伴、末位离开时切换日夜，核对问句和全部近景鸥，包括独立装饰鸟。夜场检查底图对齐、像素变化、停帧与唤醒。触屏点按上方时光束应转向。 |
| [静置与唤醒](../e2e/specs/screening-handoff.spec.ts) | 静置后动画暂停，昵称交互可续播，密码不参与。朋友加入，问句为「一起」让位，选片按钮不动，夜场在原画布继续绘制，末位离开复原。极短屏入房核对原位淡入和打断。外观、减少动效与强制颜色仍可操作。[播放器单测](../packages/client/src/features/player/__tests__/VideoStage.test.tsx)复核跨午夜、后台恢复与待确认席位。 |
| [邀请与草稿](../e2e/specs/screening-entry.spec.ts) | 窄屏和横屏点邀请直接复制纯网址，检查无弹窗、顶栏反馈和剪贴板受限时的手动复制框。独立访客进入同场。核对草稿不变、网址原样显示、免密链接拦截和旧场次失效。另查[剪贴板授权迟到](../packages/client/src/features/room/__tests__/RoomInviteButton.test.tsx)时免密链接过期、[拖入多份或空文件](../e2e/specs/room-interaction.spec.ts)时保留地址。 |
| [候场跟手](../e2e/specs/screening-entry.spec.ts) | 在 390 × 844 的 Chromium 触摸视口按住夜空上方，下划，第二个会话用长昵称加入，再向上划。采样光束角度，检查姓名避开月亮、原画布仍在、手势未取消、选片入口可用。[手势单测](../packages/client/src/features/room/__tests__/landscapeInput.test.ts)另查按住、松手和进房续接。 |
| [一到七人候场](../e2e/specs/screening-entry.spec.ts) | 七个独立会话逐一确认。关闭动效，晴海逐人核对近远鸥。独处、满员、第一位朋友先离开、恢复独处时切换日夜，比较夜晚船灯实际绘制的像素，确认独处构图可恢复。开启动效后逐景用鼠标悬停唤醒。[到场单测](../packages/client/src/features/room/__tests__/useArrivals.test.ts)覆盖待确认、重复连接和提示消失。[进度单测](../packages/client/src/features/room/__tests__/companyMotion.test.ts)覆盖同批到达、折返和静置收尾。帧间隔按[生产对照](PERFORMANCE.md#七人候场与指针跟随)复测。 |
| [私下选片](../e2e/specs/screening-picker.spec.ts) | 校验只发生在对应草稿，迟到权限不能抢回焦点。失败、长标题和坏封面保留取消与恢复入口。320 × 270 仍可填写链接、读到聊天草稿、核对本地文件。已放片时往返横竖屏并模拟键盘收起，换片焦点仍在可视区。 |
| [到场、改名与移交](../e2e/specs/screening-members.spec.ts) | 夜场切回晴海，第一位朋友的海鸥飞近后再让两位朋友连续进入，原伙伴不消失，远处各多一只小鸥，欢迎语原位合并成两人。检查手机迎客提示的落点与退场、确认后的行位移和最终房主顺序。窄栏中文组词、长昵称、出错、取消和移交均可见，切换标签、侧栏或重连不重播。[保存昵称](../packages/client/src/features/room/__tests__/RoomPanel.test.tsx)后在按钮挂载时归还焦点，用户已转到聊天框时保留输入焦点。 |
| [聊天与推荐](../e2e/specs/screening-chat.spec.ts) | 旧消息、重复推荐与隐藏封面不触发误导动画。双方按同一集判断，换片在原卡确认。鼠标和触屏连点取消清聊，检查暂停、草稿、焦点及回车重开。[单测](../packages/client/src/components/ui/__tests__/overlayMotion.test.ts)另查异步关闭和其他位置的操作。 |
| [封面与首帧](../e2e/specs/screening-chat.spec.ts) | 两端等待飞行完成。封面抵达后、首帧前开启减少动效，检查投影立即清除。中途检查封面仍可见，点播放立即撤下。阻塞视频响应时保留暗封面，放行后核对揭幕和副本清理。 |
| [待播与片尾](../e2e/specs/screening-queue.spec.ts) | 新增回弹，置顶、删除不回弹。可播放数和分享定位反馈能结束，减少动效仍可定位。同名分集置顶保留焦点，列表独立滚动。删除末项返回入口。连播优先，稍后再说保留待播。 |
| [播放器换集](../e2e/specs/screening-player.spec.ts) | 阻塞下一集响应，保留画面与时间，标题和来源已交替。放行后临时画布回收，进度恢复可用。[本地首片回执](../e2e/specs/mobile-layout.spec.ts)在换片面板打开后才到时，草稿仍在，退出仍聚焦换片按钮。 |
| [手机播放](../e2e/specs/screening-player.spec.ts) | 触屏片名及分 P 不横滚，点详情并旋屏保留原片。连播中打开画面外控件，等三秒核对画面与控件分离、进度连续，见[平台局限](research/reviews/2026-12-20-mobile-video.md)。手机连播中移交，核对双方暂停位置、画面不清空、新房主继续播放。 |
| [房主触屏长按](../e2e/specs/video-controls.spec.ts) | 运行 `pnpm test:e2e video-controls.spec.ts online-video.series.spec.ts -g '触屏长按\|手机长按\|触屏中央双击'`。检查两端变速、松手恢复、成员权限和[片尾切集](../e2e/specs/online-video.series.spec.ts)。加速时断开房主连接，核对双方恢复原倍速，重连后迟到的松手不触发跳转，续播从冻结位置开始。另用手机竖屏和全屏检查长按菜单、滑动和后台切换。 |
| [播放控件](../e2e/specs/screening-player.spec.ts) | 默认模式等控制栏隐去，分别点进度条、分享标记和同排画面中央，只有最后一次暂停。减少动效下快进至片尾，换集后清除跳转提示。用[触屏双点](../e2e/specs/video-controls.spec.ts)和[延迟点击](../packages/client/src/features/player/__tests__/VideoStage.test.tsx)确认全屏切换不会误播。 |
| [可见性与焦点](../e2e/specs/mobile-safe-area.spec.ts) | 窄屏、全屏、等待和字幕重试保留操作。匹配原件和房主回房时，320 × 270 窗口的文件名区域完整可见，长文件名可聚焦并用方向键滚动。扩展到 1440 × 900 后，能完整显示时跳过该焦点。 |
| [直传](../e2e/specs/screening-transfer.spec.ts) | 核对长昵称、限制接收人操作、真实收发、原卡焦点和完成反馈次数。多路上传和断线另按[传输清单](testing/transfer.md)走查。 |

</details>

[控件视觉回归](../e2e/specs/screening-controls.spec.ts)将视频背景隔离，仅对照触屏播放和暂停按钮的[播放](../e2e/visual/screening-controls.spec.ts/play.png)及[暂停](../e2e/visual/screening-controls.spec.ts/pause.png)基准。还检查短暂插入的中心图标、原生事件、双语字幕与控件位置。刻意改动图标时，用 `pnpm test:e2e screening-controls.spec.ts --update-snapshots` 生成候选并人工看差异。Android Chrome、反馈问题的浏览器和 iOS Safari 需分机型确认横竖片全屏、系统返回、前后台切换、断网恢复和系统视频层是否拦截操作。

录屏用生产客户端开两个独立浏览器上下文，电脑 1280 × 800 和触屏 390 × 844 轮流做房主。各录一条从昵称输入到移交后继续播放的完整路径。原速看操作是否及时，慢放看画面中段、终点与清理。另让媒体请求晚于封面飞行结束，检查等候期间和揭幕后的画面。性能计时另开一轮，关闭录屏。

连播要从第一集片尾实际进入下一集。对第二集媒体响应另加 450 毫秒延迟，逐帧对照视频内容、时间与标题，检查旧画面只在新画面到达后消失。减速播放录屏方便发现闪黑，不能据此判断帧率。

### 读屏与键盘复核

`pnpm review:cinema` 从生产包创建真实四人房间、加载本地影片并拍摄双主题入口、候场、观影、分享、沉浸、手机及极短屏。可通过 `CINEMA_SCREENSHOTS` 指定输出目录、`CINEMA_VIDEO` 指定本地演示视频（默认工程的测试 MP4）。截图是实际浏览器结果，不作为跨系统像素比对门禁。

无障碍扫描使用单独的工具目录。按[性能探针](PERFORMANCE.md#2026-12-12-工程复测方法)创建临时目录 `$WORK`，执行 `npm install --prefix "$WORK/audit" --ignore-scripts --no-audit --no-save axe-core@4.14.1`。生产构建后运行 `AXE_PATH="$WORK/audit/node_modules/axe-core/axe.min.js" CINEMA_SCREENSHOTS="$WORK/screens" pnpm review:cinema`，保存截图、可访问树和 audit.json。按可见文字、读屏名称、层级、焦点顺序和关闭后返回位置复核。自动检查不能替代读屏器实听。

在两个独立浏览器上下文中建房和加入，用系统读屏器和键盘分别走一遍。与 `review:cinema` 输出的同名截图、可访问树和 axe 待判断项对照，记录系统、浏览器、读屏器和实际播报。

先跑 `pnpm test:e2e --grep 首页快捷建房`，在[平台样本](../e2e/specs/online-video.home.spec.ts)下核对长链、两种哔哩哔哩短链和 YouTube 的封面与标题。提交前只查询摘要，不创建房间、签发候选或请求播放。确认后只建房、发布一次，失败可在原房重试。再走以下流程。

1. 先在日场和夜场首页按标题导航，再进入候场。房间名应是一级标题，选片提示为二级标题。手机宽度下可听到品牌、房间人数和成员按钮中的人数。
2. 选片后依次聚焦换片和分享影片。播报名称包含可见文字。双人房用 Enter 直接邀请按钮上的对象。三人及以上用 Enter 打开面板，按 Tab 到达选择框和确认按钮，按 Escape 关闭，焦点回到触发按钮。短屏和减少动效模式也要能完成操作。
3. 点自己的名字直接编辑，Esc 退出后焦点回到名字。房主点「移交」在同一行确认，换片后旧确认失效。检查手机清聊和移除贴底，桌面居中，取消后焦点回到原按钮。
4. 暂停在同一位置发出邀请，拒绝后重发。卡片按接收者、时间和同秒顺序区分。用键盘打开合并标记时，播报的卡片应是屏幕滚到并获得焦点的那一笔，播放位置不变。接收者只有一处接受和拒绝入口。

### 真机与站外验收

**站外试发。** 先按[部署说明](DEPLOYMENT_GUIDE.md)检查初始 HTML 和封面。使用无密码空房，在微信、QQ 等目标客户端分别粘贴网址，微信菜单转发单列。记录客户端版本、是否仅有文字、标题、封面和接收方点击后的房号与场次。不得根据本地解析结果推断平台已经展示。密码房在本机单独验证保留片段可免密、去除片段可填密码，截图与报告不记录凭据。

**实机待验。** 移动布局重点检查触达范围、焦点、视口尺寸和操作结果。 两个人用桌面与手机互换房主，分别试无聊天、朋友推荐、先选片建房，再用长片观察打扰程度。iOS Safari、Android Chrome 和常用内置浏览器各记录系统及版本，核对中文键盘、安全区、长按粘贴、系统剪贴板与文件权限、首次出声、原生全屏、画中画、常亮和后台返回。用实际读屏器听焦点和状态，用两条网络核对同步、直传、切网与失败恢复。平台样本不能证明真实站点当天的播放授权和外链封面均可用。

### 管理与存储回归

#### 权限与数据一致性

- [登录保护](../packages/server/src/__tests__/unit/adminLogin.test.ts)覆盖禁用状态、来源检查、可信代理、并发、滚动失败窗口、IP 隔离、封禁到期与会话过期。
- [历史查询](../packages/server/src/__tests__/unit/history.test.ts)核对长场次跨页无重漏、全场统计、筛选与同毫秒排序。[管理快照](../packages/client/src/features/admin/__tests__/useAdminSnapshot.test.ts)验证本地日期边界、自动刷新、待确认操作、清理过期记录、隐藏标签和迟到响应。窄屏翻页用浏览器注入分页响应，检查页码、滚动位置与播放概况。
- [故障补写](../packages/server/src/__tests__/unit/journal.test.ts)用临时 SQLite 和可恢复写入错误复核同步投递失败、回执乱序、在途请求满额、Worker 退出、队满终态、补写再失败及在探测和多批提交中的并发停服。
- [服务端](../packages/server/src/__tests__/unit/admin.test.ts)覆盖独占、版本 1 和 2 原地升级保留旧事件与任务、版本不匹配、倍速与反馈过期时的房主进度、模拟时间清理、同号新场、同数量换人或重试、两笔传输加一笔排队时并发关房、停服后按编号查中断任务、写入失败及恢复。播放器和接收端分别用受控时钟验证缓冲、纠偏、补报和写入停滞的边界。
- [存储单测](../packages/server/src/__tests__/unit/recovery.test.ts)覆盖关房、权限、过期、原密钥恢复、历史统计保留和空房跳过重复保存。首次入房确认前重启，未决凭据只能恢复空席。用临时 SQLite 库单独延长索引中的期限，核对启动仍拒绝已过期的快照，并回滚同一事务对其他场次的清理。

#### 双端行为与服务重启

Playwright 用专用口令和内存库，不读取部署代理设置。下面的浏览器用例可直接运行。独立运行 `e2e/smoke/` 下的脚本前先执行 `pnpm build`。

- [管理页](../e2e/specs/admin.spec.ts)验证管理入口、登录后直达本场、实时和历史昵称查询、未登录拒绝、写操作来源、登录和退出、无观影连接、刷新和窄屏返回、断网禁用关房、关房响应丢失后只读查询、两端退出、其他标签页的回房入口清理与旧邀请失效。四个浏览器上下文先入房播放，模拟单个解码器等待，再打开管理页查异常与恢复。另以 132 MiB 影片在两人接收、一人排队时关房，核对四端退出、三笔取消和排队成员未被递补。
- 运行 `pnpm test:e2e --grep 'P2P 复制任务编号' --workers=1`。通过受控 UDP 完成传输，核对分享卡、实时检索、复制诊断、关房与历史复查的编号和原始地址。用[历史查询单测](../packages/server/src/__tests__/unit/history.test.ts)复查旧 12 位编号和长场次中超出首页的分享。
- [生产构建联动测试](../e2e/smoke/session-records.mts)可单独运行 `node e2e/smoke/session-records.mts`。查询最近五笔以外的任务，核对默认排序和失败原文。通过真实 Socket 建房和加入，验证重复入房确认与未确认退场，模拟配额不足与迟到的取消，重复提交关房，对照两端回执、实时页、历史与日志，核对场次及任务编号、失败原文、房号、昵称和凭据隔离。
- 执行[双端复测](../e2e/smoke/room-restart.mts) `node e2e/smoke/room-restart.mts` 检查正常停服、观众先回、凭据轮换、快照覆盖和备份隔离。加 `--size` 连续写入 1440 次并比较库大小，加 `--crash` 模拟进程被杀，加 `--browser` 用两页真实播放本地样片，等两端都完成跳转且进度向前推进再重启，检查重连暂停、倍速、位置及再次跟播。
- [生产恢复探针](../e2e/smoke/database.mts)在关房意图提交后直接结束子进程。重开原库后核对实际结束时间未知、操作未确认，再备份、恢复到新文件并重复核对。单独执行用 `pnpm build && node e2e/smoke/database.mts`。

### 本地后台调试

在有图形桌面的开发机上执行 `pnpm dev:admin`。[启动脚本](../scripts/dev-admin.mts) 用随机口令和内存 SQLite 启动真实后端，前端从 5174 起选择空闲端口，两端只监听 `127.0.0.1`。脚本通过[浏览器测试共用的登录流程](../e2e/fixtures/auth-helper.ts)提交口令。临时口令不会写入文件或输出到终端。普通开发和生产服务的登录规则不变。

1. 保持日常 `pnpm dev` 运行，另开终端执行 `pnpm dev:admin`。等待独立 Chromium 显示实时看板。用另一个浏览器打开终端中的管理地址，应仍需登录。
2. 从终端中的观影入口创建房间。确认调试看板能看到新房间，日常开发服务不受影响。修改前端样式，确认页面热更新且房间保留。
3. 修改后端源码，确认新窗口自动登录且旧房间与历史已清空。按 Ctrl+C 退出，确认调试端口释放。主动退出登录后，重新运行命令即可获得新会话。

### 服务端日志

- [日志回归](../packages/server/src/__tests__/unit/logger.test.ts)通过 Socket 处理器覆盖恢复与移交、拒绝原因、影片、跟随和分享状态，检查任务编号、诊断原文和字段白名单，确保凭据、心跳和测速不会输出。[片源回归](../packages/server/src/__tests__/unit/sourceHandler.test.ts)检查上游状态码、超时、合并换址及错误原文隔离。
- 轮转由 Docker 完成。用独立测试容器按[部署配置](DEPLOYMENT_GUIDE.md#配置级别和轮转)在根目录 `.env` 指定 `LOG_MAX_SIZE=20m` 和 `LOG_MAX_FILES=5`，再从启动 Compose 的进程注入 `LOG_MAX_SIZE=4k LOG_MAX_FILES=3`。用 `docker inspect --format '{{json .HostConfig.LogConfig}}' local-party` 核对实际值和压缩选项。反复建房和退房，日志总量超过单份大小时检查早期事件仍可查询，继续写入超过三份后检查旧事件被淘汰且最新事件仍可读取。测试期间不要在生产容器上修改阈值。

## 工程回归

[性能与压力](#生产与组合负载) · [生产与容器冒烟](#生产与容器冒烟) · [部署保护](#部署与页面更新) · [CI](#github-actions) · [静态检查](#静态检查与格式化) · [依赖维护](#依赖维护)

### 生产与组合负载

`pnpm perf --list` 只列任务。先执行 `pnpm build`，再选择下表中的命令。实际测量使用生产构建，避免与其他测试或构建争用 CPU。单次采样受设备与负载影响，按[性能基准](PERFORMANCE.md)保持环境、样片和取样窗口一致。

| 命令 | 目标 |
| --- | --- |
| `pnpm perf sync` | 双端播放同步和网络延迟 |
| `pnpm perf opening` | 本地、直传与在线片源开播 |
| `pnpm perf room` | 房间和聊天交互 |
| `pnpm perf screening` | 首页、候场、确认选片到首帧 |
| `pnpm perf combined` | 播放、直传与资源限制的组合负载 |

- **重复采样。** `PERF_REPEATS=5 PERF_OUTPUT=report.json pnpm perf room`。其他场景的筛选和计时见[复测方法](PERFORMANCE.md#2026-12-12-工程复测方法)。
- **组合压力。** 需 FFmpeg（libx264）。`PERF_COMBINED_OUTPUT=combined.json pnpm perf combined` 生成 1080p 和 4K H.264 样片，在播放、聊天和真实直传同时进行时测量。加 `PERF_STRESS_ALL=1` 追加 4K、516 MiB、CPU 降速和 HTTP 网络限制同时生效的场景。
- **只改变一个条件。** `PERF_TRANSFER_MATRIX=normal,network pnpm perf combined` 用同一档 1080p、132 MiB 样片对照常规环境和 HTTP 网络受限环境。把 `network` 换成 `cpu` 测 CPU 降速，换成 `dual` 测两人同时接收。设置此参数后只跑所选场景。
- **解读结果。** 对照[组合探针](../e2e/benchmarks/combined-load.mts)中的聊天延迟、帧间隔、丢帧、传输吞吐和暂存释放。失败先看 `failure` 与 `progress`。这里没有单独对 WebRTC 的 UDP 流量限速，不能据此判断公网带宽。见[组合负载实测](PERFORMANCE.md#实测组合负载生产构建完整-datachannel)。

#### 多人播放偏差

以下是[多人端到端回归](../e2e/specs/multiplayer.spec.ts)的同步判据。运行 `pnpm test:e2e multiplayer.spec.ts` 检查轮询与 WebSocket 实际数据、四方误选与重连、三方本地暂停及解码故障后接任。服务端和浏览器统一使用“可播放”汇总。

- 四档倍速都等两端播放、就绪、定位结束且偏差不超过 250 ms 后开始采样。同机两页按同一起点每 500 ms 采一次，1.75× 取 20 点，其他各取 5 点。直接比较两端实际播放位置，另存各自的采样时间。按[同步基准](../e2e/benchmarks/sync.mts)检查两端的媒体时钟都在推进，避免两端同时卡住却显示零偏差。时钟推进不足、偏差 P95 超过 250 ms、出现额外定位或定位计数丢失时，检查该用例 `test-results` 里的 `playback-drift.json`。
- 三人场景中，成员临时暂停时只停本机，恢复时须实际播放、结束定位并追到与房主相差不足 250 ms。失败时查看 `resync-drift.json` 中的暂停位置及两端采样，再核对页面上的跟随状态和解码异常后的房主移交。
- 房主播放中触发 `waiting` 且未定位、就绪度低于 3 时，将中断前的样本、两端状态、首次等待和成员首次定位时间写入 `buffering-*.json`。中断前偏差超限或成员提前定位仍报错。只有两端在 12 秒内恢复播放并回到 250 ms 内，才从第 2 秒重新采完整一轮。同档重采时再次缓冲即失败。详见[同步复测](PERFORMANCE.md#两人开播和跟随)。

### 生产与容器冒烟

`pnpm smoke --list` 只列任务。生产冒烟先运行 `pnpm build`，容器冒烟需本机已有相应镜像，省略标签时使用 `local`。

- `pnpm smoke production` 检查后端产物目录只有 `app.cjs`，用该文件和前端构建目录启动生产服务，验证根路径跳转、HTML 和 JS/CSS 的缓存、缺失资源 404、房间深链接、Socket 建房与加入、聊天确认和刷新恢复。从带场次的邀请页读取 PWA 清单，检查启动地址指向首页、独立窗口模式和三张图标的实际尺寸。[安卓安装与重新启动](research/reviews/2026-12-21-android-pwa.md#安卓真机待验)需另测。环境变量 `SMOKE_COMMIT` 可强制检查完整构建哈希与干净状态。
- **静态资源压缩。** [生产冒烟](../e2e/smoke/production.mts) 请求 gzip，按解压后的字节数判断。入口引用的 JS 和 CSS 达到 1,024 字节时应返回 gzip，更小的预加载脚本允许直接传输。[HTTP 测试](../packages/server/src/__tests__/unit/app.test.ts) 用含中文的 1,023 和 1,024 字节样本核对分界，另查只接受原文时的响应。
- `TAG=local docker compose build && pnpm smoke container local` 启动一个随机本机端口的临时容器，检查镜像健康状态、非 root 用户、应用目录只有 `app.cjs` 和 `public/`，验证外部请求无法查询房间数或排空、内部可以排空和恢复。随后对容器运行同一套页面和 Socket 冒烟，完成后删除测试容器。CI 用完整提交哈希替换 `local`。
- 容器测试用一次性口令验证登录，检查邀请封面可读，重建容器再查原卷恢复的房间峰值和在线人数，结束时清理该卷。另启无网络、根目录只读的测试容器，在限额 2 MiB 的临时文件系统内验证 SQLite 空间不足的分类、自动恢复和补写顺序。生产冒烟在独立临时目录跑[异常退出与备份恢复](../e2e/smoke/database.mts)。
- 系统 Chromium 可通过 `PLAYWRIGHT_CHROMIUM` 用于局部非 P2P 调试。质量门禁使用项目安装的完整 Chromium。禁止使用模拟 DataChannel 结果替代真实传输。

### 部署与页面更新

- [页面更新](../e2e/smoke/client-update.mts) 随生产和容器冒烟执行。在 320px 视口模拟旧入口脚本，验证稍后提醒、真实断线重连、昵称保留、手动刷新更新，以及已移除的房间分包返回 404 后刷新恢复。[状态单测](../packages/client/src/stores/__tests__/useAppStore.test.ts) 覆盖同版、离房和回滚。
- [生产慢加载](../e2e/smoke/delayed-offer.mts) 阻塞房间分包，观察邀请和清聊，再释放页面并拒绝。纳入本地 `pnpm smoke production`。
- 隔离发布检查用 [`bash e2e/smoke/deploy-guards.sh`](../e2e/smoke/deploy-guards.sh)，它使用本地 Git 克隆和 Docker 命令替身，验证拉取失败、本地改动、提交不符、手动快进、指定版本与本地领先等情形。模拟时钟测试截止前一秒、到期先快照、并发推送沿用截止时间、抢先建房、旧服务、构建和保存失败。手动强制用例显式指定 `ALLOW_ACTIVE_ROOMS=1`。安装了 `flock` 时也会验证旧任务持锁期间有新提交到达的情况。隔离检查不会切换真实服务。
- 用 `pnpm test:e2e room-maintenance` 验证[手机房间和首页接收公告、刷新、加入和取消](../e2e/specs/room-maintenance.spec.ts)。[倒计时单测](../packages/client/src/components/ui/__tests__/MaintenanceNotice.test.tsx)模拟后台唤醒和最后十秒。构建后用 `node e2e/smoke/room-restart.mts --browser` 验证双端播放中收到通知，到期排空、保存、重启，回房暂停并由房主继续播放。

### GitHub Actions

**日常改动跑相关单测，必要时补一小组 E2E，正常推送即可。** `master` 每次推送都做发布检查，每三次推送自动追加完整验证。大规模重构、跨端协议调整或更换测试环境时，如果要在本次发布前确认整套流程，可在最后一条提交消息中加 `[full ci]`。

补验前先核对提交哈希，已有同一提交的结果或在跑的任务就直接查看。需要单独验证远端分支时，在 **Actions → Verify → Run workflow** 选择分支和范围。只要全部单测和覆盖率选 `unit`，需要连同浏览器和冒烟一起验收选 `full`。两者都保留[覆盖率与 GAPS](#列出漏测分支)报告 7 天。

| 触发方式 | 完整验证 | 部署 |
| --- | --- | --- |
| 推送 `master` | 每三次或末条提交带 `[full ci]` 时执行 | 发布检查和当次要求的完整验证均通过后部署 |
| 推送 `work`，或创建、更新面向 `master` / `work` 的 PR | 执行 | 不触发 |
| 手动运行 Verify，选 `unit` | 只跑全部单测、覆盖率和 GAPS，不启动浏览器 | 不触发 |
| 手动运行 Verify，选 `full`（默认） | 执行 | 不触发 |
| 在 `master` 手动运行 Deploy | 不触发 | 先过发布检查 |
| 仅推送标签、其他分支且未触发 PR 事件，或本地运行测试 | 不触发 | 不触发 |

[主分支计数](../.github/workflows/verify-master.yml)按推送递增，重跑沿用原序号。主动触发不重置计数。同一 PR 更新时取消过期验证。发布检查与当次触发的完整验证并行，任一必跑检查失败、取消或超时都会阻止发布。见[从推送到上线](DEPLOYMENT_GUIDE.md#从推送到上线)。

- **发布失败。** [Deploy](../.github/workflows/deploy.yml) 校验生产构建提交号及干净工作区。用 `pnpm verify release --list` 核对清单，浏览器失败查 `playwright-results-release`。触屏拖动要核对媒体事件、房主指令、成员暂停画面和聊天。桌面双端拖动模拟四倍 CPU 降速，单独允许 60 秒建房并完成断言。
- **完整验证失败。** [Verify](../.github/workflows/verify.yml) 的 `verify` 任务覆盖静态检查、分组、部署保护、带覆盖率的单测、生产和容器冒烟、重启恢复。浏览器按[耗时](PERFORMANCE.md#流水线分组与耗时)分组，单组失败其余继续，按任务名保留现场。从失败的任务名取得组名，例如 `resume`，用 `pnpm verify ci resume` 单独复跑。默认 CI 不跑压力测试、GiB 样片或真实平台。
- **增删浏览器用例。** 直传标题保留 `P2P`，`p2p.spec.ts` 用 `@ice` 或 `@files` 区分场景。核对[分组规则](../scripts/verification.mts)后运行 [`node scripts/check-test-groups.mts`](../scripts/check-test-groups.mts)，对照 Playwright 实际清单检查遗漏和重复。

### 静态检查与格式化

类型错误见[编译选项](../tsconfig.json)。协议字段缺值时省略该字段，内部状态需要显式清空时才把 `undefined` 纳入类型。

`pnpm typecheck` 检查 [scripts](../scripts/tsconfig.json)、[e2e](../e2e/tsconfig.json)、[服务端](../packages/server/tsconfig.json)、[客户端脚本](../packages/client/tsconfig.node.json)和[共享源码](../packages/shared/tsconfig.json)中的 `.mts` 文件。`pnpm lint` 同时运行类型检查和 Oxlint。用 Node.js 24 直接运行独立脚本，本地导入写明扩展名，类型用 `import type`。开发后台仍需通过 `pnpm dev:admin` 加载服务端源码。

React 事件回调可以异步执行，仍需在回调内处理失败。检查规则见 [Oxlint](../.oxlintrc.json)。运行 `pnpm format` 会按 [Prettier 配置](../.prettierrc)整理整个仓库，包括 Tailwind 类名。

用 `node --test scripts/*.test.mts` 复测全部脚本单测。`pnpm lint` 会运行[口令工具](../scripts/admin-key.test.mts)、[协议和文档检查](../scripts/check-contracts.test.mts)、[验证命令和覆盖率查询](../scripts/verification.test.mts)、[单测选择](../scripts/test-selection.test.mts)的测试。单机诊断的配置加载也在此检查，测试不访问外部 STUN 服务。

运行 `node --test scripts/lsp.test.mts` 复测 [TypeScript 查询脚本](../scripts/lsp.mts)。测试在临时工作区验证不同包名和嵌套源码目录的自动加载，再用项目源码对照声明和使用处的跨包引用、调用方、同名符号及输出截断。调整包结构、路径别名或升级 TypeScript 后可复跑。查询只读已保存的文件，用法见 `node scripts/lsp.mts --help`。[漏报复现与查询边界](research/reviews/2026-12-20-lsp.md)

### 依赖维护

[工作区配置](../pnpm-workspace.yaml)的 `catalog` 统一管理 TypeScript、Node 类型、Vite、Vitest 和覆盖率插件。Node 类型与 [.nvmrc](../.nvmrc) 的主版本保持一致，Vitest 和覆盖率插件一起升级。安装时检查 peer 依赖，遇到未批准的依赖构建脚本会失败。目前只有 esbuild 需要执行安装脚本。

1. 运行 `pnpm -r outdated` 检查直接依赖，运行 `pnpm audit` 检查含间接依赖的已知安全公告。用 `pnpm -r why ws` 这样的命令定位具体引入路径。
2. 优先在上游允许的版本范围内更新。新版本发布满 24 小时后才参与常规解析。检查 `pnpm-lock.yaml` 的实际变化，运行 `pnpm dedupe --check` 确认能否合并重复版本。多个主版本共存时先核对各自的上游约束。
3. 用 `pnpm install --frozen-lockfile` 验证锁文件，复查 `pnpm audit`，根据影响选择相关单测。依赖影响范围较大时按需选择 [CI](#github-actions)。调整覆盖率工具时用 `pnpm lint` 和 Verify 的 `unit`。
