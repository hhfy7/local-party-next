# 实验方法与复跑

[容量结果](README.md) · [房号研究](rooms.md) · [汇总 CSV](summary.csv) · [原始样本示例](raw/600-40-mixed-42-2.jsonl.gz)

2027-01-02 UTC。远端 master 与本地 HEAD 均为 `c1ba6059de7a83cac1e8a43502c3ad76f39f6145`。Linux 6.18.64，AMD EPYC 9V74，宿主 cgroup 限 4 核时间、16 GiB，允许逻辑核 0–4。Node 24.24.0，内置 SQLite 3.54.1，pnpm 12.31.0，Python 3.12.14。以下为随本次研究保存的一次性实验代码。

## 隔离及资源

- [实验驱动](lab.py)以普通用户启动 `unshare -Urn`，仅在空的网络命名空间内配置设备。服务器先在这张私网运行，驱动再切到第二张空私网启动客户端。每端只有回环和一块 1500 MTU 的 TUN，无默认路由。只运行 `10.78.0.1:4300` 业务和服务自身回环健康请求。没有平台、视频、STUN 或公网请求。客户端模拟不同访客地址，使用应用的可信代理配置，限频不变。每次用全新临时目录、白名单环境变量、独立 SQLite 和密钥。完成后停止本次进程并清理临时目录，不复用工作区 .env、线上服务或数据。
- `pnpm build` 编出的 [app.cjs 入口源码](../../../packages/server/src/app.ts)及前端 dist，NODE_ENV=production。服务进程含 SQLite Worker，绑定指定的 1 个逻辑核。2 GB 按 2 GiB 模拟，进程 RLIMIT_AS 硬上限 2³¹ B，V8 老生代 512 MiB，MALLOC_ARENA_MAX=2。环境未向当前用户委派内存 cgroup，不能声称模拟了整机物理内存争用、内核套接字、文件缓存、swap 或反代的内存。地址空间包含未驻留的保留映射，不能按 VmSize 推断内存耗尽。
- 主试验两组并行绑定 CPU 0/1/4 和 2/3/4，依次为服务、路由、负载进程。服务互不共核，客户端共用 CPU 4，磁盘和宿主调度共享，初始 10 房试跑用 0/1/2–4。各 PID 单列 CPU 与内存，未将负载进程或路由计入服务。CPU 为用户态加内核态 CPU 时间差除以经过时间，100% 表示一核。每秒采 RSS，另取 /proc 的 VmHWM、VmPeak。没有主机独占保证。
- 内核没有可用的 tbf/netem。驱动读取每个真实 IPv4 包，以 max(前包发送完成时刻, 当前时刻) + 包长 × 8 / 2,000,000 为出口串行化完成时刻，所有连接共用 FIFO。超过 1 秒队列就丢尾，重传由真实 TCP 处理。上行只加传播延迟和指定丢包。按 IP 包计入握手、TCP ACK、重传、WebSocket、诊断响应等，排除回环健康探测。输出为经过传播后交付的字节，按秒可能因抖动略过 2 Mbps。无 TLS、链路层、真实 CDN 与反代；公网用户可用带宽可能更小。
- 每方向每包从均匀分布采传播延迟，同一流按序交付。good 为 13–27 ms 且无随机丢包，rough 为 55–135 ms 且每方向独立丢 0.3%。mixed 与 cold 按 TCP 客户端端口能否被 10 整除分配 rough，其余为 good。Linux 临时端口偏偶数，[两次连接抽查](ports.json)分别为 219/1,099 和 276/1,400 个慢连接。可在运行中按客户端 PID 的 /proc/PID/net/tcp 中远端 01004E0A:10CC、状态 01 过滤，统计本地端口。重连可能换档。种子固定业务相位与路由随机数流，端口、调度、随机 ID、真实丢包和磁盘延迟无法逐位复现。

## 业务模型

按[协议](../../COMMUNICATION_PROTOCOL.md)和[播放器](../../../packages/client/src/features/player/playback/PlaybackClock.ts)实现。原有 [perf 探针](../../../scripts/probe.mts)覆盖少量真实浏览器。这里复用项目 socket.io-client、esbuild、生产包和前端校时/纠偏代码，另建[多房协议客户端](watch.mjs)，避免浏览器进程数成为瓶颈。

1. 每档从空库每 50 ms 启动一对客户端，先房主建房，再成员带场次入房。两次都经 confirm_room、room_received 并等 user_updated 确认。校验新场次与房号唯一、成员身份和恢复后场次。发布模拟本地文件元数据，双方确认匹配、可播，成员上报跟随。基线为已缓存前端、直接 WebSocket、双方自备文件。跨档重启，不累积上档的空房和历史。
2. 最后一对就绪后，各房在 8 秒内随机开播，另有 30 秒错峰对照。等开播窗口结束再等 4 秒进入计分窗口。开播积压可能延续至计分期，单列预热阶段的丢尾。房主每 2 秒一个时隙，每 45 格随机初相，含暂停一格、恢复、向前拖 35 秒各一次，其余发带 afterSequence 的心跳。每房每 20 秒交替发一条聊天，开播及控制的系统消息照常产生。每端用 PlaybackClock 每 10 秒校时，状态变化或播放满 30 秒上报 player 诊断。保留默认日志与持久化，未打开后台实时查看，未模拟所有可选诊断字段。
3. 成员在开播窗口起点后 10–610 秒均匀分布首次断网，每 600 秒重复。主动关闭 Engine.IO，等 500 ms，再凭原 clientId、场次、令牌、previousRequestId 恢复，重新匹配并应用快照。只断成员，未模拟房主移交、批量网络故障、半开超时或聊天重发。发消息时已离线则跳过。最后额外运行 3.5 秒接收迟到结果，计分期内发出但截止未收到的记未匹配，可能包括迟到、过期心跳和在途断线。
4. 成员用真实 PlaybackClock.target 与 [correction](../../../packages/client/src/features/player/playback/syncPolicy.ts)驱动模拟时钟，控制立即应用，心跳调速或跳转。每 500 ms 同时采双方的绝对进度差，包含跳转尚未传到及断线期，离线时按原状态继续走。未运行真实解码器、浏览器、音画渲染或 P2P。模拟偏差是协议加理想播放器的结果，不是屏幕逐帧实测。
5. cold 在计分开始后每 10 秒额外并发下载一次生产 index、RoomPage 的 JS 和 CSS 四个真实文件，接受 gzip。只模拟部分首访流量，未请求字体、图片、其他分块和影片。其他轮不计首访下载。

## 计分与原始数据

原始数据在同目录 raw 下，单档一个 gzip JSONL，依次为路由、服务端和客户端记录，各有 Unix 毫秒 at，需按时间关联。区间左闭右开，按 phase=start/end 切分。每秒统计按采样结束时刻归属窗口，边缘约有 1 秒误差。first30Mbps、last30Mbps 分别取首尾最多 30 秒的平均值。roomsOver300 是逐房播放送达 P95 超 300 ms 或完全无匹配的房数，短窗口每房样本少，作为补充观察。P95/P99 按合并后的原样本排序取 ceil(p × N) 位。批量快照次数较少时 P99 即最大值。

- net 数组依次为本秒交付下行 B、进入限速器下行 B、下行包数、溢出包数、最大排队含串行化 ms、上行 B、双向随机丢包数。router 为累计 CPU 秒、峰值 RSS KiB。vm 单位 KiB。integrity、tables 为停服后完整性校验与场次、事件、快照行数。
- [观测预加载](observe.mjs)只在主线程观察 Worker 请求和响应，不改业务入参或返回值。cpu 为累计 μs，rss/heap/bytes 分别是进程 RSS、主线程堆和库文件 B。lags 是 5 ms 定时器实际间隔减 5 ms 的 μs，汇总负值取零，另记 monitorEventLoopDelay 2 ms 分辨率的 p99ns/maxns。db 每项含请求种类、往返 μs、错误、批大小，包含排队、结构化克隆、加密、SQLite 和回调调度，不等于单条 SQL 耗时。健康采样的 pendingWrites 还需与 Worker 在途 waiting 区分。观测本身也占资源。
- 客户端 rows 为 [时间、事件、房间索引、值、附加项]。播放发送事件值为成员是否就绪，附加项为命令流水，按房间和种类匹配成员收到的 delivered，心跳还匹配序号。重复同类控制在断线或过载时可能错配，极端值只表明严重失步。聊天按唯一正文匹配对端 chatRx 和发送方 chatAck。skew 值为 ms，附加项为成员在线标志。tx/rx 为 Socket.IO 业务事件累计数，不含 ACK、引擎包。clientCPU 为 μs，clientRSS 为 B，client99 为 ns。
- [汇总脚本](summary.py)按发出时刻选播放与聊天，延迟只取成功匹配者，另列未匹配数。control 排除心跳，miss 不含发出时成员已离线的 disconnectedCmd。nearBreak 仅标注发送后 600 ms 内有计划断线的未匹配，仍计入失败。break、recovered、rejoin 按窗口内开始的断线计，含等待 500 ms。resume 按全程成功恢复计，仅计重连开始到最终确认。errorN 包括预热与尾部。last10 为最后 10 秒发送的播放。各项以 N、50、95、99、100 表示样本数和分位，延迟均为 ms。
- 验收针对熟人一起看片。播放全部、单独控制、聊天对端和确认各要求 P95 ≤ 300 ms、P99 ≤ 600 ms，避免用户明显等第二次操作。偏差 P95 ≤ 250 ms、P99 ≤ 500 ms，容许少量拖动过渡。播放匹配率 ≥ 99.5%，聊天和确认无缺失，窗口内断线均恢复且重连耗时 P99（含 500 ms）≤ 3 秒，成员在线采样 ≥ 99%，末尾在线总数 ≥ 99.5%，活跃房不减少。无错误、出口溢出、Worker 故障、丢写、数据库校验失败或停服失败，事件循环额外延迟 P99 ≤ 20 ms。quality 代表达到这组体验标准。normal 再要求平均出口 ≤ 80%、服务 CPU 均值 ≤ 70%、进程 RSS 高水位 ≤ 1,536 MiB，给突发与宿主留空间。均为本次研究约定。

### 数据核对与修正

开发探针时曾在客户端退出后立即停转路由，导致服务收不到连接关闭包，10 和 100 房两次试运行停服超时，未作为有效档。正式数据在客户端退出后继续转发到服务停机，并检查退出状态和数据库。原始业务日志、凭据、数据库和密钥不打包。

初版客户端在恢复后仍保留断线期间的待匹配控制。550 房 180 秒档有 3 条相隔一个 90 秒周期的 play/pause 等同类控制被错配，其中 2 条落在计分窗口内。旧连接的广播不能跨连接送达。汇总时仅在旧发送早于恢复、且恢复后只有一个同类在线发送可匹配时，改用两次事件的毫秒时间差，记录 repairs 数量，不改原始数据。修正前该档 8 条未匹配，修正后 6 条，P99 与通过结论不受实质影响。后续 500、750 房及复跑在恢复时清除旧队列。

## 复跑

需要 Linux 非特权 user/net namespace、/dev/net/tun、ip、unshare、至少三个可用逻辑核和足够的文件描述符（本机 16,384）。从仓库根目录运行，依赖版本以锁文件为准。代码及 raw 随本报告一起使用。lab.py 拒绝覆盖已有档案，完整复跑应在独立副本中先把已有 raw 移到别处。也可直接用新种子跑单档。脚本自动从 CPU 亲和集按序取服务、路由和客户端核，可在命令前加 taskset 限定。

```bash
pnpm install --frozen-lockfile
pnpm build
cd docs/research/capacity
python3 summary.py > summary-repeat.csv
node numbers.mjs > numbers-repeat.json
# 示例新种子，参数依次为房数、秒、网络、种子、Mbps、开播分散秒数
python3 lab.py 100 40 mixed 2027 2 8
```

独立副本复跑原各档可用以下命令。串行便于复核，预计约 25 分钟。

```bash
python3 lab.py 10 10 mixed 1 2
for n in 100 300 450 600 700 800; do python3 lab.py "$n" 40 mixed 42 2; done
python3 lab.py 500 135 mixed 121 2
python3 lab.py 550 180 mixed 73 2
python3 lab.py 600 90 mixed 91 2
python3 lab.py 650 60 mixed 91 2
python3 lab.py 700 50 mixed 42 2 30
python3 lab.py 750 60 mixed 91 2 30
python3 lab.py 800 40 mixed 42 10
python3 lab.py 300 40 rough 73 2
python3 lab.py 550 40 cold 73 2
python3 summary.py > repeat.csv
```
