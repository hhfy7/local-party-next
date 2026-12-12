# 性能与动效

优先减少交互中不必要的渲染、读取和布局计算。

## 约束

- 聊天仅一套 DOM；消息列表与草稿独立。历史 100 条消息，输入十个字符不得重新格式化已有消息。已有聊天在切换设备布局和标签时不重新挂载。
- 文件选择应立即开始本地预览；后台全量哈希不能占用页面主线程。身份验证完成前房间控制和分享不可用，不能为缩短等待降低完整性校验。
- 视频时间和同步控制使用媒体元素、版本快照和局部状态。P2P 字节进度只更新对应的聊天卡片。组件不把高频进度或视频内容写进全局 React 状态。
- 侧栏宽度固定，使用 transform 过渡，视频区域尺寸一次改变；避免在播放视频时使用大面积动态 backdrop blur。仅针对确实变化的属性使用 transition。
- 按压、标签、小反馈通常 100–180 ms，侧栏约 200 ms，对话框约 180–200 ms；装饰动画不阻塞操作，减少动态效果时关闭非必要运动。60 Hz 每帧预算约 16.7 ms，120 Hz 约 8.3 ms。
- 传输量由真实已写入字节决定；完成前不显示 100%。内存接收有明确上限，大文件磁盘接收必须使用背压。网络吞吐及硬件解码速度不由 UI 动画改进决定。

## 生产探针

在项目根目录运行：

```bash
pnpm build
pnpm perf:room
```

探针启动独立 loopback 服务，使用真实生产 bundle 和内存房间；不依赖开发服务。可用 `PERF_CPU_RATE=1` 测普通 CPU，默认 4 倍降速，可使用 `PERF_REPEATS=5` 与 `PERF_OUTPUT=report.json` 记录多轮原始结果。若需要固定系统 Chromium，设置 `PERF_CHROMIUM` 为其可执行文件路径。

探针在 1440×900 页面正常发送 100 条消息后测量：

- 消息节点与输入实例数、输入 10 字时格式化调用数、主线程脚本/任务时间和长任务数；
- 原小 MP4、128/132/256/512 MiB 的本地元数据、首个已解码画面及完整验证时间；
- 收起侧栏期间样式、布局、帧间隔 P95/P99、超过预算帧数及采样 JS heap。

大文件使用合法 MP4 free box 扩体积，用于 I/O 与身份计算基准，不代表 4K 解码速度。数字与设备、浏览器、CPU 节流和缓存有关；单次结果用于定位，稳定 P95 应重复测量 5–10 次并记录环境。结构性不变量由 E2E 自动断言。

## 2026-12-12 工程复测方法

在同一机器、同一浏览器、相同 CPU 与网络设置下串行执行。用未改动版本和当前版本各自的生产包，保存全部数据。若需复测早期版本，先单独保存当时的构建产物，在该目录使用本次的探针及 fixtures。仅在测试网络实际需要时设置 `P2P_ALL_INTERFACES=1`，见[测试说明](TESTING.md)。下面以 macOS 为例。

```bash
mkdir -p /private/tmp/codex
export WORK="$(mktemp -d /private/tmp/codex/local-party-perf.XXXXXXXX)"
export TMPDIR="$WORK/"
pnpm build
PERF_REPEATS=5 PERF_OUTPUT="$WORK/room.json" pnpm perf:room
PERF_REDUCED_MOTION=1 PERF_REPEATS=5 PERF_OUTPUT="$WORK/reduce.json" pnpm perf:room
SYNC_OUTPUT="$WORK/sync.json" pnpm perf:sync
SYNC_MODE=none SYNC_CASE=hostUp SYNC_RATE=2 SYNC_OUTPUT="$WORK/none.json" pnpm perf:sync
SYNC_MODE=rtt SYNC_CASE=hostUp SYNC_RATE=2 SYNC_OUTPUT="$WORK/rtt.json" pnpm perf:sync
PERF_REPEATS=3 PERF_OPENING_OUTPUT="$WORK/opening.json" pnpm perf:opening
PERF_STRESS_ALL=1 PERF_COMBINED_OUTPUT="$WORK/combined.json" pnpm perf:combined
PERF_TRANSFER_MATRIX=cpu,network,dual PERF_COMBINED_OUTPUT="$WORK/matrix.json" pnpm perf:combined
```

- [同步](../e2e/benchmarks/sync.mjs)从双端第 2 秒暂停开始，按 WebSocket 消息方向注入正常、房主上行 150 ms、成员下行 150 ms、各方向 75 ms、抖动后恢复五种条件。1× 和 2× 各跑，房主上行 2× 默认十场。成员开播即开始记录，每约 400 ms 一次，共 16 点，预先固定第 5–16 点为稳态。每个时间点的 timeline 记录发令后的经过时间、房主进度和成员进度，单位均为毫秒。任一媒体时钟在采样期间推进不足期望值的一半时保留原数据并报错。另记开播时差、额外定位次数和跳到 5 秒后连续两次偏差不超过 250 ms 所需时间。2 秒内未观察到收敛记 null。none 去掉房主采样，rtt 替换为最近往返时间的一半，measured 保留真实上报。不能从往返时间精确反推单程。
- [开场](../e2e/benchmarks/opening.mjs)分别测试两端各开同片、真实 DataChannel 传片和受控哔哩哔哩点播，均使用同一工程 MP4。每条路径测试首次进入和成员刷新。entryMs 从访客导航计至聊天框出现，continuousMs 从聊天框出现计至愿意跟随的两端连续播放五秒。播放、缓冲、暂停和定位事件决定连续区间。同步记录两端媒体时钟的实际推进，5 秒内任一端少于 4.75 秒会报错。另记失败、手动开播、发起传输次数、退出和房间是否重建。可设 `PERF_OPENING_ROUTE=local`、`transfer` 或 `online` 单独复测。失败样本记录两端可播状态、传输阶段、媒体事件与 readyState。
- [组合](../e2e/benchmarks/combined-load.mjs)常规四组包含 1080p/132 MiB、4K/516 MiB 和两个 4K 受限组。独立矩阵的 normal、cpu、network、dual 均为 1080p/132 MiB。可用逗号组合，1 表示全部。dual 为两位接收者同时接收，吞吐为合计。完成断言等待 420 秒，产品无进展判定仍为 60 秒。存储只统计完整交付后 OPFS 的文件字节，JS heap 仅是采样值。
- [Worker](../packages/client/src/features/player/videoIdentity.worker.ts)对照在独立源码副本更改 chunkSize 时保持通知字节间隔不变，再单独调通知间隔。直传确认对照只改 [FileReceiver](../packages/client/src/features/transfer/FileReceiver.ts) 的 ACK_BYTES，重新构建，窗口、发送队列及计时上限不变。实验配置不进入产品开关。

重做同机旧版对照时，先在单独目录安装当时的锁文件、构建原应用，再复用本次探针。下面的命令只向新建的临时目录写入旧版文件，不切换工作区分支。Linux 可将临时目录建在相应的系统临时路径下。

```bash
mkdir "$WORK/before"
git archive 9df7caf | tar -x -C "$WORK/before"
cp e2e/benchmarks/{sync,room-performance,opening,combined-load}.mjs "$WORK/before/e2e/benchmarks/"
cp e2e/fixtures/rtc-browser.ts "$WORK/before/e2e/fixtures/"
(
  cd "$WORK/before"
  pnpm install --frozen-lockfile
  GIT_COMMIT_HASH=9df7cafaef7e00b7c426ae473d63df64561776ce GIT_HAS_CHANGES=false pnpm build
  SYNC_OUTPUT="$WORK/before-sync.json" node e2e/benchmarks/sync.mjs
  PERF_REPEATS=5 PERF_OUTPUT="$WORK/before-room.json" pnpm perf:room
  PERF_REDUCED_MOTION=1 PERF_REPEATS=5 PERF_OUTPUT="$WORK/before-reduce.json" pnpm perf:room
  PERF_REPEATS=3 PERF_OPENING_OUTPUT="$WORK/before-opening.json" node e2e/benchmarks/opening.mjs
  PERF_STRESS_ALL=1 PERF_COMBINED_OUTPUT="$WORK/before-combined.json" pnpm perf:combined
  PERF_TRANSFER_MATRIX=cpu,network,dual PERF_COMBINED_OUTPUT="$WORK/before-matrix.json" pnpm perf:combined
)
```

单变量比较在本次实现的临时副本中做，每次只改表中所列常量，运行 `pnpm --filter @local-party/client build` 后执行相应实验并单独保存结果。

| 实验 | 常量 | 命令 |
| --- | --- | --- |
| 分块 | Worker 的 `chunkSize` 从 4 MiB 改到 8 MiB，同时将进度取模值设为 `chunkSize * 4`，保持每 32 MiB 通知 | `PERF_REPEATS=5 PERF_OUTPUT="$WORK/worker8.json" pnpm perf:room` |
| 进度 | 从原版 4 MiB 分块开始，只将进度取模值设为 `chunkSize * 16` | `PERF_REPEATS=5 PERF_OUTPUT="$WORK/progress64.json" pnpm perf:room` |
| 写入确认 | 恢复原版 Worker，接收器的 `ACK_BYTES` 分别用 `Infinity`、`1024 ** 2`、`2 * 1024 ** 2`，每轮令 `N` 对应 0、1、2 | `PERF_TRANSFER_MATRIX=normal,dual,cpu,normal,dual,cpu,normal,dual,cpu PERF_COMBINED_OUTPUT="$WORK/ack$N.json" pnpm perf:combined` |

## 早期实测

生产探针升级前后均采样 5 次。基线源码为 `6c456b8`，升级版为五阶段品质升级的性能实现。环境：Linux，AMD EPYC 9V74（环境可见 5 个逻辑 CPU、18 GiB RAM），Node 24.22.3，Chromium 156.0.8078.79，1440×900，CPU 模拟 4 倍降速。表为每种条件的五次中位数，保留原始一轮历史性能约束，不把峰值误当作稳定帧率。

| 场景                             |         升级前 |          升级后 |
| -------------------------------- | -------------: | --------------: |
| 历史消息数 / 输入实例            |        100 / 1 |         100 / 1 |
| 输入十字的历史日期格式化         |              0 |               0 |
| 输入脚本 CPU 时间                |          22 ms |           14 ms |
| 输入累计 task                    |         226 ms |          216 ms |
| 输入长任务                       |              0 | 0（五次均为 0） |
| 256 MiB 元数据 / 完整验证        | 153 / 1,976 ms |  171 / 2,049 ms |
| 512 MiB 元数据 / 完整验证        | 115 / 4,499 ms |  145 / 3,302 ms |
| 收起侧栏 Layout / 样式重算       |         2 / 19 |          3 / 18 |
| 收起侧栏最长帧间隔（五轮中位数） |          67 ms |           83 ms |
| 页面未捕获异常                   |              0 |               0 |

输入优化采用原生输入草稿、仅在空/非空边界更新按钮状态，历史消息仍隔离。Worker 保留完整 SHA-256，按真实 32 MiB 处理进度汇报，先获取元数据再请求首帧。128/132/256/512 MiB 首个已解码画面时长中位数分别为 303/287/735/324 ms；基线只测元数据，不能把两者直接比较。256 MiB 验证的 3.7% 较慢和元数据约 18–30 ms 增量保留在表中，不声称所有指标均改善。

侧栏五轮 rAF P95 为 17/17/50/17/17 ms，P99 为 67/83/83/67/83 ms（顺序为实测采样顺序），分别有 1/1/2/1/1 次超过 25 ms 的帧间隔。4 倍 CPU 降速下，单次解码画面与舞台尺寸变更仍可能超过 16.7 ms；布局计数保持常数级而非逐帧重排。这不是所有设备的 60 Hz 保证。

实测 2 人同机独立浏览器会话，在稳定跟随时，1×/1.25×/1.75×/2× 同步偏差 P95 为 11/12/12/3 ms，1.75× 连续 10 秒没有周期性硬 seek，主动脱离与追赶通过。此处在解码就绪、初始偏差进入 250 ms 后，每个倍速采样 5 次（1.75× 为 20 次），非跨公网结果。曾在与八人/百消息测试并行的 2 worker 启动采样中观察到 2× P95 1,334 ms，说明并发解码负载不是同机稳定段的测量条件，未将其当作达标结果。默认单 worker 区分稳定时序与压力场景。128 MiB 内存边界，132 MiB 及 516 MiB OPFS 接收实际完成后都进行了完整 SHA-256 和资源释放验证。

## 动效实现

首次入场使用一次性光影与画面动效，成员入场和已匹配状态使用短促 transform/opacity 动画。影片幕布在真实 `loadeddata`（首个已解码画面可用）后揭开，播放控制和时间轴可立即操作，拖动预览仅更新时间轴组件，松手才修改媒体时间。沉浸按钮和 Escape 收起/恢复辅助面板，视频区域尺寸一次结算；媒体、聊天和传输组件不重建。减少动效模式直接呈现真实最终状态。

## 实测组合负载（生产构建、完整 DataChannel）

同一台 Linux / AMD EPYC 9V74，Node 24.22.3，项目固定 Chromium 159.0.8154.6。主机视口 1440×900、成员 390×844。由 FFmpeg 生成 30fps 真实 H.264 1080p / 4K 12 秒影片，以合法 MP4 free box 扩展到规定大小；主机循环播放、真实直连发送并发送十条聊天，切换深浅主题及收起/展开面板。每组均完成全量校验、OPFS 尺寸核对及换片释放，无页面未捕获异常。

| 场景                          | 1080p / 132 MiB |  4K / 516 MiB | 4K / 132 MiB 受限 |
| ----------------------------- | --------------: | ------------: | ----------------: |
| CPU / 网络模拟                |     1× / 未节流 |   1× / 未节流 |        4× / 80 ms |
| 已解码首帧 / 完整验证         |   84 / 1,391 ms | 77 / 4,445 ms |    922 / 1,268 ms |
| 传输确认总时长                |         7.859 s |      22.533 s |         213.932 s |
| 有效吞吐                      |      16.8 MiB/s |    22.9 MiB/s |         0.6 MiB/s |
| 聊天端到端 P95                |           94 ms |        184 ms |            625 ms |
| rAF 帧间隔 P95 / P99          |      17 / 17 ms |    17 / 33 ms |        17 / 33 ms |
| 超过 25 ms 帧间隔 / 长任务    |           2 / 0 |        18 / 1 |          204 / 54 |
| 采样 JS heap 峰值（主/成员）  |       7 / 6 MiB |     6 / 5 MiB |         6 / 6 MiB |
| 主机视频总帧/丢帧             |         317 / 4 |      763 / 18 |       6,346 / 228 |
| 成员视频总帧/丢帧             |         309 / 1 |       148 / 2 |           337 / 1 |
| OPFS 完整校验后交付、换片释放 |            通过 |          通过 |              通过 |

受限组同时给两个页面施加 CDP CPU 4 倍降速与网络模拟（延迟 80 ms、下载 5 MiB/s、上传 2 MiB/s）；没有单独配置 WebRTC UDP 链路的限速器，也不能将组合瓶颈归因于单一因素。JS heap 为 CDP 每秒采样值，不含磁盘、浏览器原生 RTC 缓冲及视频解码内存。不同刷新率（含 120Hz）实体屏幕不属于这些数字的适用范围（此处只观察浏览器的约 60Hz rAF）。

首次将 4K、516 MiB 和上述受限条件叠加，240 秒内未完成但仍有接收进度，故不计为通过。调整协商允许时的分片大小后，常规 4K/516 MiB 与受限 4K/132 MiB 分别实测通过。可设 `PERF_STRESS_ALL=1` 追加 4K/516 MiB 受限压力组；不以未测的最终极端组合宣称完成时间或吞吐保证。性能改进不改变原始影片画质、SHA-256 完整校验、4 MiB 接收确认窗口、512 KiB RTC 发送队列和最多两条发送连接的资源边界。

## 手机房间改造后的选片复测

2026-12-11，同一 Linux 主机、Chromium 159.0.8154.6、桌面 1280 × 800、生产包。沿用最初评审的同一份 256 MiB 可播放 MP4，从文件输入 change 计至 video 的 loadeddata。房间和原生 video 各测十次，交替先后顺序；房间每轮等完整身份校验结束后再选。房间用时为 150、267、46、52、162、40、76、33、43、49 ms，中位数 50.5 ms。原生 video 对照中位数为 83 ms。早期评审基线为 1,772 ms，本轮沿用远端已实现的即时预览。该结果衡量本机首帧数据就绪，完整哈希、移动设备解码和跨网传输各有独立耗时。

## 多 GiB 接收的内存与完整性

2026-12-11，Linux 同机两个 Chromium 159.0.8154.6 浏览器。接收端使用独立的常规临时用户配置运行 OPFS，测试文件为合法 MP4 加 free box。每秒从接收页采样 CDP Runtime.getHeapUsage 的 backingStorageSize。该指标涵盖脚本缓冲区等后备存储，采样峰值不代表设备总内存或瞬时上限。

| 实传文件        |  开始采样时 |     采样峰值 | 验收结果                                                 |
| --------------- | ----------: | -----------: | -------------------------------------------------------- |
| 1,073,741,824 B | 7,660,487 B | 52,412,224 B | 完整 SHA-256、播放器字节范围、换片清理通过               |
| 4,294,967,297 B | 7,655,802 B | 57,721,535 B | 跨 32 位边界，完整 SHA-256、播放器字节范围、换片清理通过 |

常规用例还覆盖 129 MiB 的 IndexedDB 分块落盘及空间不足后重试，130 MiB 的指定文件写入，以及 256 MiB 实际导出后独立比对摘要。私密上下文的配额失败记录见[接收决策](history/2026-12-11-room-transfer.md)，复测命令见[测试说明](TESTING.md)。
