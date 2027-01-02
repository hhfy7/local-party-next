# 文件传输与资源生命周期

[架构地图](../CURRENT_ARCHITECTURE.md) · [WebRTC 协议](../COMMUNICATION_PROTOCOL.md#webrtc-文件) · [直传取舍](../decisions/README.md#文件直传) · [跨网排查](../testing/transfer.md)

## 邀请和排队

[transferInbox](../../packages/client/src/features/transfer/transferInbox.ts) 在房间页面加载前保存本人的定向邀请，聊天卡不能单独授权。[TransferSession](../../packages/client/src/features/transfer/TransferSession.ts) 只结算一次。[FileSender](../../packages/client/src/features/transfer/FileSender.ts) 管理分片和窗口，[FileReceiver](../../packages/client/src/features/transfer/FileReceiver.ts) 串行写入、验证并关闭写入器。提交到用户文件和房间确认分开，断线时等待在途提交判明本机保存结果。如果设备写入器还在关闭时断线，先重入也会通知对端结束这次传输，等本机写入完成后再单独判定是否已保存。[本机结果](../../packages/client/src/features/transfer/transferOutcome.ts)以设备文件关闭成功且回读长度相符为保存成功的条件。回读异常时提示先检查目标文件，长度不符时提示写入不完整。两种情况均保留用户文件，不交付播放器。[卡片状态](../../packages/client/src/features/transfer/shareStatus.ts)同时保留本机错误与不同的房间结果，断线或取消不会掩盖保存故障。经确认交付后，[useFileHandler](../../packages/client/src/features/player/useFileHandler.ts) 管理释放。在接收端，房间切换到其他影片时释放原副本。接任房主保留同一文件、离线或[验证换片候选](room.md#本地发布与恢复)期间仍可持有和保存原副本。

快捷邀请、[选人面板](../../packages/client/src/features/transfer/SharePicker.tsx)、失败卡再次邀请和发送前复核共用[接收资格](../../packages/client/src/features/transfer/shareEligibility.ts)。只有已确认入房、还没匹配本片且没有活动分享的其他成员可选。双人快捷邀请另核对人数、接收者连接、稳定身份与昵称，目标变化不改发。

多人面板按房主本次入房、连接和影片版本持有选择。断线、移交、重新入房或版本变化会关闭面板。某位成员失去资格、换连接或改名时只撤销其勾选，即使马上恢复也须重新选择。关闭面板不取消已发出的邀请或正在传输的任务。

房主每批邀请一至两位成员，可在上一批等待应答或传输时继续发起下一批。服务端[核对整批资格](../COMMUNICATION_PROTOCOL.md#webrtc-文件)后逐人邀请，按接受顺序分配最多两个发送槽位后才建立 WebRTC。两端使用 STUN 发现候选地址，浏览器通过 ICE 尝试直连。项目没有 TURN 中继，影片不经过业务服务器。若代理、UDP 限制或 NAT 规则导致所有路径都不可用，可以换网络重试或各自打开同一文件。

[分享卡](../../packages/client/src/features/transfer/ShareCard.tsx)按接收者展示。普通邀请、排队和建连只显示所处阶段。续传时接收者的进度环先显示已暂存比例，传输中按接收端已写入或发送端收到的确认计算进度，确认成功前最多显示 99%。发送完成后等接收结果，收齐时提示校验与保存。停传、切回前台或连接恢复后，等新进度再估算速度与剩余时间。历史消息和切换聊天面板不重播完成勾。房主侧的传输、排队人数独立于私有待播部数。

## 协商与诊断

[ICE 协商](../../packages/client/src/features/transfer/IceNegotiation.ts)由发送端统一发起，单个对端候选被浏览器拒绝时仍尝试其余路径。即使双方已有映射，任一端仍在收集时也会保留首轮凭据，最长等到建连第 25 秒，避免错过[迟到的可用地址](../research/reviews/2026-12-20-ice.md)。单次分享共用两次重试和 45 秒建连期限。初次建连一直未连通时，第一次重试开始 7 秒后，若双方已经交换本轮描述，[直连管理](../../packages/client/src/features/transfer/DirectConnection.ts)可提前启动末轮备用连接，并让上一条连接再尝试 8 秒。首轮用满 25 秒时，备用连接约在第 32 秒启动，上一条仍有机会在第 40 秒前连通。[信令与计时](../COMMUNICATION_PROTOCOL.md#webrtc-文件) · [重叠实验](../research/reviews/2026-12-20-direct-ice/README.md#能否只把备用连接提前)

发送端选择先打开的通道，接收端确认后才开始传文件。只占一个发送槽位，每笔分享每端最多两个 PeerConnection，复用同一个接收目标。文件通道一旦选定，之后的恢复只在该通道上重启 ICE。[传输会话](../../packages/client/src/features/transfer/TransferSession.ts)暂停新读取，保留原通道、已写入分片和校验进度。[服务端](../../packages/server/src/state/transferState.ts)在房间连接断开后，为已交换描述的分享保留原发送槽位 5 秒。同一页面重新入房并确认身份后更新连接。原通道关闭后释放槽位。再次分享使用新的邀请与连接，按[未完成文件的短时暂存](#未完成文件的短时暂存)核对可复用的内容。

[建连记录](../../packages/client/src/features/transfer/iceTrace.ts)按 ICE 轮次保留探测峰值，分别观察并行连接。以所选文件通道确认就绪的轮次判断实际使用哪条连接，在就绪后重启 ICE 不会改写这个结论。服务端在任务存续期间暂存双方的[路径明细](../COMMUNICATION_PROTOCOL.md#webrtc-文件)，包括浏览器报告的实际地址、端口与收发次数。结束时双方将自己的记录与对端报告合成[可复制的详情](../../packages/client/src/features/transfer/iceReport.ts)，管理员也可用[任务编号](../USAGE.md#按编号查询分享)在实时页、历史详情和终态日志中对照双端诊断。

[传输诊断](../../packages/client/src/features/transfer/transferDiagnostics.ts)在等待或失败时从本端连接和文件队列提取状态，区分协商、找路、通道、分片、写入与确认。分享服务仅在活动任务上累计两种描述的转发标志、重启轮次、双方非空候选消息数和各端最近一次转发独立映射候选的轮次，失败时连同任务编号返回。建连失败还附每轮 offer 和双方独立映射候选的相对时间、已知的重试原因。服务端分端保留[最近的 ICE 诊断](../../packages/server/src/state/iceStatus.ts)，数据来自浏览器实际探测的候选对和服务错误码。收到对端主动探测和收到本端请求的应答分别统计。管理后台显示两端最近一次观察，直连相关失败时也随分享卡展示。缺少统计也能正常传输，诊断不决定传输结果。[计时与信息范围](../COMMUNICATION_PROTOCOL.md#webrtc-文件) · [跨网排查](../testing/transfer.md)

## 本机区间和常亮

[TransferSamples](../../packages/client/src/features/transfer/transferSamples.ts) 每笔独立，实际传输时每 10 秒结算。发送端对有剩余数据时的读取、队列满、待确认窗口满、两者同时满做互斥计时。接收端分别观察到达与写入的增量、写入耗时和积压起点、终点、峰值。发送按新增确认、接收按新增写入计算区间均速。最后收到的房间交付结果不补算为先前的分片确认。区间均速与卡片的平滑速度可能不同。

前后台切换、断线、重入和传输结束划分区间。恢复期间单记中断时长，超过 15 秒的采样间隔标为未知，恢复后不沿用旧速度。仅在当前标签的 [ShareCard](../../packages/client/src/features/transfer/ShareCard.tsx) 保留最近两个区间和八条事件，任务结束后仍能查看，移除卡片或离开页面即清除。不写入房间、日志或持久存储。

[TransferWakeLock](../../packages/client/src/features/transfer/transferWakeLock.ts) 按当前页面聚合需求。至少有一路正在实际传输且未中断时，在前台申请一个 screen 锁。只剩邀请、排队、连接、恢复、校验或结束时释放，切后台和卸载也释放。系统拒绝、主动释放或缺少接口只在详情记录，不循环重试。重新可见且仍需要时重新申请。串行处理授权和释放，过期授权即使迟到也释放。

## 接收存储与完整性

文件分享上限 8 GiB。128 MiB 及以下在内存分片接收。超过该大小时，普通接收优先使用可续传的站点存储。缺少身份、Web Locks 或无法打开进度库时，沿用单页的 OPFS 可写流或 [IndexedDB Blob](../../packages/client/src/features/transfer/indexedSink.ts) 接收，进入房间时尝试清理遗留的单页文件。估计空间不足时邀请显示估算值，最终以试写和实际提交为准。

支持系统保存选择器时，成员可以明确选择设备文件作为目标，绕过站点暂存配额。原文件的改动在完整 SHA-256 匹配并关闭写入器后提交。此路径不另存一份续传副本，清理只针对应用的临时文件。

发送端同时限制 RTC 缓冲区及尚未被接收端确认的 4 MiB 窗口。接收端按已写入的字节报告进度并累积验证 SHA-256。收齐、验证整片、提交成功并取得房间确认后才交付视频。

## 未完成文件的短时暂存

- [本机记录](../../packages/client/src/features/transfer/resumeStore.ts)在本站 IndexedDB 的 `local-party-resume` 库，`files` 保存任务、文件身份和有效期，`segments` 保存连续分段的起点、长度与截至该段末尾的前缀摘要。同一场次、接收者、媒体版本只有一个写入者，Web Lock 覆盖核对、写入和播放。清理也须取得锁并重查记录。跨标签页旧卡不能清掉另一页新增的进度。
- [接收写入器](../../packages/client/src/features/transfer/resumeSink.ts)先登记任务，再由[专用 Worker](../../packages/client/src/features/transfer/resumeDisk.worker.ts)同步写入 OPFS 的 `local-party-transfers/resume-<随机编号>`。写入并刷新到存储后才提交索引。首次接收无法建立该写入器时，改用 `blocks` 存放 Blob。首次试写和删除分两笔事务提交，避免 WebKit 把试写字节读作视频首段。两笔之间中断时，试写块按孤立分块清理。正式数据和索引仍同事务提交。新片到达且累积满 1 MiB 或距上次提交满 1 秒时保存到 1 KiB 边界，尾片强制提交。只有提交成功的字节才可确认。
- [分享卡](../../packages/client/src/features/transfer/useResume.ts)用场次实例、双方稳定身份、影片版本、文件长度和完整 SHA-256 查找暂存。展示卡片时只检查第一段的记录和数据长度，确认首段丢失时直接提示从头接收。只有新收到的定向邀请可以继续。[核对前缀](../../packages/client/src/features/transfer/resumeSink.ts)时分段回读并重建整片摘要状态。校验过程中只恢复本次计算的内存状态，不从站点存储载入哈希器状态。遇到缺失、损坏或未提交的尾部就回退至连续验证边界。没有可用前缀时回到邀请。续传时先打开原暂存的写入器，再把进度关联到新分享卡。若打开失败，拒绝新邀请后仍能从原中断卡查看和删除暂存。确认继续后按新传输重新排队，走[文件通道协议](../COMMUNICATION_PROTOCOL.md#webrtc-文件)。
- 意外中断后保留 30 分钟。来不及记录中断时，以上次成功提交时间为准。已有传输受锁保护，只有新增分段才为下一次中断重新计时。核对前缀时逐段检查原期限，重新打开写入器、回退记录和接受邀请前也要复查。到期则终止复用，不能凭校验开始时间延长期限。拒绝新邀请和清空聊天不删除暂存。确认删除或从头接收、主动取消、换片或移交、明确离房、被移除、得知场次结束及整片校验失败时丢弃对应进度。
- 主动取消时在持锁期间先将断点标为过期，再尝试删除文件。索引写入失败时用本机撤销标记阻止复用，删除成功后解除标记。若索引、localStorage 和文件删除同时不可用，只能在当前页记住撤销。
- [自动清理](../../packages/client/src/features/transfer/resumeCleanup.ts)在启动、回到页面、记录变更和到期时运行。首次枚举失败、删除失败、文件仍被占用时，一分钟后再检查，重试不续期。OPFS 不可读时仍回收确认孤立的 IndexedDB 分块，单项失败也不阻塞后续清理。同源标签页只广播变更信号。即使是尚无进度或已经收齐的文件，发现锁被占用也要安排复查，以便持有页突然关闭后回收。本站所有页面关闭或被冻结时，下次运行补清。
- 校验、写入、播放和导出期间，接收端同时持有单个暂存的独占锁和回收孤立文件所需的共享锁。自动清理按键枚举 IndexedDB 分段和专用目录的 `resume-<32 位小写十六进制 ID>` 文件。只有发现疑似孤立数据才尝试获取回收锁的独占权，重新读清单确认仍然无主后才能删除。清单不可用时不推断归属。

## 按需查看和清理

[本机临时存储](../../packages/client/src/features/transfer/TemporaryStorage.tsx)展开时才[计算占用](../../packages/client/src/features/transfer/temporaryFiles.ts)。按本站各场次的 OPFS 文件长度与 IndexedDB 分段 Blob 大小求和，包含未提交的磁盘尾部。只读大小和锁状态，不回读视频内容，不刷新期限。统计不含内存、用户选择的文件或数据库管理开销，浏览器实际回收磁盘空间的时间可能更晚。

清理只处理确认前列出的闲置项。逐项尝试取得接收端同名独占锁，再核对身份、传输版本、期限与实际大小。单页 OPFS 用原锁名、文件句柄、修改时间和大小复查。持锁或已变化的跳过，读取或删除失败时提示并重新统计。分享卡在本页重新查询，支持 BroadcastChannel 时同源其他页面也会收到不含文件信息的变更通知。

缺少锁查询能力时禁用手动清理。无清单的 OPFS 续传文件需持有上述回收锁，复查清单、句柄、修改时间和大小。无清单的 IndexedDB 分段由自动清理处理。单页 IndexedDB 只用数据库连接保护，打开检查还可能被待执行的删除阻塞，因此提示统计不完整，手动清理跳过。

## 交付与清理

- 接收文件属于当前页面的媒体资源。成功收齐的文件不再允许续传，播放器持有期间受锁保护。换片或离开时释放已接收文件及 Blob URL（原生导出写入结束后才释放旧临时文件；不提供保存句柄的浏览器没有下载完成回执，大型临时文件保留到文档关闭，下次运行时清理）。需要永久保留时先使用「保存视频」导出。
- 每个连接的监听器、媒体事件、定时器、Worker 和传输资源均由其会话或组件生命周期管理。普通接收在校验通过后等待房间确认，8 秒提示，30 秒释放。断开、过期、换片后保留准确的本机结果，聊天历史不能重新触发交付。
- [传输卡](../../packages/client/src/features/transfer/ShareCard.tsx)的「打开同一文件」复用成员本地选片和校验。仅当前影片版本的未匹配接收者，在没有活动邀请或传输时可用。不会凭历史记录自动读取磁盘或确认交付。
