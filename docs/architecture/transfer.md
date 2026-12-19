# 文件传输与资源生命周期

[架构地图](../CURRENT_ARCHITECTURE.md) · [WebRTC 协议](../COMMUNICATION_PROTOCOL.md#webrtc-文件) · [直传取舍](../decisions/README.md#文件直传) · [跨网排查](../testing/transfer.md)

## 邀请和排队

[transferInbox](../../packages/client/src/features/transfer/transferInbox.ts) 在房间页面加载前保存本人的定向邀请，聊天卡不能单独授权。[TransferSession](../../packages/client/src/features/transfer/TransferSession.ts) 只结算一次。[FileSender](../../packages/client/src/features/transfer/FileSender.ts) 管理分片和窗口，[FileReceiver](../../packages/client/src/features/transfer/FileReceiver.ts) 串行写入、验证并关闭写入器。提交到用户文件和房间确认分开，断线时等待在途提交判明本机保存结果。如果设备写入器还在关闭时断线，先重入也会通知对端结束这次传输，等本机写入完成后再单独判定是否已保存。[本机结果](../../packages/client/src/features/transfer/transferOutcome.ts)以设备文件关闭成功且回读长度相符为保存成功的条件。回读异常时提示先检查目标文件，长度不符时提示写入不完整。两种情况均保留用户文件，不交付播放器。[卡片状态](../../packages/client/src/features/transfer/shareStatus.ts)同时保留本机错误与不同的房间结果，断线或取消不会掩盖保存故障。经确认交付后，[useFileHandler](../../packages/client/src/features/player/useFileHandler.ts) 管理释放。仅房主换片也清理原接收资源，接任保留同一文件时继续持有。

双人房的快捷邀请携带当前接收者的连接、稳定身份与昵称。点击和服务端收件时分别核对成员数、身份、是否已匹配及活动邀请，目标变化不改发。多人房保留选人确认。房主每批邀请一至两位未匹配成员，可在上一批等待应答或传输时继续发起下一批，每个成员独立确认，服务端按接受顺序分配最多两个发送槽位后才建立 WebRTC。两端使用 STUN 发现候选地址，浏览器通过 ICE 尝试直连。项目没有 TURN 中继，影片不经过业务服务器。若代理、UDP 限制或 NAT 规则导致所有路径都不可用，可以换网络重试或各自打开同一文件。

[分享卡](../../packages/client/src/features/transfer/ShareCard.tsx)按接收者展示。邀请、排队和建连只显示所处阶段，传输中按接收端已写入或发送端收到的确认计算进度，确认成功前最多显示 99%。发送完成后等接收结果，收齐时提示校验与保存。停传、切回前台或连接恢复后，等新进度再估算速度与剩余时间。历史消息和切换聊天面板不重播完成勾。房主侧的传输、排队人数独立于私有待播部数。

## 协商与诊断

[ICE 协商](../../packages/client/src/features/transfer/IceNegotiation.ts)由发送端统一发起，单个对端候选被浏览器拒绝时仍尝试其余路径。首轮定时重启同时考虑双方的收集状态和映射地址，给迟到的对端候选留出探测时间。单次分享共用两次重试和 45 秒建连期限。[直连管理](../../packages/client/src/features/transfer/DirectConnection.ts)在首次建连的最后一次重试时，可以暂时保留上一条连接并另建一条。发送端选择先打开的通道，接收端确认后才开始传文件。只占一个发送槽位，每笔分享每端最多两个 PeerConnection，复用同一个接收目标。文件通道一旦选定，之后的恢复只在该通道上重启 ICE。[传输会话](../../packages/client/src/features/transfer/TransferSession.ts)暂停新读取，保留原通道、已写入分片和校验进度。[服务端](../../packages/server/src/state/transferState.ts)在房间连接断开后，为已交换描述的分享保留原发送槽位 5 秒。同一页面重新入房并确认身份后更新连接。旧通道关闭后无法复用进度，见[大文件断点续传提案](../proposals/0005-transfer-resume.md)。

[传输诊断](../../packages/client/src/features/transfer/transferDiagnostics.ts)在等待或失败时从本端连接和文件队列提取状态，区分协商、找路、通道、分片、写入与确认。分享服务仅在活动任务上累计两种描述的转发标志、重启轮次、双方非空候选消息数和各端最近一次转发独立映射候选的轮次，失败时连同日志编号返回。服务端分端保留[最近的 ICE 诊断](../../packages/server/src/state/iceStatus.ts)，数据来自浏览器实际探测的候选对和服务错误码。收到对端主动探测和收到本端请求的应答分别统计。管理后台显示两端最近一次观察，直连相关失败时也随分享卡展示。缺少统计也能正常传输，诊断不决定传输结果。[计时与信息范围](../COMMUNICATION_PROTOCOL.md#webrtc-文件) · [跨网排查](../testing/transfer.md)

## 本机区间和常亮

[TransferSamples](../../packages/client/src/features/transfer/transferSamples.ts) 每笔独立，实际传输时每 10 秒结算。发送端对有剩余数据时的读取、队列满、待确认窗口满、两者同时满做互斥计时。接收端分别观察到达与写入的增量、写入耗时和积压起点、终点、峰值。发送按新增确认、接收按新增写入计算区间均速。最后收到的房间交付结果不补算为先前的分片确认。区间均速与卡片的平滑速度可能不同。

前后台切换、断线、重入和传输结束划分区间。恢复期间单记中断时长，超过 15 秒的采样间隔标为未知，恢复后不沿用旧速度。仅在当前标签的 [ShareCard](../../packages/client/src/features/transfer/ShareCard.tsx) 保留最近两个区间和八条事件，任务结束后仍能查看，移除卡片或离开页面即清除。不写入房间、日志或持久存储。

[TransferWakeLock](../../packages/client/src/features/transfer/transferWakeLock.ts) 按当前页面聚合需求。至少有一路正在实际传输且未中断时，在前台申请一个 screen 锁。只剩邀请、排队、连接、恢复、校验或结束时释放，切后台和卸载也释放。系统拒绝、主动释放或缺少接口只在详情记录，不循环重试。重新可见且仍需要时重新申请。串行处理授权和释放，过期授权即使迟到也释放。

## 接收存储与完整性

- 文件分享上限 8 GiB。128 MiB 及以下在内存分片接收；更大文件优先以 OPFS 可写流和 Web Locks 暂存。无法建立该写入器时，在接收设备上试写 IndexedDB Blob，在新片到达且积累满 1 MiB 或距上次提交满一秒时提交，尾片强制提交，完成时用有序 Blob 引用构造 File。估计可用空间小于影片时，邀请会显示估算值并提供选择。实际写入结果决定能否接收。支持系统保存选择器时，成员还可以明确选择设备文件作为目标，绕过站点暂存配额；原文件的改动在完整 SHA-256 匹配并关闭写入器后提交，应用清理只作用于自己的临时文件。进入房间时回收此前异常退出的临时文件，其他标签页持有的文件受锁或数据库连接保护。
- 发送端同时限制 RTC 缓冲区及尚未被接收端确认的 4 MiB 窗口；接收端按已写入的字节报告进度并累积验证 SHA-256。收齐、完整性验证成功、服务端确认后才交付视频，不二次读取哈希。

## 交付与清理

- 接收文件属于当前页面的媒体资源。取消/失败释放接收资源，换片/离开释放已接收文件及 Blob URL（原生导出写入结束后才释放旧临时文件；不提供保存句柄的浏览器没有下载完成回执，大型临时文件保留到文档关闭，下次进入房间时清理）。需要永久保留时先使用「保存视频」导出。
- 每个连接的监听器、媒体事件、定时器、Worker 和传输资源均由其会话或组件生命周期管理。普通接收在校验通过后等待房间确认，8 秒提示，30 秒释放。断开、过期、换片后保留准确的本机结果，聊天历史不能重新触发交付。
- [传输卡](../../packages/client/src/features/transfer/ShareCard.tsx)的「打开同一文件」复用成员本地选片和校验。仅当前影片版本的未匹配接收者，在没有活动邀请或传输时可用。不会凭历史记录自动读取磁盘或确认交付。
