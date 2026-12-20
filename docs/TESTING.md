# 测试与验收

[直连与跨网](testing/transfer.md) · [P2P 快速检查](#p2p-快速检查) · [在线片源和竖屏](testing/online.md) · [场景验收](#场景验收) · [管理与存储](#管理与存储回归) · [服务端日志](#服务端日志)

使用 .nvmrc 的 Node 和 package.json 指定的 pnpm，在根目录先执行 `pnpm install --frozen-lockfile`。首次执行 `pnpm test:install` 后运行 `pnpm verify`。移动视口与触屏输入由 Chromium 模拟；iOS WebKit、Android 实机、后台回收和不同运营商之间的连接需要相应设备另行验证。

测试使用项目固定版本的 Chromium；所有浏览器 E2E 使用项目固定的完整 Chromium 无头模式。默认单 worker，避免并行的多人解码与性能测试互相影响稳定播放采样。服务端与客户端使用专用测试端口 4310、4311，独立启动及关闭，不接触已开启的开发房间。

| 命令                               | 验证                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm lint`                        | 文档入口、提案登记、相对路径与锚点、双向 Socket 声明／发送／监听／文档检查、Oxlint、TypeScript、Shell 语法 |
| `pnpm typecheck`                   | TypeScript 7 检查 shared、前后端、构建与测试配置、单元测试和 E2E                                      |
| `pnpm test:unit`                   | 生命周期、播放策略、声明协议与状态、完整文件接收及权限                                                 |
| `pnpm test:quick`                  | 全量单测及四条 `@quick` 浏览器回归，单 worker，含小文件真实 WebRTC 直传                                 |
| `pnpm test:resume`                 | 续传相关单测与[浏览器存储故障回归](testing/transfer.md#断点续传)，不发送整部大文件                         |
| `pnpm test:coverage`               | 执行相同的单元测试，分包检查语句、分支、函数和行覆盖率，每项至少 70%                                    |
| `pnpm test:no-p2p`                 | 非传输 E2E：房间、播放、字幕、移动布局及性能不变量                                                     |
| `pnpm build`                       | 各包生产构建，后端只生成包含依赖的 `dist/app.cjs`                                                      |
| `pnpm test:p2p-network`            | [本地 UDP 网络回归](testing/transfer.md#本地-udp-网络回归)，原生与房间对照，真实 ICE、双向和单向丢包、迟到映射、恢复与文件校验 |
| `pnpm test --grep P2P --workers=1` | 真实 DataChannel，小文件完整性、取消重试、128–516 MiB 存储、导出校验、多成员排队及释放                 |
| `pnpm test`                        | 全部 E2E                                                                                               |
| `pnpm perf:screening`              | 生产首页首屏、提交到候场、确认文件到解码与首帧，见[改造对照](PERFORMANCE.md#动效实现) |
| `pnpm perf:room`                   | 构建后运行生产页面的性能探针，见 [性能规范](PERFORMANCE.md)                                            |

按改动范围选择验证。只改文档可运行 `node scripts/check-doc-links.mjs` 并核对相关内容。局部改动可运行相关 Vitest 文件，需要快速回归时用 `pnpm test:quick` 检查[断线只恢复一个席位](../e2e/specs/room-session.spec.ts)、[双端跟播和暂停](../e2e/specs/lifecycle.spec.ts)、[桌面端直传字节一致](../e2e/specs/p2p.spec.ts)和[管理关房回执丢失](../e2e/specs/admin.spec.ts)。只重跑这四条可用 `pnpm test --grep @quick --workers=1`。完整验收仍执行 `pnpm verify`。

## GitHub Actions

[主分支计数](../.github/workflows/verify-master.yml)只监听 `master` 的 push。每次推送计一次，同一次推送含多个提交也只计一次。工作流运行序号能被 3 整除时执行[完整测试](../.github/workflows/verify.yml)。重跑沿用原序号。`work` 推送、面向 `master` 或 `work` 的 PR 和手动运行 Verify 都执行完整测试，不参与计数。

完整测试并行运行三组检查，最多使用八台运行机。每台只运行一个 Playwright worker，避免争用端口和干扰播放采样。本地 `pnpm verify` 仍按顺序执行。

- `verify` 执行 lint、[部署保护检查](../e2e/smoke/deploy-guards.sh)、带覆盖率的单元测试、生产构建与冒烟、容器构建与冒烟。
- `e2e` 把常规浏览器测试分成四片。分母取自矩阵大小。例如 `pnpm test:no-p2p --workers=1 --shard=3/4` 只跑第三片。
- `p2p` 按场景分工，三组并行。复现单组时在仓库根目录执行下表命令。

| 命令 | 覆盖范围 |
| --- | --- |
| `pnpm run test:p2p:network` | 本地 UDP、关房、分片和暂存边界。只跑 UDP 对照仍用 `pnpm test:p2p-network` |
| `pnpm run test:p2p:ice` | 候选丢失、最后两次尝试重叠、断线恢复和失败后重新分享 |
| `pnpm run test:p2p:files` | 文件完整性、权限、存储、保存、多人排队与接收确认 |

新增直传用例保留标题中的 `P2P`。在用例或所属组标题末尾用 `@ice` 或 `@files` 标明场景。没有标签的归入 network，误用双标签时只进 ice。调整分组时给各命令追加 `--list`，按文件和完整标题检查三份清单互不重复且合起来与 `pnpm test --grep P2P --list` 一致。[分组实测](PERFORMANCE.md#流水线分组与耗时)

单个任务失败时其余任务继续，按任务名、分片编号或场景名上传失败现场。[自动部署](DEPLOYMENT_GUIDE.md#从推送到上线)独立执行，测试失败不会触发回滚。移动布局测试以可触达、焦点、视口几何与功能断言为准，截图仅用于诊断。

## 依赖维护

[工作区配置](../pnpm-workspace.yaml)的 `catalog` 统一管理 TypeScript、Node 类型、Vite、Vitest 和覆盖率插件。Node 类型与 [.nvmrc](../.nvmrc) 的主版本保持一致，Vitest 和覆盖率插件一起升级。安装时检查 peer 依赖，遇到未批准的依赖构建脚本会失败。目前只有 esbuild 需要执行安装脚本。

1. 运行 `pnpm -r outdated` 检查直接依赖，运行 `pnpm audit` 检查含间接依赖的已知安全公告。用 `pnpm -r why ws` 这样的命令定位具体引入路径。
2. 优先在上游允许的版本范围内更新。新版本发布满 24 小时后才参与常规解析。检查 `pnpm-lock.yaml` 的实际变化，运行 `pnpm dedupe --check` 确认能否合并重复版本。多个主版本共存时先核对各自的上游约束。
3. 用 `pnpm install --frozen-lockfile` 验证锁文件，复查 `pnpm audit`，然后执行 `pnpm verify`。改动测试工具时再跑 `pnpm test:coverage`。

## 静态检查与格式化

类型错误见[编译选项](../tsconfig.json)。协议字段缺值时省略该字段，内部状态需要显式清空时才把 `undefined` 纳入类型。

React 事件回调可以异步执行，仍需在回调内处理失败。检查规则见 [Oxlint](../.oxlintrc.json)。运行 `pnpm format` 会按 [Prettier 配置](../.prettierrc)整理整个仓库，包括 Tailwind 类名。

单独验证[协议检查器](../scripts/contracts.mjs)和文档锚点检查时，运行 `node --test scripts/check-contracts.test.mjs`。

运行 `node --test scripts/lsp.test.mjs` 可用项目源码复测 [TypeScript 查询脚本](../scripts/lsp.mjs)，覆盖跨包引用、路径别名、同名符号、类型与调用层级。脚本按次启动本地 TypeScript 服务，查询已保存的文件。[命令示例](../AGENTS.md#搜索代码)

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

`pnpm test:coverage` 在 `packages/client` 和 `packages/server` 各自的 `node_modules/.cache/coverage/` 生成 `index.html` 与 `coverage-final.json`，只统计本包源码。本地 `pnpm verify` 跑常规单测，不生成覆盖率报告或执行容器冒烟。可用 `pnpm --filter @local-party/client test:coverage --coverage.reportsDirectory="$WORK/client"` 单独指定一个包和报告位置。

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

本地 P2P 卡在建立连接时，先用[同页直连用例](../e2e/specs/transfer-limits.spec.ts)做对照。它不经过房间信令，也不依赖外部 STUN。第一条通过就用默认的 `pnpm verify`，超时再跑第二条。

```sh
pnpm test --grep 'P2P 协商 16384 B' --workers=1 --timeout=10000
P2P_ALL_INTERFACES=1 pnpm test --grep 'P2P 协商 16384 B' --workers=1 --timeout=10000
```

第一条超时、第二条通过时，用 `P2P_ALL_INTERFACES=1 pnpm verify`。两条都失败或传输开始后才报错时，保留日志继续排查。10 秒超时仅用于快速检查。

2026-12-12 在启用代理隧道的 Mac 上复测，禁用 Chromium 代理后仍超时。分别限制直连接口时，`utun` 失败，`en0` 成功。该开关通过虚拟媒体设备和测试许可让 ICE 尝试其他接口，应用不请求麦克风或摄像头，传输、写入和校验仍为真实过程。仅限隔离的本地测试（含大文件、组合负载和开场专项），CI 和部署保留默认设置。

## 工程回归

- [页面更新](../e2e/smoke/client-update.mjs) 随生产和容器冒烟执行。在 320px 视口模拟旧入口脚本，验证稍后提醒、真实断线重连、昵称保留、手动刷新更新，以及已移除的房间分包返回 404 后刷新恢复。[状态单测](../packages/client/src/stores/__tests__/useAppStore.test.ts) 覆盖同版、离房和回滚。
- [暂存边界](../e2e/specs/transfer-limits.spec.ts)在 Chromium 里中止真实 IndexedDB 事务，确认接收端只回报已提交字节。另模拟缺少数据库枚举接口的环境，重新进房后只回收遗留接收库及其标记，保留名称相近的其他数据库。
- [字幕](../e2e/specs/subtitle.spec.ts)从房主上传入口验证 WebVTT 首句误入文件头时能提示行号。房主、在场成员、晚加入者的原生轨道都应保留原文件名、两句对白和时间。
- [会话](../e2e/specs/room-session.spec.ts) 在 WebSocket 升级后分别推迟预确认、最终回执 8.45 秒，核对首页缓存、重试和对端人数。另在落盘后截断最终确认，检查恢复后只保留一个席位。还覆盖两轮主动离开、存储不可读／不可写／不可删除、配额耗尽。密码房邀请只在 fragment 携带凭据。
- [多人](../e2e/specs/multiplayer.spec.ts) 检查轮询与 WebSocket 实际数据、四方误选与重连、三方本地暂停及解码故障后接任。服务端和浏览器统一使用“可播放”汇总。
  - 四档倍速都等两端播放、就绪、定位结束且偏差不超过 250 ms 后开始采样。每 500 ms 采一次，1.75× 取 20 点，其他各取 5 点。偏差 P95 超过 250 ms、出现额外定位或定位计数丢失时，检查该用例 `test-results` 里的 `playback-drift.json`。
  - 房主播放中触发 `waiting` 且未定位、就绪度低于 3 时，将中断前的样本、两端状态、首次等待和成员首次定位时间写入 `buffering-*.json`。中断前偏差超限或成员提前定位仍报错。只有两端在 12 秒内恢复播放并回到 250 ms 内，才从第 2 秒重新采完整一轮。同档重采时再次缓冲即失败。详见[同步复测](PERFORMANCE.md#两人开播和跟随)。
- [生产慢加载](../e2e/smoke/delayed-offer.mjs) 阻塞房间分包，观察邀请和清聊，再释放页面并拒绝。纳入本地 `pnpm smoke:production`。[直传](../e2e/specs/p2p.spec.ts) 还覆盖同点重邀、写入设备文件后丢失确认、仅房主换片、跨标签锁、磁盘与旧 URL。成员刷新后重新接收同片时，两端须回到原暂停点并恢复 2/2 可播放。
- 隔离发布检查用 `bash e2e/smoke/deploy-guards.sh`，它使用本地 Git 克隆和 Docker 命令替身，验证拉取失败、本地改动、提交不符、手动快进、指定版本与本地领先等情形。当前部署脚本默认允许替换有活动房间的容器，保护用例显式指定 `ALLOW_ACTIVE_ROOMS=0`。隔离检查不会切换真实服务。
- 无障碍扫描使用单独的工具目录。按[性能探针](PERFORMANCE.md#2026-12-12-工程复测方法)创建临时目录 `$WORK`，执行 `npm install --prefix "$WORK/audit" --ignore-scripts --no-audit --no-save axe-core@4.14.1`。生产构建后运行 `AXE_PATH="$WORK/audit/node_modules/axe-core/axe.min.js" CINEMA_SCREENSHOTS="$WORK/screens" pnpm review:cinema`，保存截图、可访问树和 audit.json。按可见文字、读屏名称、层级、焦点顺序和关闭后返回位置复核。自动检查不能替代读屏器实听。

### 读屏与键盘复核

在两个独立浏览器上下文中建房和加入，用系统读屏器和键盘分别走一遍。与 `review:cinema` 输出的同名截图、可访问树和 axe 待判断项对照，记录系统、浏览器、读屏器和实际播报。

先跑 `pnpm test --grep 首页快捷建房`，在[平台样本](../e2e/specs/online-video.home.spec.ts)下核对长链、两种哔哩哔哩短链和 YouTube 的封面与标题。提交前只查询摘要，不创建房间、签发候选或请求播放。确认后只建房、发布一次，失败可在原房重试。再走以下流程。

1. 先在日场和夜场首页按标题导航，再进入候场。房间名应是一级标题，选片提示为二级标题。手机宽度下可听到品牌、房间人数和成员按钮中的人数。
2. 选片后依次聚焦换片和分享影片。播报名称包含可见文字。双人房用 Enter 直接邀请按钮上的对象。三人及以上用 Enter 打开面板，按 Tab 到达选择框和确认按钮，按 Escape 关闭，焦点回到触发按钮。短屏和减少动效模式也要能完成操作。
3. 点自己的名字直接编辑，Esc 退出后焦点回到名字。房主点「移交」在同一行确认，换片后旧确认失效。检查手机清聊和移除贴底，桌面居中，取消后焦点回到原按钮。
4. 暂停在同一位置发出邀请，拒绝后重发。卡片按接收者、时间和同秒顺序区分。用键盘打开合并标记时，播报的卡片应是屏幕滚到并获得焦点的那一笔，播放位置不变。接收者只有一处接受和拒绝入口。

## 从建房到开播的验收

[提案 0011](proposals/0011-screening-interaction.md#验收) · [界面规范](DESIGN.md) · [19 种窗口与改名对照](research/reviews/2026-12-19-screening/README.md#正式客户端复测)

用 `pnpm test screening- --workers=1` 跑下表，包含一条真实直传。完整验收另跑 `pnpm verify`，覆盖恢复、授权、多人排队和原有平台样本。生产构建后按[复测入口](research/reviews/2026-12-19-screening/README.md#复测入口)检查 76 个页面状态，配合上面的 `pnpm review:cinema` 复核明暗主题、邀请、已放片、分享面板和接收卡。性能测量单独跑，避开并行浏览器与构建。

录屏用生产客户端开两个独立浏览器上下文，电脑 1280 × 800 和触屏 390 × 844 轮流做房主。各录一条从昵称输入到移交后继续播放的完整路径。原速看操作是否及时，慢放看画面中段、终点与清理。另让媒体请求晚于封面飞行结束，检查等候期间和揭幕后的画面。性能计时另开一轮，关闭录屏。

连播要从第一集片尾实际进入下一集。对第二集媒体响应另加 450 毫秒延迟，逐帧对照视频内容、时间与标题，检查旧画面只在新画面到达后消失。减速播放录屏方便发现闪黑，不能据此判断帧率。

| 正式客户端入口 | 重点复核 |
| --- | --- |
| [首页、邀请与候场](../e2e/specs/screening-entry.spec.ts) | 默认只请求一张图。连续点按不同位置，核对余光共存、上限、尾迹转向及回收。[极短屏进房](../e2e/specs/screening-handoff.spec.ts)核对原位淡入和打断。外观、减少动效与强制颜色均保留操作。静置后动画暂停，昵称交互可续播，密码不参与。窄屏与横屏点邀请直接复制，检查无弹窗、顶栏反馈和剪贴板受限时的手动复制框。核对仅写入纯网址，用独立访客打开进入同场。核对草稿不变，房间网址原样显示，免密链接拦截和旧场次失效。[剪贴板授权迟到](../packages/client/src/features/room/__tests__/RoomInviteButton.test.tsx)时检查免密链接是否过期。[一次拖入多份或空文件](../e2e/specs/room-interaction.spec.ts)保留正在填写的地址。 |
| [私下选片](../e2e/specs/screening-picker.spec.ts) | 校验只发生在对应草稿，迟到权限不能抢回焦点。失败、长标题和坏封面保留取消与恢复入口。320 × 270 仍可填写链接、读到聊天草稿、核对本地文件。已放片时往返横竖屏并模拟键盘收起，换片焦点仍在可视区。 |
| [到场、改名与移交](../e2e/specs/screening-members.spec.ts) | 第一位朋友飞近后再让两位朋友连续进入，原伙伴不消失，欢迎语原位合并成两人。检查手机迎客提示的落点与退场、确认后的行位移和最终房主顺序。窄栏中文组词、长昵称、出错、取消和移交均可见，切换标签、侧栏或重连不重播。[保存昵称](../packages/client/src/features/room/__tests__/RoomPanel.test.tsx)后在按钮挂载时归还焦点，用户已转到聊天框时保留输入焦点。 |
| [聊天与推荐](../e2e/specs/screening-chat.spec.ts) | 旧消息、重复推荐与隐藏封面不触发误导动画。双方按同一集判断，换片在原卡确认。鼠标和触屏连点取消清聊，检查暂停、草稿、焦点及回车重开。[单测](../packages/client/src/components/ui/overlayMotion.test.ts)另查异步关闭和其他位置的操作。 |
| [封面与首帧](../e2e/specs/screening-chat.spec.ts) | 两端等待飞行完成。封面抵达后、首帧前开启减少动效，检查投影立即清除。中途检查封面仍可见，点播放立即撤下。阻塞视频响应时保留暗封面，放行后核对揭幕和副本清理。 |
| [待播与片尾](../e2e/specs/screening-queue.spec.ts) | 新增回弹，置顶、删除不回弹。可播放数和分享定位反馈能结束，减少动效仍可定位。同名分集置顶保留焦点，列表独立滚动。删除末项返回入口。连播优先，稍后再说保留待播。 |
| [播放器](../e2e/specs/screening-player.spec.ts) | 阻塞下一集响应，确认保留画面与时间，标题和来源已完成交替。放行后临时画布回收，进度恢复可用。[本地首片回执](../e2e/specs/mobile-layout.spec.ts)在换片面板打开后才到时，草稿仍在，退出仍聚焦原换片按钮。触屏片名及分 P 不横滚，点详情并旋屏保留原片。连播中打开画面外控件，等三秒核对画面与控件分离、进度连续，见[平台局限](research/reviews/2026-12-20-mobile-video.md)。默认模式等控制栏隐去，分别点进度条、分享标记和同排的画面中央，只有最后一次暂停。减少动效下快进至片尾，换集后清除跳转提示。手机连播中移交，核对双方暂停位置、画面不清空、新房主继续播放。窄屏、全屏、等待和字幕重试保留操作。匹配原件和房主回房时，长文件名可用方向键滚动，能完整显示时跳过该焦点。在[触屏双点](../e2e/specs/video-controls.spec.ts)和[延迟点击](../packages/client/src/features/player/__tests__/VideoStage.test.tsx)确认全屏切换不会误播。另见[手机安全区](../e2e/specs/mobile-safe-area.spec.ts)。 |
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

- 房间：总数含房主，第七人可加入，第八人被拒，空位可重入。建房、邀请失效后改密、从首页/链接加入、修改昵称、手动离开、短断后恢复、60 秒到期移交和手动移交归还。刷新后已有聊天仍显示正确归属。[邀请与回房](../e2e/specs/auth-security.spec.ts)从首页粘贴同号旧场链接，核对普通与免密邀请均被拒，手机按新邀请入房再回房仍显示同一场次编号与昵称。[迟到的确认](../packages/client/src/features/room/__tests__/roomRequests.test.ts)不得影响同号新场。
- [聊天确认与去重](../packages/server/src/__tests__/unit/syncHandler.test.ts)覆盖消息滚出可见历史后重试。浏览器[百条聊天回归](../e2e/specs/performance.spec.ts)逐条等待服务端确认、输入框清空，再提交下一条，最后核对消息总数和输入时的渲染开销。
- 选片见 [链接与换片](../e2e/specs/online-video.picker.spec.ts)、[过时回复](../packages/client/src/features/player/__tests__/SourcePicker.test.tsx) 和 [本地拖放](../e2e/specs/room-interaction.spec.ts)。验证粘贴到房间会识别，粘贴到聊天只保留草稿，取消预览或拒绝替换不会中断原片。常规回归使用受控的平台响应、封面和 MP4。
- 用 `pnpm test --grep '长分 P|合集连播从|管理页窄屏筛选|管理员确认关房' --workers=1` 复测选择控件。[选集与倍速](../e2e/specs/online-video.series.spec.ts)覆盖 164 个分 P 的当前项定位、键盘选择、筛选后切换屏幕尺寸、清空与取消、从指定 P 连播、平板全屏以及片尾打开倍速菜单时继续切集。[管理页](../e2e/specs/admin.spec.ts)覆盖即时筛选、提交和重置查询、关房前必选原因与 Esc 只收起当前菜单。
- 播放：相同文件的 play/pause/seek、按住并拖动时两端均保持播放、松手单次跳转、暂停时点选、取消拖动、画面与时间轴上长按方向键只在抬键时同步一次、反向微调和失焦取消、中央双击全屏、两侧跳过、成员临时暂停及点播放恢复；快速连续播放/暂停的延迟原生事件及被中止的播放 Promise 不应导致误判为临时暂停或播放受限。同名同大小的不同影片不能跟随旧命令；换片/取消/恢复时旧 Worker 不回写。已有字幕的晚加入和重连应取得字幕，换片清除旧字幕。ASS 导入验证晚加入成员的实际活动字幕、时间、换行及对齐，个人字幕开关互相独立。
- 传输：房主可连续向两批成员各发两份邀请，每人单独响应。接受、拒绝、取消、重新分享、断线、进度停止、成功的完整哈希确认；129 MiB 禁用 OPFS 和保存选择器、注入试写与传输时的配额错误并重试 IndexedDB；130 MiB 从系统选择器入口取消后重选，验证已选文件在换片后仍然完整，并测试校验失败保留原文件。自动化以真实 FileSystemFileHandle 代替操作系统的选择对话框；132/516 MiB 验证 OPFS；256 MiB 通过浏览器下载并独立比对导出文件的 SHA-256。换片或关闭文档后验证回收。传输中的聊天及播放保持可操作。
- 设备：320px 短屏、手机、平板和桌面；标签切换、软键盘、安全区、横屏、触摸、键盘焦点、Escape、中文输入法和减少动态效果。
- 浏览器与网络：利用浏览器自动化测试本地视频格式、后台恢复、文件系统权限、常用大小的文件和可控的连接中断与恢复；组合负载性能按[性能规范](PERFORMANCE.md)测量。同机 Chromium E2E 验证流程与字节完整性，移动视口、CPU 与网络模拟不代表所有设备或 NAT 环境的实际表现。不要求实体设备或跨公网测试。

[中断后继续接收](testing/transfer.md#断点续传)用 `pnpm test --grep 'P2P 0005' --workers=1`，覆盖原卡与新邀请、实际续传字节、到期清理、分段损坏和暂存丢失。4 GiB 加 1 字节和 8 GiB 的续传为单独的大文件用例。

额外的大文件档位可用 `P2P_LARGE=1 pnpm test --grep "P2P (1024|4096)MiB" --workers=1` 复测 1 GiB 和 4 GiB 加 1 字节。预留至少 10 GiB 本地磁盘。

测试使用工程自带小 MP4。大文件用例通过追加合法 MP4 free box 扩展体积，覆盖全量 I/O 和存储路径，而不是模拟高分辨率解码负载。

## 管理与存储回归

- [登录保护](../packages/server/src/__tests__/unit/adminLogin.test.ts)覆盖禁用状态、来源检查、可信代理、并发、滚动失败窗口、IP 隔离、封禁到期与会话过期。浏览器用专用口令和内存库，不读取部署代理设置。容器测试 `pnpm smoke:container <镜像标签>` 用一次性口令验证登录，重建容器再查原卷历史，结束时清理该卷。另启无网络、根目录只读的测试容器，在限额 2 MiB 的临时文件系统内验证 SQLite 空间不足的分类、自动恢复和补写顺序。生产冒烟在独立临时目录跑[异常退出与备份恢复](../e2e/smoke/database.mjs)。

- [管理页](../e2e/specs/admin.spec.ts)验证管理入口、登录后直达本场、实时和历史昵称查询、未登录拒绝、写操作来源、登录和退出、无观影连接、刷新和窄屏返回、断网禁用关房、关房响应丢失后只读查询、两端退出、其他标签页的回房入口清理与旧邀请失效。四个浏览器上下文先入房播放，模拟单个解码器等待，再打开管理页查异常与恢复。另以 132 MiB 影片在两人接收、一人排队时关房，核对四端退出、三笔取消和排队成员未被递补。
- [历史查询](../packages/server/src/__tests__/unit/history.test.ts)核对长场次跨页无重漏、全场统计、筛选与同毫秒排序。[管理快照](../packages/client/src/features/admin/__tests__/useAdminSnapshot.test.ts)验证本地日期边界、自动刷新、待确认操作、清理过期记录、隐藏标签和迟到响应。窄屏翻页用浏览器注入分页响应，检查页码、滚动位置与播放概况。
- [故障补写](../packages/server/src/__tests__/unit/journal.test.ts)用临时 SQLite 和可恢复写入错误复核同步投递失败、回执乱序、队满终态、补写再失败及在探测和多批提交中的并发停服。[生产构建联动测试](../e2e/smoke/session-records.mjs)通过真实 Socket 建房和加入，验证重复入房确认与未确认退场，模拟配额不足与迟到的取消，重复提交关房，对照两端回执、实时页、历史与日志，核对昵称、房号及敏感字段隔离。
- [服务端](../packages/server/src/__tests__/unit/admin.test.ts)覆盖独占、版本 1 和 2 原地升级保留旧事件与任务、版本不匹配、倍速与反馈过期时的房主进度、模拟时间清理、同号新场、同数量换人或重试、两笔传输加一笔排队时并发关房、写入失败及恢复。播放器和接收端分别用受控时钟验证缓冲、纠偏、补报和写入停滞的边界。
- [生产恢复探针](../e2e/smoke/database.mjs)在关房意图提交后直接结束子进程。重开原库后核对实际结束时间未知、操作未确认，再备份、恢复到新文件并重复核对。单独执行用 `pnpm build && node e2e/smoke/database.mjs`。

## 服务端日志

- [日志回归](../packages/server/src/__tests__/unit/logger.test.ts)通过 Socket 处理器覆盖恢复与移交、拒绝原因、影片、跟随和分享状态，检查敏感字段、心跳和测速不会输出。[片源回归](../packages/server/src/__tests__/unit/sourceHandler.test.ts)检查上游状态码、超时、合并换址及错误原文隔离。
- 轮转由 Docker 完成。用独立测试容器按[部署配置](DEPLOYMENT_GUIDE.md#配置级别和轮转)在根目录 `.env` 指定 `LOG_MAX_SIZE=20m` 和 `LOG_MAX_FILES=5`，再从启动 Compose 的进程注入 `LOG_MAX_SIZE=4k LOG_MAX_FILES=3`。用 `docker inspect --format '{{json .HostConfig.LogConfig}}' local-party` 核对实际值和压缩选项。反复建房和退房，日志总量超过单份大小时检查早期事件仍可查询，继续写入超过三份后检查旧事件被淘汰且最新事件仍可读取。测试期间不要在生产容器上修改阈值。

## 生产与组合负载

- `pnpm smoke:production` 检查后端产物目录只有 `app.cjs`，用该文件和前端构建目录启动生产服务，验证根路径跳转、HTML 和 JS/CSS 的缓存、压缩、缺失资源 404、房间深链接、Socket 建房与加入、聊天确认和刷新恢复。环境变量 `SMOKE_COMMIT` 可强制检查完整构建哈希与干净状态。
- `TAG=local docker compose build && pnpm smoke:container local` 启动一个随机本机端口的临时容器，检查镜像健康状态、非 root 用户、应用目录只有 `app.cjs` 和 `public/`，验证外部请求无法查询房间数或排空、内部可以排空和恢复。随后对容器运行同一套页面和 Socket 冒烟，完成后删除测试容器。CI 用完整提交哈希替换 `local`。
- `PERF_REPEATS=5 PERF_OUTPUT=report.json pnpm perf:room` 重复采样生产 UI。 `PERF_COMBINED_OUTPUT=combined.json pnpm perf:combined` 生成实际 1080p 与 4K H.264 影片并覆盖 CPU / HTTP 网络节流、DataChannel、大文件、解码与磁盘释放，需 FFmpeg（libx264）。加 `PERF_STRESS_ALL=1` 才包含 4K / 516 MiB 受限组。超时时检查输出 JSON 的 `failure` 和 `progress`，对照[计时方法](PERFORMANCE.md#2026-12-12-工程复测方法)。
- 系统 Chromium 可通过 `PLAYWRIGHT_CHROMIUM` 用于局部非 P2P 调试；质量门禁使用项目安装的完整 Chromium。禁止使用模拟 DataChannel 结果替代真实传输。

`pnpm review:cinema` 从生产包创建真实四人房间、加载本地影片并拍摄双主题入口、候场、观影、分享、沉浸、手机及极短屏。可通过 `CINEMA_SCREENSHOTS` 指定输出目录、`CINEMA_VIDEO` 指定本地演示视频（默认工程的测试 MP4）。截图是实际浏览器结果，不作为跨系统像素比对门禁。
