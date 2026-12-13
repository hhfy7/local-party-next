# Local Party Next 的竞品、下一步功能与工程质量

2026-12-13 · 基线 `work` [f69ced1](https://github.com/hhfy7/local-party-next/commit/f69ced1bb0075cf7b17f43c2ddcefea23dae09cb) · 归档前在 [master a30e91e](https://github.com/hhfy7/local-party-next/commit/a30e91e7adf453857a870b72a13cb497b7c634a3) 复核选片和单测。功能建议待讨论。本次仅更新文档与交付约定。

**建议先把“朋友进房后能顺利一起看”做稳。** 当前最有价值的组合是免注册、最多七人、同片本地匹配、缺片时由房主定向直传，另有哔哩哔哩与 YouTube 点播。优先处理首片发布时换片面板消失的问题。若只试一个新功能，先试让房主直接预览聊天里的推荐链接。

**归档后进展**　首片发布时已保留换片面板和草稿，房主可从聊天预览推荐影片或加入待播，接收者可从传输卡打开同片。[提前分享下一部](2026-12-13-up-next.md#第二阶段--看-a-时提前分享-b)仍在研究。见[修复与复测](../docs/history/README.md#讨论历史)。管理关房、播放诊断和文件分享的新增回归见[测试说明](../docs/TESTING.md#单测与覆盖率)。下文保留当时的复现结果。

## 归档时复核

`master` 比调研基线多 13 个提交。以下补测使用独立副本，Node 24.22.3、pnpm 10.34.10、Playwright 1.66.0 和 Chromium 159.0.8154.6。浏览器只复测下述交互，保留与基线相同的浏览器版本。下文的全套测试结果、覆盖率分析、代码抽样和旧界面复现均以 `f69ced1` 为准。

- **换片面板仍可能消失。** 房主现在要先确认文件。确认后按[下文的两种顺序](#快速换片时面板消失)放行首片发布，以页面中出现“1/1 可播放”文本作为就绪信号，短屏上该元素可能隐藏。先开面板再放行，3/3 次面板消失。先放行再打开，3/3 次能用 Escape 关闭并返回焦点。
- **成员提示已修正。** [8115e42](https://github.com/hhfy7/local-party-next/commit/8115e42) 将弹窗移到选择文件之后，按[是否发布](../packages/client/src/pages/RoomPage.tsx)区分文案。带邀请的成员选好同片后看到“打开本地文件将取消当前接收。文件信息仅在本机比对。”返回后仍能接受邀请，重新选片并确认后分享取消，双端停在第 8 秒，字幕仍为 `test.srt`。最终连续复测 3 次结果一致。调试探针时另有一次房主端等待字幕轨超时，未进入成员选片步骤，原因未确认。
- **单测 618/618 通过。** `pnpm test:coverage` 实测客户端 413 项、分支覆盖率 76.24%，服务端 205 项、分支覆盖率 86.29%。新增的[管理页快照测试](../packages/client/src/features/admin/__tests__/useAdminSnapshot.test.ts)已覆盖旧响应迟到、恢复可见和登录过期。[存储队列测试](../packages/server/src/__tests__/unit/journal.test.ts)已覆盖队满与补写再失败。管理页目录仍有 544 个分支未被单测命中，占客户端 980 个未命中分支的约 56%。下一步可优先检查历史详情和播放诊断的空值、缺报与过期状态。

## 竞品与机会

以下按用户想完成的任务比较。竞品依据当日读取的公开页面和官方说明，未实测对方的延迟、画质或成功率。项目能力依据[使用说明](../README.md#使用)、[传输实现](../packages/client/src/features/transfer/FileReceiver.ts)和[媒体协议](../docs/COMMUNICATION_PROTOCOL.md#影片权威状态)。

| 对照产品 | 用户为什么会选它 | 本项目适合学习什么 |
| --- | --- | --- |
| [星靛同屏](https://niknight.cn/) | 最直接的中文竞品。网页房间、同片同步、播放列表，另有双人 P2P 画面和声音推送 | 把“双方已有同片”和“需要传片”讲清楚。这里直传的是可校验、可保存的完整文件，接收方要等收完才能播放。 |
| [Syncplay](https://syncplay.pl/guide/client/) | 已有本地片库，习惯用 mpv、VLC 等桌面播放器，重视就绪状态和共享片单 | 浏览器邀请省去安装播放器的步骤。保留可播放、跟随、临时暂停三种含义，避免把暂停者当作故障。 |
| [Watch2Gether](https://community.w2g.tv/t/how-to-use-watch2gether/736) | 朋友在聊天里推荐视频，直接播放或加入列表 | 借用聊天推荐入口，沿用本项目的房主确认和取消规则。 |
| [WatchParty](https://www.watchparty.me/) | 想把 YouTube、自有视频、虚拟浏览器和实时互动放在一个入口 | 对比邀请到首次共同开播的步骤。虚拟浏览器涉及服务器运行成本和额外的数据处理，先保留现有直连方案。 |
| [Metastream](https://getmetastream.com/) | 多个链接排队播放，聊天里用时间标记讨论片段 | 可先验证“刚才那一幕”的需求，时间标记只在当前影片有效，由房主决定是否回看。 |

**关键成本是等多久。** 假设单路有效吞吐为 10 Mbit/s，1 GiB 需要约 14 分 19 秒才能传完，尚未计入建连和最终确认。这是量级估算。已有同片的朋友可直接本机匹配，省掉整次传输。选片时建议说明两条路径的区别，不承诺受限网络都能直连。

## 功能按什么顺序试

| 顺序 | 最小改动 | 怎样判断值得保留 |
| --- | --- | --- |
| 1 · 聊天推荐，工作量小 | 仅房主在已发送、整条为支持链接的消息旁看到“用这条链接选片”。点后进入现有预览，确认才切换。阅读、滚动不请求平台，已有草稿不被覆盖。 | 双人手机轮换房主，比较复制粘贴与新入口选对分 P 的步骤和耗时。取消、解析失败、清聊或移交都不能误换片、丢草稿或打断原片。推荐很少发生时先不加。 |
| 2 · 已保存文件回房复用，工作量中等 | 已选设备保存位置且写入校验成功后，允许成员选择在本机记住该文件。回到同一场次要本人点击，再核权限、大小与完整摘要。沿用现有句柄有效期和清理规则。 | 对比刷新后重复传输次数和恢复耗时。拒绝授权、文件已改、换片、同号新场次均不能误匹配或发布。没有文件句柄的设备继续手选，不延长临时文件寿命。 |
| 3 · 让成员知道下一步，按需试 | 直连失败或显示“本机已保存”时，在当事人的分享卡旁引导至已有的“打开同一文件”。只对当前影片生效。 | 观察失败后是否更少整片重发、能否在不询问房主的情况下恢复。若原提示已足够，就保留现状。 |

两个实现细节决定范围。

- [聊天框](../packages/client/src/features/chat/ChatPanel.tsx)上限为 [200 个字符](../packages/shared/src/types.ts)，[选片链接](../packages/shared/src/videoLinks.ts)上限为 2048。哔哩哔哩详情页路径和分 P 还由[服务端](../packages/server/src/sources/bilibili.ts)检查。展示入口前需确认链接完整，长链接仍走直接粘贴。复用[现有选片组件](../packages/client/src/features/player/SourcePicker.tsx)，并防止消息过期后返回的结果生效。见[上一轮交互草案](2026-12-12-project-review/02-product.md)。
- [手动选片](../packages/client/src/features/player/useFileHandler.ts)已经能缓存获准访问的文件句柄。[接收结果](../packages/client/src/features/transfer/FileReceiver.ts)只带文件、身份和释放方法，接收路径还会清除旧句柄。建议只扩展成功保存到设备的情形。暂不做断点续传、自动连播或视频中继，分别需要解决跨会话残片清理、房主授权及带宽和隐私成本。

评估时分开看同片、直传和在线三条路径。后台[首次共同开播](https://github.com/hhfy7/local-party-next/blob/f69ced1bb0075cf7b17f43c2ddcefea23dae09cb/packages/server/src/admin/screening.ts)只需房主与至少一位成员实际跟随，不能代表七人都已跟上。比较多人开场用[开场探针](../e2e/benchmarks/opening.mjs)的连续播放口径，并逐端核对。无需采集聊天正文、片名或私人链接。

## 基线复现记录

### 快速换片时面板消失

**影响**　房主刚选本地文件就按“换片”，已经打开的面板可能自行消失。常规套件的[短屏键盘用例](../e2e/specs/mobile-layout.spec.ts)在第 89 行等不到“选择新影片”。失败快照有换片按钮和“1/1 可播放”，尚未执行 Escape 和焦点返回断言。

**怎样复现**　运行 `pnpm test mobile-layout --grep P2-04 --repeat-each=6 --workers=1`。同环境单项重跑 6 次中 2 次在同一断言失败。该轮另一个探针误用相同输出目录，部分追踪附件未保存。另开输出目录做 8 轮对照，原用例与增加就绪等待的用例各通过 8 次。以下用受控顺序验证，不据此估计线上发生率。

**分开控制时序**　在临时副本用 [Playwright 的 WebSocket 转发方式](../e2e/specs/room-session.spec.ts)，模拟 Pixel 5，设为 390 × 550 和减少动效。房主打开工程样片，暂存首条 `publish_file`，其余包照常转发。

| 操作顺序 | 三次独立观察 |
| --- | --- |
| Enter 打开换片，看到标题后放行首片发布 | 3/3 在房间就绪后面板消失，未按 Escape |
| 放行发布，等“1/1 可播放”，再按 Enter、Escape | 3/3 能看到面板并把焦点交还换片按钮 |

[换片按钮](../packages/client/src/features/player/VideoActions.tsx)在本机预览时就可用。[草稿](../packages/client/src/features/player/useSourcePicker.ts)绑定房主和媒体版本。首片[发布](../packages/server/src/socket/handlers/syncHandler.ts)会[递增版本](../packages/server/src/state/media.ts)，旧草稿随即失效。对照证明这条路径存在，原失败轨迹不能单独证明每一次失败都由它造成。

**建议验收**　键盘用例先等明确就绪，再测试 Escape 和焦点。另外固定“发布晚到”的顺序做独立回归。房主应能在校验期间取消或重新选择，同一次本地选片的发布不能悄悄吞掉新的操作。真正换片、房主移交时仍须撤销旧候选。仅增加超时或自动重跑会漏掉这个交互问题。

### 成员看到了房主的警告

此处保留旧版复现步骤。新版已区分角色，见[归档复核](#归档时复核)。

1. 两个独立浏览器会话。房主选 `small-video.mp4`、上传 `test.srt`，暂停在第 8 秒，邀请成员接收。
2. 成员不点“接受”，在画面点“打开同一文件”。[共用弹窗](../packages/client/src/pages/RoomPage.tsx)提示“换片后将重置房间进度和字幕，结束当前分享”。选择“返回”后邀请仍可接受。
3. 再次打开，确认后通过浏览器普通文件输入选择同片。实测分享卡显示“分享已取消”，两端都暂停在 8 秒，字幕仍为 `test.srt`，显示“2/2 可播放”。符合[成员只报告匹配](../packages/client/src/features/player/localMedia.ts)的权限规则。

**建议验收**　成员提示可写“选好本机文件后会取消这次分享，房间进度和字幕不变”。房主保留全房影响说明。补测返回、取消系统选择器、成功打开、拖入文件和确认期间角色变化。既要核对弹窗，也要核对另一端的进度与字幕。

## 测试能否发现旧问题

**判断**　核心同步、传输和权限有可验证的回归保护。短板集中在时序、管理页面的异常状态和真实设备。Linux，Node 24.22.3，pnpm 10.34.9，Playwright 1.65.1，完整 Chromium 159.0.8154.6，无头、每套一个 worker。在干净副本分项执行，单测使用覆盖率模式。以下只计基线，额外探针和重跑不重复计入。

| Vitest 范围 | 测试通过 | 语句 | 分支 | 函数 | 行 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 客户端 31 个文件 | 390/390 | 83.93% | 76.31% | 79.22% | 86.20% |
| 服务端 10 个文件 | 181/181 | 88.62% | 83.31% | 86.60% | 91.26% |

[客户端](../packages/client/vitest.config.ts)和[服务端](../packages/server/vitest.config.mts)各自按全包四项 70% 检查。按[共享代码单独统计命令](../docs/TESTING.md#单测与覆盖率)复测，服务端单测命中 shared 的 62/63 个分支。它没有独立的 CI 覆盖率门槛。

**回退对照**　在另一个临时副本逐次只反向应用以下提交对应的生产文件差异，保留当前测试。每轮只撤一个修复，结束即还原。三个样本均触发了预期的回归断言，还原后同一组 69 项全过。不能据此推算其他改动的检出率。

| 反向应用的修复 | 观察到的失败 | 回归入口 |
| --- | --- | --- |
| `c2ce9ef` · syncHandler.ts | 1/9 失败。选一次片、上传和移除字幕后，选片事件从应有的 1 条变为 3 条 | [字幕更新不算换片](../packages/server/src/__tests__/unit/syncHandler.test.ts) |
| `74c2cc9` · useFileHandler.ts | 5/21 失败。取消授权丢失句柄，过期读写产生误报 | [选片和缓存](../packages/client/src/features/player/__tests__/useFileHandler.test.ts) |
| `cf9c436` · subtitle.ts | 4/39 失败。行号校验失效，损坏的轨道仍触发发布 | [文本预检](../packages/client/src/features/subtitle/__tests__/subtitle.test.ts)和[上传行为](../packages/client/src/features/subtitle/__tests__/useSubtitle.test.tsx) |

**为什么总覆盖率还不够**

以下为基线缺口。已补的测试见[归档复核](#归档时复核)。

- 客户端单测未覆盖 [admin](../packages/client/src/features/admin/) 下 6 个 TS/TSX 文件，共 503 个分支，占全包 905 个未命中分支的约 56%。[浏览器回归](../e2e/specs/admin.spec.ts)已经验证登录退出、断网、关房回执丢失和历史匿名性。先补[快照请求](../packages/client/src/features/admin/useAdminSnapshot.ts)的旧查询迟返、页面再可见时重取、401 清除旧数据，以及关房结果不明时只查询不重复写。
- 服务端 [admin/router.ts](../packages/server/src/admin/router.ts) 分支为 36/87，[journal.ts](https://github.com/hhfy7/local-party-next/blob/f69ced1bb0075cf7b17f43c2ddcefea23dae09cb/packages/server/src/admin/journal.ts) 为 20/40。优先从 HTTP 入口验证无效时间范围、分页、操作结果查询与冲突响应，再测写入积压达到上限、重试中再次失败及终态保留。[已有领域测试](../packages/server/src/__tests__/unit/admin.test.ts)可作为对照。
- [多人测试](../e2e/specs/multiplayer.spec.ts)会检查进度偏差和额外跳转。本轮 1、1.25、1.75、2 倍速稳态偏差 P95 分别为 24、37、17、59 毫秒。各档只有 5、5、20、5 个采样点，而且先等偏差进入 250 毫秒以内。它能发现明显回退，不能代表开场耗时或公网体验。
- 浏览器常规组使用[受控平台和播放器](../docs/TESTING.md#youtube-点播)。真实 YouTube 双端播放、手机系统浏览器暂停进房、锁屏恢复、跨网络直连仍待验证。可先按[暂停进房](../docs/TESTING.md#暂停后从邀请链接进房)和[手机传片现场](../docs/history/2026-12-11-room-transfer.md)补证据。

## 工程规范与执行结果

**判断**　个人项目已经具备清晰的跨端约束和发布验证。新增功能时最需要留意的是谁有权改变状态、异步结果是否仍属于当前场次、失败后用户能做什么。

| 验证项 | 本次结果 |
| --- | --- |
| 锁文件安装、`pnpm lint`、`pnpm test:coverage` | 离线冻结安装通过，静态检查和 4 项检查器测试通过，571 个业务单测通过。另抽查 202 个源码、E2E 和脚本文件，Prettier 未报告差异。 |
| `pnpm test:no-p2p` | **74/75 通过**。唯一失败为[快速换片](#快速换片时面板消失)。本轮未通过全部检查。 |
| `pnpm test --grep P2P --workers=1` | 21/21 通过。含真实 DataChannel、双端哈希、排队和存储边界，最大默认样本 516 MiB。本次未跑可选的 1 GiB 和 4 GiB 档。 |
| `pnpm build`、`pnpm smoke:production` | 均通过，生产包报告的提交与基线一致。 |
| `bash e2e/smoke/deploy-guards.sh` | 本地 Git 副本与 Docker 命令替身的 10 个场景全部通过。没有执行线上部署。 |
| 容器构建与 `pnpm smoke:container` | 默认 Compose 构建下载 pnpm 时遇到 ECONNREFUSED。临时 Dockerfile 仅调整依赖安装环境，使用云代理、临时挂载的 CA 和下载重试配置，随后构建、容器冒烟、重建后 SQLite 历史验证均通过。未改仓库容器配置。 |

**保留的做法**

- [严格类型检查](../tsconfig.json)、[共享事件声明](../packages/shared/src/types.ts)、服务端状态和 Socket 处理分层。检查器比对 25 个客户端发出和 18 个服务端发出的静态事件名、发送、监听与协议文档。[反例测试](../scripts/check-contracts.test.mjs)会验证漏项能否被发现。
- [CI](../.github/workflows/deploy.yml)将常规检查和真实 P2P 分机执行，自动部署要求两组通过。生产构建有提交标识，失败能保留浏览器轨迹。测试包含字幕内容、第二端进度、导出文件摘要等可观察结果。

**优先补的两处**

1. [部署保护用例](../e2e/smoke/deploy-guards.sh)目前在 [lint](../package.json) 中只做 Shell 语法检查。建议在 CI 直接执行这 10 个隔离场景，尤其是指定提交不匹配、上游拉取失败和活动房间保护。
2. 管理 HTTP 接口与 Socket 事件的检查力度不一样。优先将 [HTTP 协议](../docs/COMMUNICATION_PROTOCOL.md#管理-http)中的状态码、失败后是否允许重试写成跨端行为断言。大文件如 [TransferSession](../packages/client/src/features/transfer/TransferSession.ts) 和 [Screening](https://github.com/hhfy7/local-party-next/blob/f69ced1bb0075cf7b17f43c2ddcefea23dae09cb/packages/server/src/admin/screening.ts) 下次改动时按状态转换补测，避免只按行数拆文件。

## 文档能否支持下一次改动

**判断**　现行规则、讨论、验收分开存放且能相互追溯，留档习惯良好。当前需要防止旧说法继续指导开发，也要在取得新证据后更新待验证项。

以 `git rev-list --no-merges f69ced1` 的默认遍历顺序，取最近 20 个改动 `packages/*/src` 下非测试 TS/TSX 的提交，排除 `__tests__`、`.test.`、`.spec.`。样本从 `d14f38d` 到 `20ba77f`，集中于 12 月 11–12 日，包含合并前各分支。下列指标可重叠，只反映这段时间的习惯。

- **18/20** 同时改动 Markdown，**15/20** 更新了[历史索引](../docs/history/README.md)。另两项 `74c2cc9`、`6d37109` 随后由 `3f8fe08` 集中补齐选片缓存和设备写入的规则与回归入口。
- **19/20** 同时改动测试或冒烟文件。余下一项 `d14f38d` 涉及配置加载。修改文件的次数不能证明断言充分，也不能判断每篇文档的质量。
- **有效记录的例子**　[选片历史](../docs/history/2026-12-12-video-sources.md)保留了放弃手动识别、取消成员独立观看的原因。[手机接收问题](../docs/history/2026-12-11-room-transfer.md)明确区分现场描述和已复现条件，避免把桌面测试误当成真机验收。
- **实际发现的偏差**　项目指南还在用“主动脱离”，通信协议的“接受后”容易让人把排队计入建连超时。在临时副本里仅把协议中的 45 秒改为 9 秒，[文档检查器](../scripts/check-doc-links.mjs)仍返回成功。它能查路径、锚点和事件名，不能证明数值、权限或状态含义正确。本轮已澄清[成员暂停](../AGENTS.md#项目约定)、[计时起点](../docs/COMMUNICATION_PROTOCOL.md#webrtc-文件)及[本地验证范围](../README.md#测试)。

后续按[一次改动该留什么](../docs/history/README.md#一次改动该留什么)交付。每次核对变更是否让用户、运维或下一位维护者需要改变做法。需要时就地更新说明，链接能检出错误的回归测试，写明仍缺的证据。已有结论被推翻时保留原因和替代链接。日常重构无需为增加记录数量而新建文件。
