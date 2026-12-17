# 测试与验收

使用 .nvmrc 的 Node 和 package.json 指定的 pnpm，在根目录先执行 `pnpm install --frozen-lockfile`。首次执行 `pnpm test:install` 后运行 `pnpm verify`。移动视口与触屏输入由 Chromium 模拟；iOS WebKit、Android 实机、后台回收和不同运营商之间的连接需要相应设备另行验证。

测试使用项目固定版本的 Chromium；所有浏览器 E2E 使用项目固定的完整 Chromium 无头模式。默认单 worker，避免并行的多人解码与性能测试互相影响稳定播放采样。服务端与客户端使用专用测试端口 4310、4311，独立启动及关闭，不接触已开启的开发房间。

| 命令                               | 验证                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm lint`                        | 文档及 research 相对路径与锚点、双向 Socket 声明／发送／监听／文档检查、Oxlint、TypeScript、Shell 语法 |
| `pnpm typecheck`                   | TypeScript 7 检查 shared、前后端、构建与测试配置、单元测试和 E2E                                      |
| `pnpm test:unit`                   | 生命周期、播放策略、声明协议与状态、完整文件接收及权限                                                 |
| `pnpm test:quick`                  | 全量单测及四条 `@quick` 浏览器回归，单 worker，含小文件真实 WebRTC 直传                                 |
| `pnpm test:coverage`               | 执行相同的单元测试，分包检查语句、分支、函数和行覆盖率，每项至少 70%                                    |
| `pnpm test:no-p2p`                 | 非传输 E2E：房间、播放、字幕、移动布局及性能不变量                                                     |
| `pnpm build`                       | 各包生产构建，后端只生成包含依赖的 `dist/app.cjs`                                                      |
| `pnpm test --grep P2P --workers=1` | 真实 DataChannel，小文件完整性、取消重试、128–516 MiB 存储、导出校验、多成员排队及释放                 |
| `pnpm test`                        | 全部 E2E                                                                                               |
| `pnpm perf:room`                   | 构建后运行生产页面的性能探针，见 [性能规范](PERFORMANCE.md)                                            |

日常改动先跑相关 Vitest 文件，再用 `pnpm test:quick` 检查[断线只恢复一个席位](../e2e/specs/room-session.spec.ts)、[双端跟播和暂停](../e2e/specs/lifecycle.spec.ts)、[桌面端直传字节一致](../e2e/specs/p2p.spec.ts)和[管理关房回执丢失](../e2e/specs/admin.spec.ts)。只重跑这四条可用 `pnpm test --grep @quick --workers=1`。完整验收仍执行 `pnpm verify`。

[GitHub Actions](../.github/workflows/deploy.yml) 对 `work`、`master` 和面向这两个分支的 PR 并行运行三组检查，最多使用八台运行机。每台只运行一个 Playwright worker，避免争用端口和干扰播放采样。本地 `pnpm verify` 仍按顺序执行。

- `verify` 执行 lint、[部署保护检查](../e2e/smoke/deploy-guards.sh)、带覆盖率的单元测试、生产构建与冒烟、容器构建与冒烟。
- `e2e` 把常规浏览器测试分成五片。例如 `pnpm test:no-p2p --workers=1 --shard=3/5` 只跑第三片。
- `p2p` 把真实 WebRTC 测试分成两片。例如 `pnpm test --grep P2P --workers=1 --shard=1/2` 只跑第一片。

分片总数取自各自的矩阵大小。失败时保留同组其他分片的运行结果，按任务及分片编号上传失败现场。只有三组全部通过的 `master` 才可[自动部署](DEPLOYMENT_GUIDE.md#从推送到上线)。移动布局测试以可触达、焦点、视口几何与功能断言为准，截图仅用于诊断。

## 依赖维护

[工作区配置](../pnpm-workspace.yaml)的 `catalog` 统一管理 TypeScript、Node 类型、Vite、Vitest 和覆盖率插件。Node 类型与 [.nvmrc](../.nvmrc) 的主版本保持一致，Vitest 和覆盖率插件一起升级。安装时检查 peer 依赖，遇到未批准的依赖构建脚本会失败。目前只有 esbuild 需要执行安装脚本。

1. 运行 `pnpm -r outdated` 检查直接依赖，运行 `pnpm audit` 检查含间接依赖的已知安全公告。用 `pnpm -r why ws` 这样的命令定位具体引入路径。
2. 优先在上游允许的版本范围内更新。新版本发布满 24 小时后才参与常规解析。检查 `pnpm-lock.yaml` 的实际变化，运行 `pnpm dedupe --check` 确认能否合并重复版本。多个主版本共存时先核对各自的上游约束。
3. 用 `pnpm install --frozen-lockfile` 验证锁文件，复查 `pnpm audit`，然后执行 `pnpm verify`。改动测试工具时再跑 `pnpm test:coverage`。

## 静态检查与格式化

类型错误见[编译选项](../tsconfig.json)。协议字段缺值时省略该字段，内部状态需要显式清空时才把 `undefined` 纳入类型。

React 事件回调可以异步执行，仍需在回调内处理失败。检查规则见 [Oxlint](../.oxlintrc.json)。运行 `pnpm format` 会按 [Prettier 配置](../.prettierrc)整理整个仓库，包括 Tailwind 类名。

单独验证[协议检查器](../scripts/contracts.mjs)和文档锚点检查时，运行 `node --test scripts/check-contracts.test.mjs`。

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

## 单机检查与跨网排查

先点失败卡上的「复制详情」。优先看以「发送端」「接收端」开头的两份 ICE 快照。后面「本机、对端」的参照方为「已确认」一行标出的报告端。两端会收到同一份结果，最先报告失败的一方不一定是故障来源。聊天室正常只证明能连到房间服务器。即使双方都能进房，两个浏览器之间也可能没有可用的直连路径。

| 卡片上看到的进度 | 日志中的 `checkpoint` | 接下来查什么 |
| --- | --- | --- |
| 还没完成连接协商 | `description` | 对照两端版本、SDP 和服务器是否转发了 offer、answer。查看对端是否断线、页面被挂起或浏览器拒绝了协商。 |
| 一端未发现或未收到候选 | `local_candidates`、`remote_candidates` | 先看报告端和收集状态，再对照服务器的两端候选消息数。零条也可能是描述中已有候选。 |
| 已交换地址，仍没有直连路径 | `host_only`、`ice` | 先做下面的单机 STUN 检查，换一端网络对照。代理、VPN、UDP 受限、不同 NAT 的映射与过滤规则都可能影响结果。 |
| 网络已连通，文件通道还没打开 | `channel` | ICE 检查已通过，检查浏览器版本、连接状态与数据通道。 |
| 已开通道，发送端尚未发出第一片，或接收端未收到第一片 | `send`、`first_chunk` | 先发小文件。留意读文件失败、通道上限、首片大小。已确认 0 B 也可能出现在建连成功之后。 |
| 传输中断、等下一片、等写入确认 | `interrupted`、`next_chunk`、`ack` | 对照已提交、通道缓冲和已确认字节。发送端仅凭缺少确认无法区分去程、写入和回程问题。检查网络切换、设备休眠和另一端状态。 |
| 到达多于写入、收齐等待校验保存、发送端等待最终结果 | `write`、`commit`、`receipt` | 检查接收端站点配额、磁盘和房间连接。可尝试「选择保存位置并接收」。发完只说明分片已交给浏览器。 |

每端显示最近上报的轮次和 ICE 状态。路径数来自浏览器最近一次 `getStats()` 的 `candidate-pair` 条目，按地址组合计数，同一路径多次探测只算一组。「探测」表示发出过请求，「收到应答」表示这些组里至少收到一次回应的组数，「连通」统计浏览器标记为成功的组合。「收到对端探测」单独统计有入站请求（`requestsReceived > 0`）的地址组合。它和本端发出的请求可以走不同路径。两端独立采样，时间可以不同。没有统计时不推断为零。以下情况可在单机复查。

- 只看到一端报告，另一端标注「未收到诊断」。缺报不能证明对方断网。先核对双方版本、页面是否挂起和房间连接状态。
- 同一轮两端都取得了映射地址、均发出探测却无应答时，再看两端「收到对端探测」。若一端大于零，说明该端至少观察到过对方的请求，仍可能没有可用的双向路径。两端都是零，说明采样的地址组合里都没有观察到入站请求。缺报时无法判断。这些结果都不足以认定运营商、代理或路由器拦截。
- 单条候选被拒绝，浏览器继续尝试其余候选。运行 `pnpm test --grep 'P2P 浏览器拒绝错误候选|P2P 双方没有可用候选' --workers=1`，第一项先插入一条畸形候选，确认 Chromium 拒绝它后同一分享仍可完成。第二项禁用全部直连路径，确认失败卡可复制两端的最后一轮快照。
- 每端的 STUN 报错和被拒绝候选数跨轮累计。错误按配置中的服务与错误码去重，未知服务只显示「未识别服务」。未报告错误也可能是浏览器没有提供事件。

如果接收端报「本机 host+srflx / 对端 host」，本轮接收端已经获得映射地址，发送端只观察到主机候选。先保持接收端网络不变，切换发送端网络重试。若方向相反，优先切换接收端。主机候选可能包含可直连的公网 IPv6。某个 STUN 请求报 701 也可以与其他请求成功并存。对照卡片里的最后映射轮次，区分从未见到映射候选、早期轮次见到但本轮未见两种情况。仅凭失败卡无法认定某个服务、NAT 或运营商有故障。

明确的存储、校验、读文件等错误直接看原因、`step` 和 `failure`。用卡片末尾的分享日志编号查[服务端告警](DEPLOYMENT_GUIDE.md#服务端日志)。不需要发送邀请链接、完整 WebRTC 日志或地址。

**只有一台电脑时**，在项目根目录分别执行以下检查。

```sh
pnpm test --grep 'P2P.*@quick' --workers=1
pnpm diagnose:p2p
pnpm test --grep 'P2P 双方没有可用候选|P2P 首轮候选|P2P 传输中' --workers=1
```

1. 第一条用两个独立的 Chromium 上下文，经过真实房间邀请、协商、文件传输和 SHA-256 比对。两端共享本机网络。若失败，先做下节同页对照。
2. [单机诊断](../e2e/smoke/diagnose-p2p.mjs)使用项目的 Chromium，对[应用使用的每个 STUN 地址](../packages/client/src/features/transfer/rtcConfig.ts)分别收集最多 30 秒。只连配置中的 STUN 服务，不建房、不读视频、不打印 IP。换到手机热点再跑一次，比较两份输出。`host=1` 表示观察到本机候选，`srflx=1` 表示发现了映射地址。701 表示浏览器报告该 STUN 地址不可达，单个服务报错不会中止应用直连。未发现映射仍可能通过局域网或公网 IPv6 直连，找到映射也不保证双方能互通。这个检查依赖外部网络，不计入 CI。
3. [直连与恢复回归](../e2e/specs/p2p.spec.ts)在真实 Chromium 上分别验证以下情况。其他停滞与恢复见[计时和脱敏单测](../packages/client/src/features/transfer/__tests__/TransferSession.test.ts)。
   - 首轮丢弃双方独立的候选消息，复查同一分享第二轮实际连通。另一次对整笔分享的两条连接禁用所有可用路径，核对 15 秒提示、两次重试、45 秒超时、双方失败卡及重新分享成功。
   - 传输 8 MiB 影片时暂缓写入确认，在接收端注入 ICE 失败通知，检查重新协商、原通道完成传输和整片校验。故障通知由测试模拟，没有切换物理网卡。
   - 分别切断房主、成员的房间 WebSocket，检查对端卡片从等待重连回到发送或接收，原页面无需再次接受，最终同一张卡完成传输。房间重连可能在 HTTP 轮询阶段就已完成。

**验证指定的两个网络**需要同时在线的两个端点。可用电脑和手机打开同一 HTTPS 部署，保持页面在前台。先在同一个非访客 Wi-Fi 上传一段小视频，再让手机关闭 Wi-Fi，改用移动数据，重新入房后用同一文件对照。若有两台电脑，保持一端不变，只把另一端切到手机热点。同网成功、跨网失败时优先排查两张网络间的路径。同网也失败时检查访客网络、无线客户端隔离、设备的 VPN 和防火墙设置。为避免已经匹配，第二次使用新房间。小文件成功后再试超过 128 MiB 的视频。先后接入不同网络的单机检查无法代替这组验证。没有可用直连路径时，本项目没有 TURN 中继，需换网络或各自打开同一文件。

**重叠连接回归**　运行 `pnpm test --grep '最后两次尝试重叠|双方没有可用候选' --workers=1`。前两个用例分别仅放行第 1 或第 2 次重试的地址。第 1 次重试的地址等到第 2 轮描述送达后再放行。两端都应只出现一张卡、一个选择和确认，发送字节等于文件大小，完成后两条连接都关闭。另见[竞态、重入和清理](../packages/client/src/features/transfer/__tests__/TransferSession.test.ts)和[服务端的轮次与 3 秒期限](../packages/server/src/__tests__/unit/p2pHandler.test.ts)。

2026-12-16 同机 Chromium 通过正常房间入口对照旧分支 `2dedb4e` 与重叠版本。首轮使用无响应的地址。仅第一次重试可用且映射消息延迟 13 秒时，旧分支超时，重叠版本约 31 秒完成。第一次重试收不到地址、仅最后一次可用且地址延迟 16 秒时，把原来的 12 秒等待延长至 15 秒会超时，重叠版本约 44 秒完成。两次接收的文件均通过完整 SHA-256 校验。这些人为控制的消息延迟用于检查时间边界，不能据此估算真实异网成功率。

2026-12-16 在同机 Chromium 的两个页面中用本地模拟 STUN 及受控的候选消息做了对照。以下实验没有经过真实的移动运营商网络。

- 只放行映射候选，将地址指向本机真实 WebRTC 端口，发送端收集已完成。每轮都延迟 19 秒才交给两端时，旧版重启两次后超时，调整后首轮约 21 秒传完。首轮延迟 16 秒、后续各延迟 13 秒时，旧版约 41 秒传完，调整后首轮约 18 秒传完。成功传输均核对了 4,728,957 字节视频的 SHA-256。计时和超时边界见[会话回归](../packages/client/src/features/transfer/__tests__/TransferSession.test.ts)。
- 模拟首轮和第一次重启后的映射均不可达，第二次重启后的有效映射再延迟 10 秒交付，约 39 秒传完并通过 SHA-256 校验。
- 双方取得映射地址，但把各条路径都指向本机无响应的 UDP 端口。两次重启均更换了映射，约 45 秒后失败，双方均无应答，双方「收到对端探测」也均为 0 组，文件仍为 0 字节，卡片建议同网对照。见[失败卡回归](../packages/server/src/__tests__/unit/p2pHandler.test.ts)。

2026-12-15 在同机 Chromium 中用两个手机视口检查了以下情况。两次都通过正常的分享与接受操作开始，未使用真实异网。

- 暂存服务器发往两端的独立候选消息，在第 18 秒放行。第 15 秒出现等待原因。因发送端仍在收集地址，同一轮协商继续进行，放行后首轮连通。接收端 4,728,957 字节的文件与发送端 SHA-256 一致，画面为 1080 × 1920。
- 本机模拟一个不响应的 STUN 服务，另外只给接收端返回测试用映射地址。将两端收到的候选指向本机无响应的 UDP 端口，保留候选类型。第 15 秒卡片显示仅发送端缺少映射。重启两次后约 45 秒超时，接收端同时报 `host+srflx / host`、701、未创建通道和 0 B。双方均提示先换发送端网络，服务端只在接收端见到映射候选，最后一次在第二次重启。另一次在同样的条件下从发送端报告超时。放大聊天后展开详情，滑到底部可复制含日志编号的内容，解除限制后原卡重新分享成功。该实验验证诊断和建议的方向，不能推断现场运营商或路由器的具体限制。

2026-12-14 在同机 Chromium 的两个独立上下文中做了两项受控检查。拦住服务器到浏览器的独立 ICE 消息时，服务端记录两个方向各转发一次，失败卡显示对端候选为空，复制内容与服务端日志编号一致。另一次保留真实 DataChannel，延迟接收端第一次写入，15 秒时两端同为 0 B，发送端提示等待确认，接收端提示已到达但等待写入。放行后双方都撤下提示，完成校验并恢复 2/2 可播放。这些现象无法推断现场哪条网络受限。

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
- [多人](../e2e/specs/multiplayer.spec.ts) 检查轮询与 WebSocket 实际数据、四方误选与重连、三方本地暂停及解码故障后接任。服务端和浏览器统一使用“可播放”汇总。播放精度的固定采样与性能分布见[性能规范](PERFORMANCE.md)。
- [生产慢加载](../e2e/smoke/delayed-offer.mjs) 阻塞房间分包，观察邀请和清聊，再释放页面并拒绝。纳入本地 `pnpm smoke:production`。[直传](../e2e/specs/p2p.spec.ts) 还覆盖同点重邀、写入设备文件后丢失确认、仅房主换片、跨标签锁、磁盘与旧 URL。成员刷新后重新接收同片时，两端须回到原暂停点并恢复 2/2 可播放。
- 隔离发布检查用 `bash e2e/smoke/deploy-guards.sh`，它使用本地 Git 克隆和 Docker 命令替身，验证拉取失败、本地改动、提交不符、手动快进、指定版本与本地领先等情形。当前部署脚本默认允许替换有活动房间的容器，保护用例显式指定 `ALLOW_ACTIVE_ROOMS=0`。隔离检查不会切换真实服务。
- 无障碍扫描使用单独的工具目录。按[性能探针](PERFORMANCE.md#2026-12-12-工程复测方法)创建临时目录 `$WORK`，执行 `npm install --prefix "$WORK/audit" --ignore-scripts --no-audit --no-save axe-core@4.14.1`。生产构建后运行 `AXE_PATH="$WORK/audit/node_modules/axe-core/axe.min.js" CINEMA_SCREENSHOTS="$WORK/screens" pnpm review:cinema`，保存截图、可访问树和 audit.json。按可见文字、读屏名称、层级、焦点顺序和关闭后返回位置复核。自动检查不能替代读屏器实听。

### 读屏与键盘复核

在两个独立浏览器上下文中建房和加入，用系统读屏器和键盘分别走一遍。与 `review:cinema` 输出的同名截图、可访问树和 axe 待判断项对照，记录系统、浏览器、读屏器和实际播报。

1. 先在日场和夜场首页按标题导航，再进入候场。房间名应是一级标题，选片提示为二级标题。手机宽度下可听到品牌、房间人数和成员按钮中的人数。
2. 选片后依次聚焦换片和分享影片。播报名称包含可见文字。用 Enter 打开面板，按 Tab 到达选择框和确认按钮，按 Escape 关闭，焦点回到触发按钮。短屏和减少动效模式也要能完成操作。
3. 暂停在同一位置发出邀请，拒绝后重发。卡片按接收者、时间和同秒顺序区分。用键盘打开合并标记时，播报的卡片应是屏幕滚到并获得焦点的那一笔，播放位置不变。接收者只有一处接受和拒绝入口。

## 场景验收

用独立的浏览器上下文模拟各成员；同配置下普通标签页共享成员身份，会触发连接替换。

### 聊天选集

运行 `pnpm test online-video --grep '聊天选集|YouTube 聊天分享|YouTube 移动端|YouTube 慢加载'`。从聊天发送合集推荐，检查候场和播放中的舞台尺寸、重复标题、按集筛选、换片取消与连播确认。另用手机成员向电脑房主推荐 YouTube 单片，核对加入待播、加载、开启跟随和打开另一张推荐的目录，检查后来消息不会挤走选集列表。短屏除检查 iframe 尺寸外，还要确认播放区和状态栏完整可见。常规回归使用受控平台响应。

2026-12-13 在本机 Chrome 用一条真实 B 站分享复测，目录共 47 集，默认第 2 集。视频解码为 1280 × 720，播放中打开选集前后视频区域均为 984 × 717，解码帧数由 35 增至 61。手机与平板为浏览器模拟视口。YouTube 平台实测见[点播记录](#youtube-点播)。

复测短链与推荐可运行 `pnpm test online-video --grep '三条分享|私有候选|推荐失败|仅发文字|隐藏聊天|切换横竖屏'`。两条哔哩哔哩 App 文案使用模拟短码，YouTube 使用固定 ID 和受控的 Data API 响应。对照[样本与真机清单](proposals/0004-video-sharing.md#验收与留档)。

- [共享解析](../packages/server/src/__tests__/unit/sharedRules.test.ts)与[来源测试](../packages/server/src/__tests__/unit/sourceHandler.test.ts)检查嵌套标题、多链接、短码、跳转目标和分 P。检查 HEAD 不带分享参数、不跟跳，再次识别不能使用旧候选。
- [服务端聊天测试](../packages/server/src/__tests__/unit/syncHandler.test.ts)同一场内七人重复发长短链，预期一次展开、一次详情、七条消息。还覆盖限流、缺密钥、重复重试、清聊、历史淘汰与关房后的迟到结果。
- [浏览器回归](../e2e/specs/online-video.spec.ts)对照房主与成员卡片，检查推荐不创建播放器、可见卡片默认自动加载封面、隐藏聊天不请求图片、不发送来源页、坏图可关闭、刷新保留本机偏好、当前片和待播去重、换片失败保留进度。用同一房间连续切换 13 种窗口，断言输入框和操作可见、按钮至少 44 × 44、卡片不溢出、私有候选只识别一次。真机另测软键盘、读屏、放大字号和跨设备访问。
- [手机直传](../e2e/specs/p2p.spec.ts)在邀请发出后把视口从 390 × 420 缩到 320 × 270，同时检查输入框和「取消传输」完整可见。新增首次推荐引导时曾把后者挤出可视区，极矮窗口只隐藏空输入框上方的引导。

运行 `pnpm test --grep '首片发布晚到|待播|P1-07 目标文件' --workers=1` 可集中复测选片和恢复入口。[手机回归](../e2e/specs/mobile-layout.spec.ts)先拦住首片发布，打开换片面板并输入后再放行，核对输入和焦点。[待播回归](../e2e/specs/online-video.spec.ts)覆盖推荐和加入待播不申请房主候选、双端分享与字幕保留、置顶和分集重识别、片尾稍后再说、本地换片及在线失败保留列表。[直传回归](../e2e/specs/p2p.spec.ts)在指定文件写入后切断完成确认，重连后从卡片打开已校验的文件，检查双方恢复可播放。

- 房间：总数含房主，第七人可加入，第八人被拒，空位可重入。建房、邀请失效后改密、从首页/链接加入、修改昵称、手动离开、短断后恢复、5 秒后房主移交。刷新后已有聊天仍显示正确归属。[邀请与回房](../e2e/specs/auth-security.spec.ts)从首页粘贴同号旧场链接，核对普通与免密邀请均被拒，手机按新邀请入房再回房仍保留同一代号。[迟到的确认](../packages/client/src/features/room/__tests__/roomRequests.test.ts)不得影响同号新场。
- [聊天确认与去重](../packages/server/src/__tests__/unit/syncHandler.test.ts)覆盖消息滚出可见历史后重试。浏览器[百条聊天回归](../e2e/specs/performance.spec.ts)逐条等待服务端确认、输入框清空，再提交下一条，最后核对消息总数和输入时的渲染开销。
- 选片见 [链接与换片](../e2e/specs/online-video.spec.ts)、[过时回复](../packages/client/src/features/player/__tests__/SourcePicker.test.tsx) 和 [本地拖放](../e2e/specs/room-interaction.spec.ts)。验证粘贴到房间会识别，粘贴到聊天只保留草稿，取消预览或拒绝替换不会中断原片。常规回归使用受控的平台响应、封面和 MP4。
- 用 `pnpm test --grep '长分 P|合集连播从|管理页窄屏筛选|管理员确认关房' --workers=1` 复测选择控件。[选集与倍速](../e2e/specs/online-video.spec.ts)覆盖 164 个分 P 的当前项定位、键盘选择、筛选后切换屏幕尺寸、清空与取消、从指定 P 连播、平板全屏以及片尾打开倍速菜单时继续切集。[管理页](../e2e/specs/admin.spec.ts)覆盖即时筛选、提交和重置查询、关房前必选原因与 Esc 只收起当前菜单。
- 播放：相同文件的 play/pause/seek、按住并拖动时两端均保持播放、松手单次跳转、暂停时点选、取消拖动、画面与时间轴上长按方向键只在抬键时同步一次、反向微调和失焦取消、中央双击全屏、两侧跳过、成员临时暂停及点播放恢复；快速连续播放/暂停的延迟原生事件及被中止的播放 Promise 不应导致误判为临时暂停或播放受限。同名同大小的不同影片不能跟随旧命令；换片/取消/恢复时旧 Worker 不回写。已有字幕的晚加入和重连应取得字幕，换片清除旧字幕。ASS 导入验证晚加入成员的实际活动字幕、时间、换行及对齐，个人字幕开关互相独立。
- 传输：房主可连续向两批成员各发两份邀请，每人单独响应。接受、拒绝、取消、重新分享、断线、进度停止、成功的完整哈希确认；129 MiB 禁用 OPFS、注入实际写入错误并重试 IndexedDB；130 MiB 从系统选择器入口取消后重选，验证已选文件在换片后仍然完整，并测试校验失败保留原文件。自动化以真实 FileSystemFileHandle 代替操作系统的选择对话框；132/516 MiB 验证 OPFS；256 MiB 通过浏览器下载并独立比对导出文件的 SHA-256。换片或关闭文档后验证回收。传输中的聊天及播放保持可操作。
- 设备：320px 短屏、手机、平板和桌面；标签切换、软键盘、安全区、横屏、触摸、键盘焦点、Escape、中文输入法和减少动态效果。
- 浏览器与网络：利用浏览器自动化测试本地视频格式、后台恢复、文件系统权限、常用大小的文件和可控的连接中断与恢复；组合负载性能按[性能规范](PERFORMANCE.md)测量。同机 Chromium E2E 验证流程与字节完整性，移动视口、CPU 与网络模拟不代表所有设备或 NAT 环境的实际表现。不要求实体设备或跨公网测试。

额外的大文件档位可用 `P2P_LARGE=1 pnpm test --grep "P2P (1024|4096)MiB" --workers=1` 复测 1 GiB 和 4 GiB 加 1 字节。预留至少 10 GiB 本地磁盘。

测试使用工程自带小 MP4。大文件用例通过追加合法 MP4 free box 扩展体积，覆盖全量 I/O 和存储路径，而不是模拟高分辨率解码负载。

## 管理与存储回归

- [登录保护](../packages/server/src/__tests__/unit/adminLogin.test.ts)覆盖禁用状态、来源检查、可信代理、并发、滚动失败窗口、IP 隔离、封禁到期与会话过期。浏览器用专用口令和内存库，不读取部署代理设置。容器测试 `pnpm smoke:container <镜像标签>` 用一次性口令验证登录，重建容器再查原卷历史，结束时清理该卷。另启无网络、根目录只读的测试容器，在限额 2 MiB 的临时文件系统内验证 SQLite 空间不足的分类、自动恢复和补写顺序。生产冒烟在独立临时目录跑[异常退出与备份恢复](../e2e/smoke/database.mjs)。

- [管理页](../e2e/specs/admin.spec.ts)验证匿名拒绝、写操作来源、登录和退出、无观影连接、刷新和窄屏返回、断网禁用关房、关房响应丢失后只读查询、两端退出、其他标签页的回房入口清理与旧邀请失效。四个浏览器上下文先入房播放，模拟单个解码器等待，再打开管理页查异常与恢复。另以 132 MiB 影片在两人接收、一人排队时关房，核对四端退出、三笔取消和排队成员未被递补。
- [历史查询](../packages/server/src/__tests__/unit/history.test.ts)核对长场次跨页无重漏、全场统计、筛选与同毫秒排序。[管理快照](../packages/client/src/features/admin/__tests__/useAdminSnapshot.test.ts)验证本地日期边界、自动刷新、待确认操作、清理过期记录、隐藏标签和迟到响应。窄屏翻页用浏览器注入分页响应，检查页码、滚动位置与播放概况。
- [故障补写](../packages/server/src/__tests__/unit/journal.test.ts)用临时 SQLite 和可恢复写入错误复核同步投递失败、回执乱序、队满终态、补写再失败及在探测和多批提交中的并发停服。[生产构建联动测试](../e2e/smoke/session-records.mjs)通过真实 Socket 建房和加入，验证重复入房确认与未确认退场，模拟配额不足与迟到的取消，重复提交关房，对照两端回执、实时页、历史与匿名日志，检查隐私字段。
- [服务端](../packages/server/src/__tests__/unit/admin.test.ts)覆盖独占、版本 1 和 2 原地升级保留旧事件与任务、版本不匹配、倍速与反馈过期时的房主进度、模拟时间清理、同号新场、同数量换人或重试、两笔传输加一笔排队时并发关房、写入失败及恢复。播放器和接收端分别用受控时钟验证缓冲、纠偏、补报和写入停滞的边界。
- [生产恢复探针](../e2e/smoke/database.mjs)在关房意图提交后直接结束子进程。重开原库后核对实际结束时间未知、操作未确认，再备份、恢复到新文件并重复核对。单独执行用 `pnpm build && node e2e/smoke/database.mjs`。

## 哔哩哔哩点播

### 离线网络专项

- `pnpm test:bilibili` 单独跑片源、历史、原生播放控制器单测及不涉及 YouTube 的在线点播浏览器回归。用例放在常规测试目录，`pnpm verify` 和 CI 已经分别通过单测和非 P2P 浏览器测试执行，无需重复调用专项命令。
- `pnpm test:bilibili:stress` 在独立房间重复三轮首个请求挂起、单端手动重试、双端 403。服务端拦截平台接口，浏览器拦截封面、媒体请求，未匹配的外部 HTTP 请求会被阻止。日常验证不调用真实平台。
- [片源测试](../packages/server/src/__tests__/unit/sourceHandler.test.ts)对识别、取址和换址注入 429、503、无效 JSON 和超时，核对失败保留原片、允许重试，七人同时换址只产生一次模拟上游调用。[控制器测试](../packages/client/src/features/player/playback/PlaybackController.test.ts)以可控时钟验证跳转后停滞、慢速下载、离线恢复、重复错误、暂停和片尾。重复 100 次相同错误不会重复上报本次故障。
- [浏览器回归](../e2e/specs/online-video.spec.ts)挂起房主首个 CDN 请求，检查换址一次、健康成员保留原地址、两端真实解码且进度差小于 0.5 秒。管理页验证自动与手动恢复分类、平均用时及历史匿名性。

### 覆盖范围

[服务端单测](../packages/server/src/__tests__/unit/sourceHandler.test.ts) 覆盖输入、权限、过期候选、换片、并发刷新去重、请求与成员统计、首帧恢复到实际跟随的耗时。[播放器单测](../packages/client/src/features/player/playback/PlaybackController.test.ts) 验证换址期间的原生事件隔离、恢复、移交和旧请求失效。[快照测试](../packages/client/src/stores/__tests__/useAppStore.test.ts) 覆盖重连、字幕更新和同一影片新版本的地址选择。`pnpm test online-video` 从正常选片入口运行[浏览器回归](../e2e/specs/online-video.spec.ts)。Playwright 的测试服务预加载[平台响应样本](../e2e/fixtures/bilibili.mjs)，浏览器以工程 MP4 模拟 CDN 的 206 和 403，不依赖平台在线。双端用例还会从管理页核对单端换址恢复与首次共同开播的时间线，并检查管理响应不含片名、候选封面、视频 ID 和播放地址。取消自动识别后的预览只留下识别结果，不显示放映进度。`pnpm test online-video --grep 看板区分` 单独复测来源筛选、成员加载失败与手动重试、换片失败保留原进度、窄屏展示和关房后的匿名历史。

B 站连播用 `pnpm test online-video --grep 连播` 从粘贴入口验证普通单片、合集与分 P、片尾暂停变速、回拖与模拟后台播完、手机和桌面房主提前换集及回看、末集停止、平板网页全屏、手机暂停、播放权限拒绝与首帧连续 403。首两条地址返回 403 时双端应合并取址，第三条正常时自动播放，第三条仍失败时显示手动重试。服务端[片源测试](../packages/server/src/__tests__/unit/sourceHandler.test.ts)覆盖目录校验、失败处理和过期请求。[片尾提示回归](../packages/client/src/features/player/__tests__/SeriesBanner.test.tsx)核对确认中短暂缓冲、回拖和断线、确认前自然结束、恢复后手动继续与暂停回包、取消加载。外网与真机需按[验收案例](../research/2026-12-13-bilibili-autoplay.md#从用户入口验收)另测。

运行 `pnpm test --grep '手机成员刷新并重选同一文件|哔哩哔哩成员刷新后|手机成员待授权时'`。在[触屏模拟](../e2e/specs/mobile-safe-area.spec.ts)中分别刷新静音跟随、静音且临时暂停的成员页面。重选同片后检查首次播放调用即为静音，临时暂停时等本人点击才播放。原页授权提示出现和消失时检查草稿、焦点、阅读位置与视频尺寸。[哔哩哔哩](../e2e/specs/online-video.spec.ts)使用离线样片。另用 iOS Safari、Android Chrome 验证锁屏、系统回收、实际声音与软键盘，手动刷新只模拟页面重建。

手机回归模拟首帧时长为 0、缺失 `loadeddata` 和有声播放受限，检查补报、只读进度条、静音跟随及开启声音。成员临时暂停后房主快进只更新画面。房间暂停期间成员点播放，应回到跟随状态并等待房主开播。[本地文件回归](../e2e/specs/multiplayer.spec.ts)检查房主拖动前后暂停画面、普通成员的操作权限、三端成员列表和聊天记录。控制器单测还覆盖连续跳转、换址和重连错过跳转、元数据延迟与静音播放也被拒绝。

### 暂停后从邀请链接进房

`pnpm test online-video --grep '暂停后手机入房'` 模拟两台手机忽略预加载，其中一台还忽略首次主动加载。房主停在第 10 秒后两人加入，再跳到第 20 秒。核对自动加载、提示时间、点击后只加载本机、三端暂停画面一致和恢复播放。[播放器界面单测](../packages/client/src/features/player/__tests__/VideoStage.test.tsx)检查慢网络下延后提示与换片清理，控制器单测检查重复的 `suspend` 事件、仅有元数据时重载和最新定位。

小米自带浏览器仍需真机验收。用同一手机分别在系统浏览器和 Chrome 打开邀请链接，先让房主保持暂停，再测试播放中加入。暂停时应自动出帧或能点击加载，期间房主拖动时取最新位置。确认手机没有提前出声、没有进入「临时暂停」，出帧后计入可播放人数，房主开播后自动跟随。

### 实测记录

2026-12-12 使用 `BV1WJyFzvEzD` 在旧版复现进度差。移动触屏模拟页面自行拖到 02:04，房主连续快进后拖到 00:34，成员仍停在 02:04。新版在本地生产构建用三个独立 Chromium 会话复测。房主和一位成员使用桌面页面，另一位使用移动触屏模拟。三端均解码 720p，显示 3/3 可播放。模拟手机点暂停，所有人看到该成员「临时暂停」。房主先拖到 02:04，再拖回 00:34，手机分别停在 124.01 和 33.99 秒，另外两端继续播放。手机点播放后，房主、模拟手机、另一位成员的同次采样分别为 37.66、37.63、37.50 秒。房主暂停时三端均暂停。

旧版复现时两端均已就绪。时长为零导致上报被拒是在受控测试中复现，未取得用户手机的媒体事件记录。真机需对照系统浏览器与 Chrome，检查房间可播放人数、画面控件及实际进度。

仅在需要验证真实平台时，执行 `pnpm build` 后手动运行 `pnpm test:bilibili:live`。若 Node 环境需使用已有 HTTP 代理，可加 `--use-env-proxy`。脚本启动临时生产房间，用两个 Chromium 上下文从「粘贴选片」开始，检查首播、音视频解码、同步暂停、跳至约 82% 的未缓冲位置和恢复播放。可指定另一条公开长视频链接，例如 `node e2e/smoke/bilibili.mjs https://www.bilibili.com/video/BV1PnnK61E6r/`。只打印状态码、字节区间和解码统计。会产生真实流量，不纳入 CI。

2026-12-13 用生产构建从「粘贴选片」输入调研两条 BV 详情页。两个 Chromium 会话都能解码 1280 × 720 视频与音频，同步暂停后拖到约 82%，均收到新的 206 分段响应并恢复播放。`BV1wLyTzHEHN` 首次未在 60 秒内双端就绪，复测通过，恢复后取样约 972 秒。`BV1Uqga6eEDk` 恢复后取样约 693 秒。首次失败未捕获明确的外部响应原因。上述播放结果与[真实短域跳转和详情验证](proposals/0004-video-sharing.md#平台实测与边界)分开记录。

2026-12-12 在同一云环境使用生产构建复测，两个 Chromium 会话均通过房间界面选片或跟随。默认样本 `BV1B7411m7LV` 第 1 P 解码为 1080p，跳至约 484 秒。`BV1PnnK61E6r` 返回单段 `mp4720`，首次未在 20 秒内双端就绪，复测两端均解码为 720p，跳至约 4514 秒。两条样本跳转时均收到新的 206 响应并恢复音视频播放。换用自动识别入口后再次验证 `BV1PnnK61E6r`，预览时房主浏览器成功解码封面，成员尚未加载影片。确认后两端均解码 720p 并通过同步暂停、跳转和恢复播放。这些结果无法推断跨公网、真机或整片播放的稳定性。平台限制和故障样本见[前期调研](../research/multi-video-sources/bilibili/README.md)。

## 竖屏影片

运行 `pnpm test --grep '竖片播放时'`，在[手机触摸回归](../e2e/specs/mobile-safe-area.spec.ts)中发送 12 条消息，确认底部上拉放大、翻看历史、标题栏下拉还原、按钮切换、短屏输入、全屏退出和旋转后保留视频、进度与草稿。连续改变视口时，浏览器可能先触发滚动，再通知消息列表尺寸发生变化。测试分别检查读到末尾时继续显示最新消息、翻看历史时不跳到底部。[本地文件测试](../packages/client/src/features/player/__tests__/localMedia.test.ts)覆盖只有音轨可用和画面尺寸迟到。

2026-12-15 模拟 390 × 844 手机，原生竖片在空输入框显示首次引导时，旧布局的消息列表高 69 像素，调整后高 131 像素，上拉后高 389 像素。另在 390 × 651 手机模拟 YouTube 竖片，嵌入区已达到最小可用高度。放大聊天会暂时收起画面，消息列表从 177 增至 470 像素，还原后仍是原播放器。用同一段竖片对照，测试环境 Chromium 加载 H.265 版时就绪状态为 4，画面却为 0 × 0。新页面提示无法读取画面，转为 H.264 后正确显示竖片。浏览器对 H.265 的支持因设备而异。这项检查与网络直连分开。

运行 `pnpm test online-video --grep '竖屏推荐|竖屏全屏'`。[浏览器回归](../e2e/specs/online-video.spec.ts)在原生播放器和 YouTube 替身中解码带 440 Hz 测试音的 [270 × 480 色条](../e2e/test-assets/portrait.mp4)。检查聊天推荐与普通短链、全屏图标与 iframe 不相交、手机和平板竖持时不调用系统全屏、桌面系统全屏、请求被拒绝时网页展开。成员在全屏内开启跟随，Web Audio 采样检查退出前后均有非静音信号，保留原 iframe 与音量。再换回横片检查布局和聊天草稿。

[服务端回归](../packages/server/src/__tests__/unit/sourceHandler.test.ts)检查宽高来自同一次查询、正方形和无效数据。[原生播放器回归](../packages/client/src/features/player/__tests__/VideoStage.test.tsx)覆盖仅支持视频接管的浏览器、解码尺寸变化、竖持时绕开系统旋转、模拟返回手势退出和横持后系统全屏。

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

真机待验收。在 Android 浏览器、iPhone、iPad 与电脑上分别从原链接和聊天推荐进入。竖持点右下角全屏，检查方向、字幕、安全区和跟随按钮。手动旋转、退回房间、切换横片，检查没有重播、静音或误发暂停。支持 `CloseWatcher` 的设备还要在操作官方控件后试一次系统返回手势。浏览器工具栏可能保留。

## YouTube 点播

2026-12-13 从聊天发送公开视频后，服务器成功返回 1:46 的片长，封面解码为 320 × 180。浏览器已加载官方 IFrame API 和嵌入页，播放器内部脚本在 60 秒时仍未完成，旧版释放 iframe 会中断请求。另行请求同版本 `base.js`，HTTP 200 但在 65 秒内未收完 802482 字节。用不含房间逻辑的独立嵌入页对照，约 147 秒时同一个脚本报 `ERR_CONNECTION_CLOSED`。仅凭密钥有效、缩略图或 HTTP 状态不能判定可播。

保留原 iframe 后，同一条聊天分享在 Chrome 默认网络设置下有一次嵌入页脚本中途断连，另一次主脚本用时约 74 秒。后一次从创建 iframe 到就绪约 76 秒，点击播放后约 33 秒看到画面，解码宽度 640 像素，进度持续前进，暂停成功。独立测试进程禁用 QUIC 和 HTTP/2 后也有主脚本耗时约 148 秒才开播的情况，未修改设备网络设置。两轮均在房主端实际播放后暂停，再让独立的手机尺寸浏览器加入。等待 200 秒仍未见「开启跟随」，房主端随后也出现加载异常，未验证真实双端持续播放。[播放器回归](../packages/client/src/features/player/youtube/YouTubePlayer.test.tsx)模拟第 95 秒才就绪，验证保留原 iframe、恢复播放、手动重试和清理旧事件。

2026-12-13 在本机 Chrome 的两个独立上下文中使用真实 Data API。390 × 844 成员从聊天发送同一视频的短链、带时间和列表参数的 watch、Shorts 和 embed 形式，电脑房主收到同一标题和 22:24 时长，待播只加入一次。开启封面后成功解码 320 像素宽的缩略图。放入房间后两端均成功请求官方脚本及嵌入页，但未在 20 秒内就绪，重试仍超时。另用单独页面加载官方嵌入页，超过两分钟没有出现可播放画面。更换为另一条 1 分 46 秒的公开样本，在仅本次测试禁用 QUIC 和 HTTP/2 的独立 Chrome 进程中重试，已解码 640 像素宽的画面并播放超过两秒。未修改网站的网络协议或系统代理。下述常规测试使用受控播放器。

`pnpm test --grep YouTube` 在独立房间服务和 Chromium 上运行[浏览器回归](../e2e/specs/online-video.spec.ts)。测试服务使用[Data API 样本](../e2e/fixtures/youtube.mjs)，测试页面用[播放器替身](../e2e/fixtures/youtube-player.js)在 iframe 内实际播放工程 MP4，保留真实计时、解码和 Socket 通信。覆盖密钥无效、配额耗尽或限流时只提示房主、哔哩哔哩双端继续同步且可换片，以及封面预览、首次跟随、前后跳转、成员临时暂停、跳转纠正与恢复跟随、倍速、移交、晚加入、脚本和播放器错误、重试、切回本地或哔哩哔哩。[控制器单测](../packages/client/src/features/player/youtube/YouTubePlayback.test.ts)覆盖缓冲、过期会话、授权和重连。[服务端单测](../packages/server/src/__tests__/unit/sourceHandler.test.ts)检查平台返回值、权限、未配置密钥时零外部请求和分平台限流。[本地生产冒烟](../e2e/smoke/production.mjs)在无密钥环境验证提示，检查浏览器没有加载 YouTube 资源。

真实平台验收需[配置服务端密钥](DEPLOYMENT_GUIDE.md#youtube-点播)，用 `pnpm dev` 或目标 HTTPS 部署打开两个独立浏览器会话。此项会调用平台并消耗配额，未纳入 `pnpm verify`。

1. 房主先选本地影片，尝试识别已删除、禁止嵌入或直播链接，确认失败保留原片。再粘贴一条有权共同观看、至少两分钟的公开 YouTube 点播链接，核对封面、标题与时长，确认换片。
2. 成员开启跟随，房主在官方播放器点播放，确认两端实际播放后为 2/2 可播放。遇到自动播放限制时用成员端授权入口。分别在播放和暂停时由房主前跳至约 90 秒、退回约 10 秒，再切换两端均支持的倍速。记录两端实际时间差、缓冲及广告影响。
3. 成员自行暂停，确认房主继续播放。房主跳转，确认成员只更新画面并保持暂停。成员点播放后自动对齐最新进度，刷新后需再次开启跟随。检查换片后旧播放器停止，手机横竖屏、全屏和侧栏切换不遮挡控件。单端网络故障应能重试。记录浏览器与网络环境，不记录密钥、邀请令牌或媒体地址。

2026-12-12 合并后在生产构建做了三项复测。

- 移除密钥后，粘贴 YouTube 链接不会发出平台请求。房主在六种视口尺寸（包括 320 × 480 和 568 × 320）均可看到完整的「暂不支持」提示。
- 保持哔哩哔哩测试片双端播放，先移除密钥，再使用无效测试密钥调用真实 Google 接口（HTTP 400）。两次只提示房主，双端播放继续，随后同步跳转至第 9 秒。配额耗尽使用受控响应验证。
- 清空密钥后另用真实哔哩哔哩样本 `BV1B7411m7LV`，两端均解码 1080p、暂停、跳至未缓冲的约 484 秒并恢复播放。

使用测试样本另行验证了密码房邀请加入，第三方脚本加载前地址栏已清除邀请令牌。开发云环境缺少有效平台密钥，且访问官方播放器脚本时代理返回 HTTP 403。真实 YouTube 播放、广告、地区和设备兼容性仍待验收。

## 服务端日志

- [日志回归](../packages/server/src/__tests__/unit/logger.test.ts)通过 Socket 处理器覆盖恢复与移交、拒绝原因、影片、跟随和分享状态，检查敏感字段、心跳和测速不会输出。[片源回归](../packages/server/src/__tests__/unit/sourceHandler.test.ts)检查上游状态码、超时、合并换址及错误原文隔离。
- 轮转由 Docker 完成。用独立测试容器按[部署配置](DEPLOYMENT_GUIDE.md#配置级别和轮转)在根目录 `.env` 指定 `LOG_MAX_SIZE=20m` 和 `LOG_MAX_FILES=5`，再从启动 Compose 的进程注入 `LOG_MAX_SIZE=4k LOG_MAX_FILES=3`。用 `docker inspect --format '{{json .HostConfig.LogConfig}}' local-party` 核对实际值和压缩选项。反复建房和退房，日志总量超过单份大小时检查早期事件仍可查询，继续写入超过三份后检查旧事件被淘汰且最新事件仍可读取。测试期间不要在生产容器上修改阈值。

## 生产与组合负载

- `pnpm smoke:production` 检查后端产物目录只有 `app.cjs`，用该文件和前端构建目录启动生产服务，验证根路径跳转、HTML 和 JS/CSS 的缓存、压缩、缺失资源 404、房间深链接、Socket 建房与加入、聊天确认和刷新恢复。环境变量 `SMOKE_COMMIT` 可强制检查完整构建哈希与干净状态。
- `TAG=local docker compose build && pnpm smoke:container local` 启动一个随机本机端口的临时容器，检查镜像健康状态、非 root 用户、应用目录只有 `app.cjs` 和 `public/`，验证外部请求无法查询房间数或排空、内部可以排空和恢复。随后对容器运行同一套页面和 Socket 冒烟，完成后删除测试容器。CI 用完整提交哈希替换 `local`。
- `PERF_REPEATS=5 PERF_OUTPUT=report.json pnpm perf:room` 重复采样生产 UI。 `PERF_COMBINED_OUTPUT=combined.json pnpm perf:combined` 生成实际 1080p 与 4K H.264 影片并覆盖 CPU / HTTP 网络节流、DataChannel、大文件、解码与磁盘释放，需 FFmpeg（libx264）。
- 系统 Chromium 可通过 `PLAYWRIGHT_CHROMIUM` 用于局部非 P2P 调试；质量门禁使用项目安装的完整 Chromium。禁止使用模拟 DataChannel 结果替代真实传输。

`pnpm review:cinema` 从生产包创建真实四人房间、加载本地影片并拍摄双主题入口、候场、观影、分享、沉浸、手机及极短屏。可通过 `CINEMA_SCREENSHOTS` 指定输出目录、`CINEMA_VIDEO` 指定本地演示视频（默认工程的测试 MP4）。截图是实际浏览器结果，不作为跨系统像素比对门禁。
