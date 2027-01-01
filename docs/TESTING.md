# 测试与验收

[直连与跨网](testing/transfer.md) · [P2P 快速检查](#p2p-快速检查) · [在线片源和竖屏](testing/online.md) · [场景验收](#场景验收) · [管理与存储](#管理与存储回归) · [服务端日志](#服务端日志)

使用 .nvmrc 的 Node 和 package.json 指定的 pnpm，在根目录先执行 `pnpm install --frozen-lockfile`。首次运行浏览器测试前执行 `pnpm test:install`。移动视口与触屏输入由 Chromium 模拟；iOS WebKit、Android 实机、后台回收和不同运营商之间的连接需要相应设备另行验证。

测试使用项目固定版本的 Chromium；所有浏览器 E2E 使用项目固定的完整 Chromium 无头模式。默认单 worker，避免并行的多人解码与性能测试互相影响稳定播放采样。服务端与客户端使用专用测试端口 4310、4311，独立启动及关闭，不接触已开启的开发房间。

Playwright 的 Vite 代理仅在 `e2e` 模式为每个浏览器上下文分配独立测试地址，以免不同用例共用建房、入房额度。后台和房间连接都用 `LP_TRUSTED_PROXY=127.0.0.1`，测试代理在 `/api/admin/` 和 `/socket.io/` 覆盖来源头。要复测同一出口的限制，参照[移除回归](../e2e/specs/kick-ban.spec.ts)给相关页面设置 `x-e2e-network: shared`。生产服务不读取这个测试头。

## 选择验证范围

交付前按[项目指南](../AGENTS.md#验证改动)完成静态检查。开发时优先跑能覆盖改动风险的单测或单条浏览器用例。涉及多个模块且回归风险高、需要完整验收或用户明确要求时，才执行本地全量。下表按需选用，无需逐级执行。

| 改动 | 优先验证 |
| --- | --- |
| 文档、链接 | `node scripts/check-doc-links.mjs`，再核对改动的命令或内容 |
| 函数或边界条件 | `pnpm --filter @local-party/client exec vitest run roomRequests.test.ts`，按实际包和文件替换。可加 `-t '用例名'` |
| 界面交互 | `pnpm test room-session.spec.ts --grep '@quick P1-04'`，替换为目标场景。样式改动检查受影响的视口与状态 |
| 构建或容器入口 | 选[生产或容器冒烟](#生产与组合负载)。修改分组时另核对[CI 清单](#github-actions) |

秒级验证优先选择单条单测。浏览器测试还需启动服务，涉及真实超时、播放或直传时按场景预留时间。`quick` 包含全量单测，适合需要同时检查多个模块的改动。

| 常用入口 | 实际执行 |
| --- | --- |
| `pnpm verify` | 本地全量。静态检查、全部单测、全部默认浏览器用例（含长耗时边界和真实传输）、生产构建和生产冒烟。 |
| `pnpm verify release` | 发布前检查。静态检查、播放和字幕及服务端同步单测、`@release` 浏览器回归、构建与生产冒烟。 |
| `pnpm verify quick` | 静态检查、全部单测、四条 `@quick`，覆盖[断线恢复](../e2e/specs/room-session.spec.ts)、[双端跟播](../e2e/specs/lifecycle.spec.ts)、[真实直传](../e2e/specs/p2p.spec.ts)和[管理关房](../e2e/specs/admin.spec.ts)。 |
| `pnpm verify edge` | 一次执行下列五组边界单测和短流程。按包合并单测文件，浏览器取所选场景并集。 |
| `pnpm verify edge resume` | 只看[续传、过期和清理](testing/transfer.md#断点续传)。也可将 `resume` 换成 `storage`（存储与分片）、`network`（UDP 与候选）、`room`（入房回执）或 [`bilibili`](testing/online.md#离线网络专项)（连续观看和换址，加 `--slow` 验证真实等待）。 |
| `pnpm verify bilibili` | [在线点播专项](testing/online.md)，含相关单测和排除 YouTube 的在线浏览器用例。 |

- 在任一入口末尾加 `--list` 预览步骤、单测范围和浏览器清单，不启动服务。完整验证只启动一次测试服务，已包含 quick、edge 和离线专项的默认用例，无需再跑这些入口。
- `pnpm verify edge --slow` 追加真实等待、断网恢复、多人排队、大文件直传和中断续传。也可按组追加，如 `pnpm verify edge resume --slow`。房间组 `pnpm verify edge room --slow` 也覆盖[手机分享](../e2e/specs/mobile-safe-area.spec.ts)与[房间恢复](../e2e/specs/room-recovery.spec.ts)中标题带 `P2P` 的直传用例。快速路径用可控时钟和小分段检查状态，长路径保留实际超时、真实通道、字节数和整片校验。
- `pnpm verify --large` 在全量基础上追加四条 GiB 级测试，预留至少 20 GiB 磁盘。`edge`、`edge resume`、`edge storage` 也可加 `--large`，与 `--slow` 独立。默认和 CI 都不生成 GiB 样片。真实平台、性能探针和 Docker 环境仍按需另测。
- 只跑浏览器用 `pnpm test`，可接文件、`--grep`、`--ui` 或 `--repeat-each`。例如 `pnpm test p2p-network.spec.ts` 复测[本地 UDP](testing/transfer.md#本地-udp-网络回归)，`pnpm test --grep P2P` 跑全部直传，`pnpm test --grep-invert P2P` 排除直传。
- 只跑一层可用 `pnpm lint`、`pnpm typecheck`、`pnpm test:unit`、`pnpm test:coverage` 或 `pnpm build`。编辑文档时可用 `node scripts/check-doc-links.mjs` 快速预检。生产页面测量见[性能探针](PERFORMANCE.md)。

## GitHub Actions

[主分支计数](../.github/workflows/verify-master.yml)只监听 `master` 的 push。一次推送计一次，重跑沿用原序号。序号能被 3 整除时执行[完整测试](../.github/workflows/verify.yml)。在本次推送最后一条提交消息中写入 `[full ci]` 可要求当次执行，同次最多跑一轮，不重置计数。`work` 推送、面向 `master` 或 `work` 的 PR 和手动运行 Verify 都执行完整测试，不参与计数。同一 PR 更新时取消过期的验证。

| 触发方式 | 完整验证 | 部署 |
| --- | --- | --- |
| 推送 `master` | 每三次或带 `[full ci]`，其余只计数 | 发布检查和当次要求的完整验证均通过后部署 |
| 推送 `work`，或创建、更新面向 `master` / `work` 的 PR | 执行 | 不触发 |
| 手动运行 Verify | 执行 | 不触发 |
| 在 `master` 手动运行 Deploy | 不触发 | 先过发布检查 |
| 仅推送标签、其他分支且未触发 PR 事件，或本地运行测试 | 不触发 | 不触发 |

[Deploy](../.github/workflows/deploy.yml) 调用 `pnpm verify release`，校验生产构建中的提交号及干净工作区。失败、超时或取消都会阻止该次 SSH；浏览器失败时在运行记录里查找 playwright-results-release。用 `pnpm verify release --list` 核对覆盖。触屏双端拖动同时核对媒体事件、房主指令、成员暂停画面与聊天。桌面双端拖动模拟四倍 CPU 降速，单独允许 60 秒完成建房和断言。

[控件视觉回归](../e2e/specs/screening-controls.spec.ts)将视频背景隔离，仅对照触屏播放和暂停按钮的[播放](../e2e/visual/screening-controls.spec.ts/play.png)及[暂停](../e2e/visual/screening-controls.spec.ts/pause.png)基准。还检查短暂插入的中心图标、原生事件、双语字幕与控件位置。刻意改动图标时，用 `pnpm test screening-controls.spec.ts --update-snapshots` 生成候选并人工看差异。Android Chrome、反馈问题的浏览器和 iOS Safari 需分机型确认横竖片全屏、系统返回、前后台切换、断网恢复和系统视频层是否拦截操作。

在 Actions 的 Verify and deploy master 运行记录中查看自动发布。发布检查和当次触发的完整验证并行执行。任一必跑任务未通过，该次部署就不会执行。后续推送按各自序号判断。默认 CI 不运行性能压测、GiB 级用例或真实在线平台测试。

完整测试最多使用八台运行机。`verify` 执行 lint、[分组核对](../scripts/check-test-groups.mjs)、[部署保护检查](../e2e/smoke/deploy-guards.sh)、带覆盖率的单测、生产和容器两种构建与冒烟。浏览器任务按[耗时](PERFORMANCE.md#流水线分组与耗时)分配，每台只开一个 worker。可用 `pnpm verify ci resume` 复跑单台完整分组，其他任务替换末尾的名称。

| 任务 | 主要内容 |
| --- | --- |
| network | 本地 UDP、管理和传输边界 |
| ice | 连接与恢复、移除、生命周期、性能 |
| files | 分享与真实传输、存储、排队和文件校验 |
| resume | 暂存与续传、放映直传、在线片源管理 |
| room | 权限、多人房间、会话和字幕 |
| online | 在线点播与同步 |
| screening | 影院、移动布局、选片放映与播放控制 |

新增测试文件时核对[分组规则](../scripts/verification.mjs)。直传标题保留 `P2P`，`p2p.spec.ts` 用 `@ice` 或 `@files` 区分场景。执行 `node scripts/check-test-groups.mjs`，逐条比较七组与默认 Playwright 清单，遗漏、重复、空组或大文件档位覆盖默认用例都会失败。

单个任务失败时其余任务继续，按任务名上传失败现场。[自动部署](DEPLOYMENT_GUIDE.md#从推送到上线)独立执行，测试失败不会触发回滚。移动布局测试以可触达、焦点、视口几何与功能断言为准，截图仅用于诊断。

## 依赖维护

[工作区配置](../pnpm-workspace.yaml)的 `catalog` 统一管理 TypeScript、Node 类型、Vite、Vitest 和覆盖率插件。Node 类型与 [.nvmrc](../.nvmrc) 的主版本保持一致，Vitest 和覆盖率插件一起升级。安装时检查 peer 依赖，遇到未批准的依赖构建脚本会失败。目前只有 esbuild 需要执行安装脚本。

1. 运行 `pnpm -r outdated` 检查直接依赖，运行 `pnpm audit` 检查含间接依赖的已知安全公告。用 `pnpm -r why ws` 这样的命令定位具体引入路径。
2. 优先在上游允许的版本范围内更新。新版本发布满 24 小时后才参与常规解析。检查 `pnpm-lock.yaml` 的实际变化，运行 `pnpm dedupe --check` 确认能否合并重复版本。多个主版本共存时先核对各自的上游约束。
3. 用 `pnpm install --frozen-lockfile` 验证锁文件，复查 `pnpm audit`，然后执行 `pnpm verify`。改动测试工具时再跑 `pnpm test:coverage`。

## 静态检查与格式化

类型错误见[编译选项](../tsconfig.json)。协议字段缺值时省略该字段，内部状态需要显式清空时才把 `undefined` 纳入类型。

React 事件回调可以异步执行，仍需在回调内处理失败。检查规则见 [Oxlint](../.oxlintrc.json)。运行 `pnpm format` 会按 [Prettier 配置](../.prettierrc)整理整个仓库，包括 Tailwind 类名。

单独验证[协议检查器](../scripts/contracts.mjs)和文档锚点检查时，运行 `node --test scripts/check-contracts.test.mjs`。

运行 `node --test scripts/lsp.test.mjs` 复测 [TypeScript 查询脚本](../scripts/lsp.mjs)。测试在临时工作区验证不同包名和嵌套源码目录的自动加载，再用项目源码对照声明和使用处的跨包引用、调用方、同名符号及输出截断。调整包结构、路径别名或升级 TypeScript 后可复跑。查询只读已保存的文件，用法见 `node scripts/lsp.mjs --help`。[漏报复现与查询边界](research/reviews/2026-12-20-lsp.md)

## 操作约束

新增状态时先明确它影响哪些操作，尤其是已经打开的面板和等待确认的请求。仅给用户或房间增加字段，类型检查无法推断这些关系。

- [选片授权](../packages/client/src/features/player/__tests__/localMedia.test.ts)的每个字段都要有一条失效用例。逐项改变条件，确认旧选择不会发布。
- [分享名单](../packages/client/src/features/transfer/SharePicker.tsx)逐项处理分享资格。复测失去资格又立即恢复时，旧勾选不会复活，其他合格成员的勾选仍保留。
- [协议检查](../scripts/check-doc-links.mjs)要求 `publish_file`、`select_video`、`send_transfer_offer` 各自在一个客户端文件中直接发送。同文件可调用多次。脚本能定位第二个文件，无法证明每条路径都执行了权限判断。

`pnpm lint` 覆盖上述类型与协议检查。单独复测行为可运行 `pnpm --filter @local-party/client exec vitest run localMedia.test.ts ShareCard.test.tsx RoomPage.test.tsx`。

## 本地后台调试

在有图形桌面的开发机上执行 `pnpm dev:admin`。[启动脚本](../scripts/dev-admin.mjs) 用随机口令和内存 SQLite 启动真实后端，前端从 5174 起选择空闲端口，两端只监听 `127.0.0.1`。脚本通过[浏览器测试共用的登录流程](../e2e/fixtures/auth-helper.ts)提交口令。临时口令不会写入文件或输出到终端。普通开发和生产服务的登录规则不变。

1. 保持日常 `pnpm dev` 运行，另开终端执行 `pnpm dev:admin`。等待独立 Chromium 显示实时看板。用另一个浏览器打开终端中的管理地址，应仍需登录。
2. 从终端中的观影入口创建房间。确认调试看板能看到新房间，日常开发服务不受影响。修改前端样式，确认页面热更新且房间保留。
3. 修改后端源码，确认新窗口自动登录且旧房间与历史已清空。按 Ctrl+C 退出，确认调试端口释放。主动退出登录后，重新运行命令即可获得新会话。

## 受限网络和移动控制

- `pnpm test --grep '大字幕只广播|手机房主能通过字幕|暂停后手机入房'` 验证 5,000 句 WebVTT 的分块、晚加入、字幕开关下的可见高度、触屏唤醒和横屏补加载。额外用真实 iOS、Android 和 iPadOS 验证系统全屏、软键盘、后台与旋转。
- `pnpm test --grep '房间先收到成功卡|IndexedDB 慢速' --workers=1` 分别延迟实际 WebRTC 传输的房间确认、模拟 128 kbps 分片到达间隔并写入真实 IndexedDB。传输单测还覆盖 30 秒后的过期确认。
- 低带宽验收时，限制七人房业务服务器的**总出口**为 1 Mbps。先发布接近上限的字幕，再让六人同时加入。匹配后分别在上传和分发过程中暂停，记录最后一位成员收到指令的耗时。区分按钮到事件发出的时间、业务网络耗时和媒体缓冲时间。

## 单测与覆盖率

补测前先核对失败后果。比如另一标签页已经推进断点时，旧的「从头接收」确认不得删除新进度。可在独立副本里暂时去掉版本核对，确认测试能发现误删。见[十组改错对照与复测命令](research/reviews/2026-12-29-unit-tests.md#改错对照)和[全仓分支复核](research/reviews/2026-12-29-unit-tests.md#第二轮全仓分支复核)。

`pnpm test:coverage` 在 `packages/client` 和 `packages/server` 各自的 `node_modules/.cache/coverage/` 生成 `index.html` 与 `coverage-final.json`，只统计本包源码。语句、分支、函数和行覆盖率各自至少 70%。本地 `pnpm verify` 跑常规单测，不生成覆盖率报告或执行容器冒烟。可用 `pnpm --filter @local-party/client test:coverage --coverage.reportsDirectory="$WORK/client"` 单独指定一个包和报告位置。

### 列出漏测分支

| 命令 | 输出 |
| --- | --- |
| `pnpm test:gaps` | 直接读取上述两份 JSON，分包列出覆盖率、文件、漏测分支所在行和未调用函数所在行。按未命中分支数降序排列。 |
| `pnpm test:gaps --file resumeStore.ts` | 按路径片段筛选，逐条列出文件、行、列和分支类型。可用目录名筛选整个功能。 |
| `pnpm test:gaps --all` | 展开全部缺口。同一行的两个判断或同一判断的两条出路会分别列出。 |
| `pnpm test:gaps --min-branches 80` | 自选下限。任一匹配报告的命中比例低于 80% 则命令失败。可与 `--file` 组合，只统计匹配范围。原有 CI 门槛不变。 |
| `pnpm test:gaps "$WORK/client/coverage-final.json"` | 只看指定报告。也可传入共享代码的单独报告。 |

这些命令不执行测试。报告只反映生成时的测试范围。报告内源码已更新或缺失会警告，带下限时会失败。新增文件、测试或依赖变化不能仅靠源码时间识别，需重新测量。逻辑表达式的「第 2 项」表示该项从未被求值。已执行过的分支也要检查结果和顺序，例如先收到新反馈与先清理缺报的结果是否一致。

纯逻辑用例在文件开头加 `// @vitest-environment node`，沿用 Vitest 的文件隔离。依赖页面、FileReader 或存储事件的测试继续用 jsdom。[断点读写](../packages/client/src/features/transfer/__tests__/indexedStorage.test.ts)使用内存 IndexedDB、Node Web Locks 和真实字节，验证回滚、跨页互斥、断点接管与文件完整性。[存储消息](../packages/server/src/__tests__/unit/storageWorker.test.ts)在进程内运行 Worker 的分派函数和内存 SQLite，另由原有 Journal 测试验证跨线程通信。见[全仓复测和改错结果](research/reviews/2026-12-29-unit-tests.md#反馈到期与存储回滚)。

### 单测范围

共享规则在服务端的 Node 环境中直接测试。要单看这些测试及服务端其他用例命中的共享源码，可运行 `pnpm --filter @local-party/server test:coverage --coverage.allowExternal --coverage.include="../shared/src/**/*.ts" --coverage.reportsDirectory=node_modules/.cache/coverage-shared`。两端都会调用共享代码，合并统计时须按源码位置取并集。

- [共享规则](../packages/server/src/__tests__/unit/sharedRules.test.ts)与[播放纠偏](../packages/client/src/features/player/playback/syncPolicy.test.ts)覆盖分享终态、影片身份、链接及双向时间偏差的边界。
- [跟随策略](../packages/client/src/features/player/playback/FollowPolicy.test.ts)与[房间媒体](../packages/server/src/__tests__/unit/media.test.ts)验证临时暂停、重连、移交和延迟补偿。
- [直传处理器](../packages/server/src/__tests__/unit/p2pHandler.test.ts)与[传输会话](../packages/client/src/features/transfer/__tests__/TransferSession.test.ts)按实际接受顺序验证排队、信令方向与超时释放。
- [影片摘要](../packages/client/src/features/player/__tests__/videoIdentity.test.ts)、[文件切换](../packages/client/src/features/player/__tests__/useFileHandler.test.ts)与[导出](../packages/client/src/utils/__tests__/fileHelpers.test.ts)验证末尾分片、取消、迟到的缓存及写入失败。
- [入房回执](../packages/client/src/features/room/__tests__/roomRequests.test.ts)、[聊天](../packages/server/src/__tests__/unit/syncHandler.test.ts)、[选片](../packages/server/src/__tests__/unit/sourceHandler.test.ts)与[维护接口](../packages/server/src/__tests__/unit/app.test.ts)验证错配、落盘失败、去重、限流和恢复。
- [房间页面](../packages/client/src/pages/RoomPage.test.tsx)从拖放、换片确认、邀请和字幕入口验证角色及版本变化。[文件选择器](../packages/client/src/features/player/__tests__/useFileHandler.test.ts)验证取消时保留缓存，旧选择的读写失败不会干扰新片。
- [选片卡](../packages/client/src/features/player/__tests__/SourcePicker.test.tsx)验证同一次本机发布后保留输入、重新识别和忽略旧回执。[字幕上传](../packages/client/src/features/subtitle/__tests__/useSubtitle.test.tsx)验证换片后停止发送旧片分块。
- [会话状态](../packages/client/src/stores/__tests__/useAppStore.test.ts)与[本地存储](../packages/client/src/utils/__tests__/storage.test.ts)验证旧场次关房通知、标签页接管和缓存删除失败时的凭据处理。
- [管理接口](../packages/server/src/__tests__/unit/adminLogin.test.ts)用本地 HTTP 和内存 SQLite 验证关房确认冲突。[管理详情](../packages/client/src/features/admin/__tests__/Details.test.tsx)验证回执丢失后按操作号核对，避免重复关房。[诊断](../packages/server/src/__tests__/unit/admin.test.ts)区分临时暂停、停滞、缺报和恢复。
- [原生播放](../packages/client/src/features/player/playback/PlaybackController.test.ts)验证新地址出帧后稳定满 5 秒才能再次自动换址。[YouTube](../packages/client/src/features/player/youtube/YouTubePlayback.test.ts)验证心跳纠偏间隔、显式跳转和倍速恢复。[播放器控件](../packages/client/src/features/player/__tests__/VideoStage.test.tsx)用模拟的浏览器接口验证全屏、画中画及投屏订阅释放。
- [入房与接管](../packages/server/src/__tests__/unit/authHandler.test.ts)验证新标签接管后旧传输立即结束、按接受顺序补位。[传输会话](../packages/client/src/features/transfer/__tests__/TransferSession.test.ts)验证协商失败时立即结算，不等建连超时。

## P2P 快速检查

本地 P2P 卡在建立连接时，先用[同页直连用例](../e2e/specs/transfer-limits.spec.ts)做对照。它不经过房间信令，也不依赖外部 STUN。第一条通过就按原配置复测目标场景，超时再跑第二条。

```sh
pnpm test --grep 'P2P 协商 16384 B' --workers=1 --timeout=10000
P2P_ALL_INTERFACES=1 pnpm test --grep 'P2P 协商 16384 B' --workers=1 --timeout=10000
```

第一条超时、第二条通过时，在原测试命令前加 `P2P_ALL_INTERFACES=1` 复测，例如 `P2P_ALL_INTERFACES=1 pnpm verify edge network`。两条都失败或传输开始后才报错时，保留日志继续排查。10 秒超时仅用于快速检查。

2026-12-12 在启用代理隧道的 Mac 上复测，禁用 Chromium 代理后仍超时。分别限制直连接口时，`utun` 失败，`en0` 成功。该开关通过虚拟媒体设备和测试许可让 ICE 尝试其他接口，应用不请求麦克风或摄像头，传输、写入和校验仍为真实过程。仅限隔离的本地测试（含大文件、组合负载和开场专项），CI 和部署保留默认设置。

## 工程回归

- [页面更新](../e2e/smoke/client-update.mjs) 随生产和容器冒烟执行。在 320px 视口模拟旧入口脚本，验证稍后提醒、真实断线重连、昵称保留、手动刷新更新，以及已移除的房间分包返回 404 后刷新恢复。[状态单测](../packages/client/src/stores/__tests__/useAppStore.test.ts) 覆盖同版、离房和回滚。
- [暂存边界](../e2e/specs/transfer-limits.spec.ts)在 Chromium 里中止真实 IndexedDB 事务，确认接收端只回报已提交字节。另模拟缺少数据库枚举接口的环境，重新进房后只回收遗留接收库及其标记，保留名称相近的其他数据库。
- [字幕](../e2e/specs/subtitle.spec.ts)从房主上传入口验证 WebVTT 首句误入文件头时能提示行号。房主、在场成员、晚加入者的原生轨道都应保留原文件名、两句对白和时间。
- [会话](../e2e/specs/room-session.spec.ts) 在 WebSocket 升级后分别推迟预确认、最终回执 8.45 秒，核对首页缓存、重试和对端人数。另在落盘后截断最终确认，检查恢复后只保留一个席位。还覆盖两轮主动离开、存储不可读／不可写／不可删除、配额耗尽。密码房邀请只在 fragment 携带凭据。
- [多人](../e2e/specs/multiplayer.spec.ts) 检查轮询与 WebSocket 实际数据、四方误选与重连、三方本地暂停及解码故障后接任。服务端和浏览器统一使用“可播放”汇总。
  - 四档倍速都等两端播放、就绪、定位结束且偏差不超过 250 ms 后开始采样。每 500 ms 采一次，1.75× 取 20 点，其他各取 5 点。偏差 P95 超过 250 ms、出现额外定位或定位计数丢失时，检查该用例 `test-results` 里的 `playback-drift.json`。
  - 房主播放中触发 `waiting` 且未定位、就绪度低于 3 时，将中断前的样本、两端状态、首次等待和成员首次定位时间写入 `buffering-*.json`。中断前偏差超限或成员提前定位仍报错。只有两端在 12 秒内恢复播放并回到 250 ms 内，才从第 2 秒重新采完整一轮。同档重采时再次缓冲即失败。详见[同步复测](PERFORMANCE.md#两人开播和跟随)。
- [生产慢加载](../e2e/smoke/delayed-offer.mjs) 阻塞房间分包，观察邀请和清聊，再释放页面并拒绝。纳入本地 `pnpm smoke production`。[直传](../e2e/specs/p2p.spec.ts) 还覆盖同点重邀、写入设备文件后丢失确认、仅房主换片、跨标签锁、磁盘与旧 URL。成员刷新后重新接收同片时，两端须回到原暂停点并恢复 2/2 可播放。
- 隔离发布检查用 `bash e2e/smoke/deploy-guards.sh`，它使用本地 Git 克隆和 Docker 命令替身，验证拉取失败、本地改动、提交不符、手动快进、指定版本与本地领先等情形。模拟时钟测试截止前一秒、到期先快照、并发推送沿用截止时间、抢先建房、旧服务、构建和保存失败。手动强制用例显式指定 `ALLOW_ACTIVE_ROOMS=1`。隔离检查不会切换真实服务。
- 用 `pnpm test room-maintenance` 验证[手机房间和首页接收公告、刷新、加入和取消](../e2e/specs/room-maintenance.spec.ts)。[倒计时单测](../packages/client/src/components/ui/MaintenanceNotice.test.tsx)模拟后台唤醒和最后十秒。构建后用 `node e2e/smoke/room-restart.mjs --browser` 验证双端播放中收到通知，到期排空、保存、重启，回房暂停并由房主继续播放。
- 无障碍扫描使用单独的工具目录。按[性能探针](PERFORMANCE.md#2026-12-12-工程复测方法)创建临时目录 `$WORK`，执行 `npm install --prefix "$WORK/audit" --ignore-scripts --no-audit --no-save axe-core@4.14.1`。生产构建后运行 `AXE_PATH="$WORK/audit/node_modules/axe-core/axe.min.js" CINEMA_SCREENSHOTS="$WORK/screens" pnpm review:cinema`，保存截图、可访问树和 audit.json。按可见文字、读屏名称、层级、焦点顺序和关闭后返回位置复核。自动检查不能替代读屏器实听。

### 读屏与键盘复核

在两个独立浏览器上下文中建房和加入，用系统读屏器和键盘分别走一遍。与 `review:cinema` 输出的同名截图、可访问树和 axe 待判断项对照，记录系统、浏览器、读屏器和实际播报。

先跑 `pnpm test --grep 首页快捷建房`，在[平台样本](../e2e/specs/online-video.home.spec.ts)下核对长链、两种哔哩哔哩短链和 YouTube 的封面与标题。提交前只查询摘要，不创建房间、签发候选或请求播放。确认后只建房、发布一次，失败可在原房重试。再走以下流程。

1. 先在日场和夜场首页按标题导航，再进入候场。房间名应是一级标题，选片提示为二级标题。手机宽度下可听到品牌、房间人数和成员按钮中的人数。
2. 选片后依次聚焦换片和分享影片。播报名称包含可见文字。双人房用 Enter 直接邀请按钮上的对象。三人及以上用 Enter 打开面板，按 Tab 到达选择框和确认按钮，按 Escape 关闭，焦点回到触发按钮。短屏和减少动效模式也要能完成操作。
3. 点自己的名字直接编辑，Esc 退出后焦点回到名字。房主点「移交」在同一行确认，换片后旧确认失效。检查手机清聊和移除贴底，桌面居中，取消后焦点回到原按钮。
4. 暂停在同一位置发出邀请，拒绝后重发。卡片按接收者、时间和同秒顺序区分。用键盘打开合并标记时，播报的卡片应是屏幕滚到并获得焦点的那一笔，播放位置不变。接收者只有一处接受和拒绝入口。

## 房间状态与中断恢复

对应[需求 0012 的操作组合](proposals/0012-room-consistency.md#验收)。执行 `pnpm test room-recovery.spec.ts`。用真实文件和独立浏览器上下文检查另一端的影片、字幕、位置、邀请和发送次数。分别在发送前断开、服务端已换片后截断下行、仅丢弃一条媒体广播。最后一种应只补读一次，原连接保持可用。另测首片广播延迟、资格短暂失效、接任后断线保留未另存的直传副本。

- 客户端执行 `pnpm --filter @local-party/client exec vitest run RoomPage.test.tsx SourcePicker.test.tsx UpNext.test.tsx localMedia.test.ts useFileHandler.test.ts verifyVideoFrame.test.ts VideoActions.test.tsx ShareCard.test.tsx useP2PManager.test.ts`。模拟选择器迟回、首帧不足、取消、旧回执和同一批次内交接又归还。在[房间页面回归](../packages/client/src/pages/RoomPage.test.tsx)中交换链接识别、在线提交和本地首帧的先后顺序，核对只发送一笔写入。另测核对首片未送达后再次重连或直接改选、同连接重入及接任者保留新片时原房主回房。
- 服务端执行 `pnpm --filter @local-party/server exec vitest run authHandler.test.ts syncHandler.test.ts sourceHandler.test.ts`。控制时钟跑保护期到期前后 1 毫秒和确认超时，核对签收顺序、权限、版本和字幕正文。真实一分钟保护期另跑 `pnpm test screening-transfer.spec.ts -g '双人房手机房主断线超时'`。
- 真机复测时让原影片持续播放，确认更换一部较大的本地视频，分别取消、后台切回和验证到出画。检查原片、进度、分享和保存入口。单独记录手机能否在播放原片时解码候选首帧，浏览器模拟视口不能验证设备解码器与内存上限。

## 从建房到开播的验收

[提案 0011](proposals/0011-screening-interaction.md#验收) · [界面规范](DESIGN.md) · [19 种窗口与改名对照](research/reviews/2026-12-19-screening/README.md#正式客户端复测)

用 `pnpm test screening- --workers=1` 跑下表，包含一条真实直传。完整验收另跑 `pnpm verify`，覆盖恢复、授权、多人排队和原有平台样本。生产构建后按[复测入口](research/reviews/2026-12-19-screening/README.md#复测入口)检查 76 个页面状态，配合上面的 `pnpm review:cinema` 复核明暗主题、邀请、已放片、分享面板和接收卡。性能测量单独跑，避开并行浏览器与构建。

录屏用生产客户端开两个独立浏览器上下文，电脑 1280 × 800 和触屏 390 × 844 轮流做房主。各录一条从昵称输入到移交后继续播放的完整路径。原速看操作是否及时，慢放看画面中段、终点与清理。另让媒体请求晚于封面飞行结束，检查等候期间和揭幕后的画面。性能计时另开一轮，关闭录屏。

连播要从第一集片尾实际进入下一集。对第二集媒体响应另加 450 毫秒延迟，逐帧对照视频内容、时间与标题，检查旧画面只在新画面到达后消失。减速播放录屏方便发现闪黑，不能据此判断帧率。

| 正式客户端入口 | 重点复核 |
| --- | --- |
| [首页、邀请与候场](../e2e/specs/screening-entry.spec.ts) | 旧标签页即使存有山林，默认也只请求当前主题的一张图。检查日月开关、刷新、进房、恢复跟随系统和关闭动效。晴海连点核对余光共存、上限和回收。独处、结伴、末位离开时切换日夜两景，核对问句与全部近景海鸥数量，避免漏掉独立于伙伴层的装饰鸟。夜场检查底图对齐、像素变化、停帧与唤醒，触屏点按上方检查光束转向。[日月开关](../e2e/specs/cinema.spec.ts)在暮色停住后继续拖动并折返，核对三层共用同一画框、灯室不移位、同位置透明度和近鸥的缩放与位移一致。回到白天后近鸥恢复原有大小，入夜后撤下。手机横竖屏与竖屏平板上下布局时，打开「外观」检查整个开关可见，面板避开候场画面。触屏首次切换时延迟返回夜景，核对旧图保留到新图就绪，结束只留一张图。朋友在静置时加入，房主问句为「一起」让位，选片按钮保持原位，夜场在同一张画布上重新开始绘制。末位离开复原。跨午夜、后台恢复与待确认席位见[播放器单测](../packages/client/src/features/player/__tests__/VideoStage.test.tsx)。[极短屏进房](../e2e/specs/screening-handoff.spec.ts)核对原位淡入和打断。外观、减少动效与强制颜色均保留操作。静置后动画暂停，昵称交互可续播，密码不参与。窄屏与横屏点邀请直接复制，检查无弹窗、顶栏反馈和剪贴板受限时的手动复制框。核对仅写入纯网址，用独立访客打开进入同场。核对草稿不变，房间网址原样显示，免密链接拦截和旧场次失效。[剪贴板授权迟到](../packages/client/src/features/room/__tests__/RoomInviteButton.test.tsx)时检查免密链接是否过期。[一次拖入多份或空文件](../e2e/specs/room-interaction.spec.ts)保留正在填写的地址。 |
| [候场跟手](../e2e/specs/screening-entry.spec.ts) | 在 390 × 844 的 Chromium 触摸视口按住夜空上方，下划，第二个会话用长昵称加入，再向上划。采样光束角度，检查姓名避开月亮、原画布仍在、手势未取消、选片入口可用。[手势单测](../packages/client/src/features/room/__tests__/landscapeInput.test.ts)另查按住、松手和进房续接。 |
| [一到七人候场](../e2e/specs/screening-entry.spec.ts) | 七个独立会话逐一确认。关闭动效，晴海逐人核对近远鸥。独处、满员、第一位朋友先离开、恢复独处时切换日夜，比较夜晚船灯实际绘制的像素，确认独处构图可恢复。开启动效后逐景用鼠标悬停唤醒。[到场单测](../packages/client/src/features/room/__tests__/useArrivals.test.ts)覆盖待确认、重复连接和提示消失。[进度单测](../packages/client/src/features/room/__tests__/companyMotion.test.ts)覆盖同批到达、折返和静置收尾。帧间隔按[生产对照](PERFORMANCE.md#七人候场与指针跟随)复测。 |
| [私下选片](../e2e/specs/screening-picker.spec.ts) | 校验只发生在对应草稿，迟到权限不能抢回焦点。失败、长标题和坏封面保留取消与恢复入口。320 × 270 仍可填写链接、读到聊天草稿、核对本地文件。已放片时往返横竖屏并模拟键盘收起，换片焦点仍在可视区。 |
| [到场、改名与移交](../e2e/specs/screening-members.spec.ts) | 夜场切回晴海，第一位朋友的海鸥飞近后再让两位朋友连续进入，原伙伴不消失，远处各多一只小鸥，欢迎语原位合并成两人。检查手机迎客提示的落点与退场、确认后的行位移和最终房主顺序。窄栏中文组词、长昵称、出错、取消和移交均可见，切换标签、侧栏或重连不重播。[保存昵称](../packages/client/src/features/room/__tests__/RoomPanel.test.tsx)后在按钮挂载时归还焦点，用户已转到聊天框时保留输入焦点。 |
| [聊天与推荐](../e2e/specs/screening-chat.spec.ts) | 旧消息、重复推荐与隐藏封面不触发误导动画。双方按同一集判断，换片在原卡确认。鼠标和触屏连点取消清聊，检查暂停、草稿、焦点及回车重开。[单测](../packages/client/src/components/ui/overlayMotion.test.ts)另查异步关闭和其他位置的操作。 |
| [封面与首帧](../e2e/specs/screening-chat.spec.ts) | 两端等待飞行完成。封面抵达后、首帧前开启减少动效，检查投影立即清除。中途检查封面仍可见，点播放立即撤下。阻塞视频响应时保留暗封面，放行后核对揭幕和副本清理。 |
| [待播与片尾](../e2e/specs/screening-queue.spec.ts) | 新增回弹，置顶、删除不回弹。可播放数和分享定位反馈能结束，减少动效仍可定位。同名分集置顶保留焦点，列表独立滚动。删除末项返回入口。连播优先，稍后再说保留待播。 |
| [播放器](../e2e/specs/screening-player.spec.ts) | 阻塞下一集响应，确认保留画面与时间，标题和来源已完成交替。放行后临时画布回收，进度恢复可用。[本地首片回执](../e2e/specs/mobile-layout.spec.ts)在换片面板打开后才到时，草稿仍在，退出仍聚焦原换片按钮。触屏片名及分 P 不横滚，点详情并旋屏保留原片。连播中打开画面外控件，等三秒核对画面与控件分离、进度连续，见[平台局限](research/reviews/2026-12-20-mobile-video.md)。默认模式等控制栏隐去，分别点进度条、分享标记和同排的画面中央，只有最后一次暂停。减少动效下快进至片尾，换集后清除跳转提示。手机连播中移交，核对双方暂停位置、画面不清空、新房主继续播放。窄屏、全屏、等待和字幕重试保留操作。匹配原件和房主回房时，320 × 270 窗口中的文件名区域应完整可见，长文件名可聚焦并用方向键在区域内滚动。扩展到 1440 × 900 后，能完整显示时跳过该焦点。在[触屏双点](../e2e/specs/video-controls.spec.ts)和[延迟点击](../packages/client/src/features/player/__tests__/VideoStage.test.tsx)确认全屏切换不会误播。另见[手机安全区](../e2e/specs/mobile-safe-area.spec.ts)。 |
| [直传](../e2e/specs/screening-transfer.spec.ts) | 核对长昵称、限制接收人操作、真实收发、原卡焦点和完成反馈次数。多路上传和断线另按[传输清单](testing/transfer.md)走查。 |

**站外试发。** 先按[部署说明](DEPLOYMENT_GUIDE.md)检查初始 HTML 和封面。使用无密码空房，在微信、QQ 等目标客户端分别粘贴网址，微信菜单转发单列。记录客户端版本、是否仅有文字、标题、封面和接收方点击后的房号与场次。不得根据本地解析结果推断平台已经展示。密码房在本机单独验证保留片段可免密、去除片段可填密码，截图与报告不记录凭据。

**实机待验。** 两个人用桌面与手机互换房主，分别试无聊天、朋友推荐、先选片建房，再用长片观察打扰程度。iOS Safari、Android Chrome 和常用内置浏览器各记录系统及版本，核对中文键盘、安全区、长按粘贴、系统剪贴板与文件权限、首次出声、原生全屏、画中画、常亮和后台返回。用实际读屏器听焦点和状态，用两条网络核对同步、直传、切网与失败恢复。平台样本不能证明真实站点当天的播放授权和外链封面均可用。

## 场景验收

用独立的浏览器上下文模拟各成员；同配置下普通标签页共享成员身份，会触发连接替换。

### 聊天选集

运行 `pnpm test online-video --grep '聊天选集|YouTube 聊天分享|YouTube 移动端|YouTube 慢加载'`。从聊天发送合集推荐，检查候场和播放中的舞台尺寸、重复标题、按集筛选、换片取消与连播确认。另用手机成员向电脑房主推荐 YouTube 单片，核对加入待播、加载、开启跟随和打开另一张推荐的目录，检查后来消息不会挤走选集列表。短屏除检查 iframe 尺寸外，还要确认播放区和状态栏完整可见。常规回归使用受控平台响应。

2026-12-13 在本机 Chrome 用一条真实 B 站分享复测，目录共 47 集，默认第 2 集。视频解码为 1280 × 720，播放中打开选集前后视频区域均为 984 × 717，解码帧数由 35 增至 61。手机与平板为浏览器模拟视口。YouTube 平台实测见[点播记录](testing/online.md#youtube-点播)。

复测短链与推荐可运行 `pnpm test online-video --grep '三条分享|私有候选|推荐失败|仅发文字|隐藏聊天|切换横竖屏'`。两条哔哩哔哩 App 文案使用模拟短码，YouTube 使用固定 ID 和受控的 Data API 响应。对照[样本与真机清单](proposals/0004-video-sharing.md#验收与留档)。

- [共享解析](../packages/server/src/__tests__/unit/sharedRules.test.ts)与[来源测试](../packages/server/src/__tests__/unit/sourceHandler.test.ts)检查嵌套标题、多链接、短码、跳转目标和分 P。检查 HEAD 不带分享参数、不跟跳，再次识别不能使用旧候选。
- [服务端聊天测试](../packages/server/src/__tests__/unit/syncHandler.test.ts)同一场内七人重复发长短链，预期一次展开、一次详情、七条消息。还覆盖限流、缺密钥、重复重试、清聊、历史淘汰与关房后的迟到结果。
- [浏览器回归](../e2e/specs/online-video.chat.spec.ts)对照房主与成员卡片，检查推荐不创建播放器、可见卡片默认自动加载封面、隐藏聊天不请求图片、不发送来源页、坏图可关闭、刷新保留本机偏好、当前片和待播去重、换片失败保留进度。用同一房间连续切换 13 种窗口，断言输入框和操作可见、按钮至少 44 × 44、卡片不溢出、私有候选只识别一次。真机另测软键盘、读屏、放大字号和跨设备访问。
- [手机直传](../e2e/specs/p2p.spec.ts)在邀请发出后把视口从 390 × 420 缩到 320 × 270，同时检查输入框和「取消传输」完整可见。新增首次推荐引导时曾把后者挤出可视区，极矮窗口只隐藏空输入框上方的引导。

运行 `pnpm test --grep '首片发布晚到|待播|P1-07 目标文件' --workers=1` 可集中复测选片和恢复入口。[手机回归](../e2e/specs/mobile-layout.spec.ts)先拦住首片发布，打开换片面板并输入后再放行，核对输入和焦点。[待播回归](../e2e/specs/online-video.picker.spec.ts)覆盖推荐和加入待播不申请房主候选、双端分享与字幕保留、置顶和分集重识别、片尾稍后再说、本地换片及在线失败保留列表。[直传回归](../e2e/specs/p2p.spec.ts)在指定文件写入后切断完成确认，重连后从卡片打开已校验的文件，检查双方恢复可播放。

- 房间：总数含房主，第七人可加入，第八人被拒，空位可重入。建房、邀请失效后改密、从首页/链接加入、修改昵称、手动离开、短断后恢复、60 秒到期移交和手动移交归还。同名成员改名后，等房主和改名者都看到新昵称、本人编辑框关闭，再刷新检查编号和旧消息的归属。[邀请与回房](../e2e/specs/auth-security.spec.ts)从首页粘贴同号旧场链接，核对普通与免密邀请均被拒，手机按新邀请入房再回房仍显示同一场次编号与昵称。[迟到的确认](../packages/client/src/features/room/__tests__/roomRequests.test.ts)不得影响同号新场。
- [聊天确认与去重](../packages/server/src/__tests__/unit/syncHandler.test.ts)覆盖消息滚出可见历史后重试。浏览器[百条聊天回归](../e2e/specs/performance.spec.ts)在浏览器预置 99 条历史消息，真实发送第 100 条并等待输入框清空，核对消息总数、输入时的渲染开销和切换布局后的滚动位置。这样准备历史记录不会触发成员限频。
- 选片见 [链接与换片](../e2e/specs/online-video.picker.spec.ts)、[过时回复](../packages/client/src/features/player/__tests__/SourcePicker.test.tsx) 和 [本地拖放](../e2e/specs/room-interaction.spec.ts)。验证粘贴到房间会识别，粘贴到聊天只保留草稿，取消预览或拒绝替换不会中断原片。常规回归使用受控的平台响应、封面和 MP4。
- 用 `pnpm test --grep '长分 P|合集连播从|管理页窄屏筛选|管理员确认关房' --workers=1` 复测选择控件。[选集与倍速](../e2e/specs/online-video.series.spec.ts)覆盖 164 个分 P 的当前项定位、键盘选择、筛选后切换屏幕尺寸、清空与取消、从指定 P 连播、平板全屏以及片尾打开倍速菜单时继续切集。[管理页](../e2e/specs/admin.spec.ts)覆盖即时筛选、提交和重置查询、关房前必选原因与 Esc 只收起当前菜单。
- 播放：相同文件的 play/pause/seek、按住并拖动时两端均保持播放、松手单次跳转、暂停时点选、取消拖动、画面与时间轴上长按方向键只在抬键时同步一次、反向微调和失焦取消、触屏单点收放控件且不触发播放事件、触屏中央双击切换播放、鼠标中央双击全屏、两侧跳过、成员临时暂停及点播放恢复；快速连续播放/暂停的延迟原生事件及被中止的播放 Promise 不应导致误判为临时暂停或播放受限。同名同大小的不同影片不能跟随旧命令；换片/取消/恢复时旧 Worker 不回写。已有字幕的晚加入和重连应取得字幕，换片清除旧字幕。ASS 导入验证晚加入成员的实际活动字幕、时间、换行及对齐，个人字幕开关互相独立。
- 传输：房主可连续向两批成员各发两份邀请，每人单独响应。接受、拒绝、取消、重新分享、断线、进度停止、成功的完整哈希确认；129 MiB 禁用 OPFS 和保存选择器、注入试写与传输时的配额错误并重试 IndexedDB；130 MiB 从系统选择器入口取消后重选，验证已选文件在换片后仍然完整，并测试校验失败保留原文件。自动化以真实 FileSystemFileHandle 代替操作系统的选择对话框；132/516 MiB 验证 OPFS；256 MiB 通过浏览器下载并独立比对导出文件的 SHA-256。换片或关闭文档后验证回收。传输中的聊天及播放保持可操作。
- 设备：320px 短屏、手机、平板和桌面；标签切换、软键盘、安全区、横屏、触摸、键盘焦点、Escape、中文输入法和减少动态效果。
- 浏览器与网络：利用浏览器自动化测试本地视频格式、后台恢复、文件系统权限、常用大小的文件和可控的连接中断与恢复；组合负载性能按[性能规范](PERFORMANCE.md)测量。同机 Chromium E2E 验证流程与字节完整性，移动视口、CPU 与网络模拟不代表所有设备或 NAT 环境的实际表现。不要求实体设备或跨公网测试。

[中断后继续接收](testing/transfer.md#断点续传)用 `pnpm test --grep 'P2P 0005' --workers=1`，覆盖原卡与新邀请、实际续传字节、到期清理、分段损坏和暂存丢失。4 GiB 加 1 字节和 8 GiB 的续传为单独的大文件用例。

额外的大文件档位可用 `P2P_LARGE=1 pnpm test --grep "P2P (1024|4096)MiB" --workers=1` 复测 1 GiB 和 4 GiB 加 1 字节。预留至少 10 GiB 本地磁盘。

测试使用工程自带小 MP4。大文件用例通过追加合法 MP4 free box 扩展体积，覆盖全量 I/O 和存储路径，而不是模拟高分辨率解码负载。

## 管理与存储回归

- 运行 `pnpm test --grep 'P2P 复制任务编号' --workers=1`。通过受控 UDP 完成传输，核对分享卡、实时检索、复制诊断、关房与历史复查的编号和原始地址。用[跨层回归](../e2e/smoke/session-records.mjs)复测查回最近五笔以外的任务，核对默认排序及失败原文。用[历史查询单测](../packages/server/src/__tests__/unit/history.test.ts)复查旧 12 位编号和长场次中超出首页的分享。

- 运行 `bash e2e/smoke/deploy-guards.sh` 用本地 Git 和 Docker 替身复核排队、切换前有人进房、过时提交、快照失败及回滚。安装了 `flock` 的环境还会复测旧任务持锁检查时新提交到达。运行 `pnpm build` 后执行[双端复测](../e2e/smoke/room-restart.mjs) `node e2e/smoke/room-restart.mjs` 检查正常停服、观众先回、凭据轮换、快照覆盖和备份隔离。加 `--size` 连续写入 1440 次并比较库大小，加 `--crash` 模拟进程被杀，加 `--browser` 用两页真实播放本地样片，等两端都完成跳转且进度向前推进再重启，检查重连暂停、倍速、位置及再次跟播。[存储单测](../packages/server/src/__tests__/unit/recovery.test.ts)覆盖关房、权限、过期、原密钥恢复、历史统计保留和空房跳过重复保存。

- [登录保护](../packages/server/src/__tests__/unit/adminLogin.test.ts)覆盖禁用状态、来源检查、可信代理、并发、滚动失败窗口、IP 隔离、封禁到期与会话过期。浏览器用专用口令和内存库，不读取部署代理设置。容器测试 `pnpm smoke container <镜像标签>` 用一次性口令验证登录，检查邀请封面可读，重建容器再查原卷恢复的房间峰值和在线人数，结束时清理该卷。另启无网络、根目录只读的测试容器，在限额 2 MiB 的临时文件系统内验证 SQLite 空间不足的分类、自动恢复和补写顺序。生产冒烟在独立临时目录跑[异常退出与备份恢复](../e2e/smoke/database.mjs)。

- [管理页](../e2e/specs/admin.spec.ts)验证管理入口、登录后直达本场、实时和历史昵称查询、未登录拒绝、写操作来源、登录和退出、无观影连接、刷新和窄屏返回、断网禁用关房、关房响应丢失后只读查询、两端退出、其他标签页的回房入口清理与旧邀请失效。四个浏览器上下文先入房播放，模拟单个解码器等待，再打开管理页查异常与恢复。另以 132 MiB 影片在两人接收、一人排队时关房，核对四端退出、三笔取消和排队成员未被递补。
- [历史查询](../packages/server/src/__tests__/unit/history.test.ts)核对长场次跨页无重漏、全场统计、筛选与同毫秒排序。[管理快照](../packages/client/src/features/admin/__tests__/useAdminSnapshot.test.ts)验证本地日期边界、自动刷新、待确认操作、清理过期记录、隐藏标签和迟到响应。窄屏翻页用浏览器注入分页响应，检查页码、滚动位置与播放概况。
- [故障补写](../packages/server/src/__tests__/unit/journal.test.ts)用临时 SQLite 和可恢复写入错误复核同步投递失败、回执乱序、队满终态、补写再失败及在探测和多批提交中的并发停服。[生产构建联动测试](../e2e/smoke/session-records.mjs)通过真实 Socket 建房和加入，验证重复入房确认与未确认退场，模拟配额不足与迟到的取消，重复提交关房，对照两端回执、实时页、历史与日志，核对场次及任务编号、失败原文、房号、昵称和凭据隔离。
- [服务端](../packages/server/src/__tests__/unit/admin.test.ts)覆盖独占、版本 1 和 2 原地升级保留旧事件与任务、版本不匹配、倍速与反馈过期时的房主进度、模拟时间清理、同号新场、同数量换人或重试、两笔传输加一笔排队时并发关房、写入失败及恢复。播放器和接收端分别用受控时钟验证缓冲、纠偏、补报和写入停滞的边界。
- [生产恢复探针](../e2e/smoke/database.mjs)在关房意图提交后直接结束子进程。重开原库后核对实际结束时间未知、操作未确认，再备份、恢复到新文件并重复核对。单独执行用 `pnpm build && node e2e/smoke/database.mjs`。

## 服务端日志

- [日志回归](../packages/server/src/__tests__/unit/logger.test.ts)通过 Socket 处理器覆盖恢复与移交、拒绝原因、影片、跟随和分享状态，检查任务编号、诊断原文和字段白名单，确保凭据、心跳和测速不会输出。[片源回归](../packages/server/src/__tests__/unit/sourceHandler.test.ts)检查上游状态码、超时、合并换址及错误原文隔离。
- 轮转由 Docker 完成。用独立测试容器按[部署配置](DEPLOYMENT_GUIDE.md#配置级别和轮转)在根目录 `.env` 指定 `LOG_MAX_SIZE=20m` 和 `LOG_MAX_FILES=5`，再从启动 Compose 的进程注入 `LOG_MAX_SIZE=4k LOG_MAX_FILES=3`。用 `docker inspect --format '{{json .HostConfig.LogConfig}}' local-party` 核对实际值和压缩选项。反复建房和退房，日志总量超过单份大小时检查早期事件仍可查询，继续写入超过三份后检查旧事件被淘汰且最新事件仍可读取。测试期间不要在生产容器上修改阈值。

## 生产与组合负载

`pnpm perf` 和 `pnpm smoke` 不带任务名或加 `--list` 时只列出选项。运行性能测试和生产冒烟前先执行 `pnpm build`。容器冒烟需本机已有相应镜像，省略标签时使用 `local`。

| 命令 | 目标 |
| --- | --- |
| `pnpm perf sync` | 双端播放同步和网络延迟 |
| `pnpm perf opening` | 本地、直传与在线片源开播 |
| `pnpm perf room` | 房间和聊天交互 |
| `pnpm perf screening` | 首页、候场、确认选片到首帧 |
| `pnpm perf combined` | 播放、直传与资源限制的组合负载 |

采样次数、场景筛选和报告路径见[复测方法](PERFORMANCE.md#2026-12-12-工程复测方法)。

- `pnpm smoke production` 检查后端产物目录只有 `app.cjs`，用该文件和前端构建目录启动生产服务，验证根路径跳转、HTML 和 JS/CSS 的缓存、压缩、缺失资源 404、房间深链接、Socket 建房与加入、聊天确认和刷新恢复。从带场次的邀请页读取 PWA 清单，检查启动地址指向首页、独立窗口模式和三张图标的实际尺寸。[安卓安装与重新启动](research/reviews/2026-12-21-android-pwa.md#安卓真机待验)需另测。环境变量 `SMOKE_COMMIT` 可强制检查完整构建哈希与干净状态。
- `TAG=local docker compose build && pnpm smoke container local` 启动一个随机本机端口的临时容器，检查镜像健康状态、非 root 用户、应用目录只有 `app.cjs` 和 `public/`，验证外部请求无法查询房间数或排空、内部可以排空和恢复。随后对容器运行同一套页面和 Socket 冒烟，完成后删除测试容器。CI 用完整提交哈希替换 `local`。
- `PERF_REPEATS=5 PERF_OUTPUT=report.json pnpm perf room` 重复采样生产 UI。 `PERF_COMBINED_OUTPUT=combined.json pnpm perf combined` 生成实际 1080p 与 4K H.264 影片并覆盖 CPU / HTTP 网络节流、DataChannel、大文件、解码与磁盘释放，需 FFmpeg（libx264）。加 `PERF_STRESS_ALL=1` 才包含 4K / 516 MiB 受限组。超时时检查输出 JSON 的 `failure` 和 `progress`，对照[计时方法](PERFORMANCE.md#2026-12-12-工程复测方法)。
- 系统 Chromium 可通过 `PLAYWRIGHT_CHROMIUM` 用于局部非 P2P 调试；质量门禁使用项目安装的完整 Chromium。禁止使用模拟 DataChannel 结果替代真实传输。

`pnpm review:cinema` 从生产包创建真实四人房间、加载本地影片并拍摄双主题入口、候场、观影、分享、沉浸、手机及极短屏。可通过 `CINEMA_SCREENSHOTS` 指定输出目录、`CINEMA_VIDEO` 指定本地演示视频（默认工程的测试 MP4）。截图是实际浏览器结果，不作为跨系统像素比对门禁。
