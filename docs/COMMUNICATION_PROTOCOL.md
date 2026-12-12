# 房间通信协议

Socket.IO 同源 `/socket.io/` 承载房间、媒体控制、字幕和 WebRTC 信令；HTTP 长轮询可升级到 WebSocket。事件名与 DTO 以 [共享类型](../packages/shared/src/types.ts) 为准。服务端内存模型不属于通信协议。

## 房间会话

- `create_room` / `join_room` 是带确认的请求（成功返回 `{ roomId, sessionId }`，失败返回类型化 code 和显示文字），房间号为 5 位大写字母或数字，查询不区分大小写。输入由服务端验证。成功时先发送 `room_joined` 完整快照，再确认请求；快照包括场次 `sessionId`、本人代号 `alias`、成员与房主、最多 100 条聊天记录、当前媒体与字幕、调用者恢复凭据。
- `join_room` 的 `sessionId` 用于核对目标场次。直接打开邀请、首页粘贴邀请和恢复路径都传递链接中的 `session`，免密邀请另带 `token`，签名绑定场次。成功后使用确认中的房间号和场次生成地址，去掉邀请凭据。与当前场次不符或原场已结束时返回 `session_ended`。主动输入房号时可以省略场次。迟到的确认只允许释放同一连接、同一房间、同一场次的成员身份。场次编号不授予入房权限。建房持久化失败返回 `storage_unavailable`，不发送快照。
- `generate_invite_token` 仅允许房内成员请求。无密码房返回普通链接；密码房邀请 3 分钟有效。失效返回 `invalid_invite`，原页面可改用 4 位密码。返回成员提交同一客户端标识与本人恢复凭据。
- `update_nickname` 后由 `user_updated` 广播确认后的数据，客户端更新自己的昵称缓存。加入/离开/房主变更分别使用 `user_joined`、`user_left`、`host_updated`。
- `room_closed(sessionId, stopped)` 通知管理员结束场次，`stopped` 表示有未完成的分享。只清除本场恢复凭据、回房入口与缓存句柄，释放临时资源、停止重入并回首页。已导出的文件保留。`kicked(reason, cause)` 区分房主移除 `removed` 和同一身份的连接替换 `replaced`，后者保留同场恢复能力。
- `kick_user` 仅房主可调用；被移除客户端在当前房间关闭前不能加入，相同昵称/IP 的新成员在 5 分钟内受限。有效的其他成员恢复凭据不受临时 IP/昵称限制。
- `send_message` 携带客户端请求 ID 和文本，由服务端按成员与 ID 去重并确认，记录成员身份及时间。系统消息有明确类别。服务端和前端按消息 ID 原位更新。历史上限为 100 条，淘汰时保留未结束的分享；确认 ID 在 15 分钟内最多保留 2048 个，防止确认丢失后历史滚出导致重复发送。房主通过 `clear_chat_history` 清空已结束的记录，广播 `chat_cleared`。进行中的分享仍可操作。

## 影片权威状态

`RoomMedia` 由服务端持有：

- `revision`：房间媒体版本，换片、撤销当前影片、移交房主时递增（匹配者接任保留当前影片与字幕）。
- `source` 为 null、`{ kind: "file", file }` 或 `OnlineVideo`。本地身份包含文件名、大小和完整 SHA-256。在线身份含来源、稳定视频 ID、片名与分 P，另带临时 `stream: { version, url }`。
- `playback`：当前版本、服务端 sequence、采样时间、影片时间点（秒）、基础倍速、播放/暂停/等待/结束状态与更新类别；空媒体为 null。
- `subtitle`：当前媒体归属的 WebVTT 文本和文件名，未上传为 null。

流程：

1. 浏览器先准备本地预览，后台验证完整 SHA-256。完成身份与媒体元数据后通过 `update_media` 更新自己的已选影片和时长；显式撤销先上报 `{ file: null, revision }`。在线片只接受房主针对当前版本的撤销，迟到的文件信息不能覆盖在线片。
2. 房主的不同文件使服务端开启新 revision，将 playback 初始化为零秒暂停并清空字幕，向全房发送 `media_updated`；成员状态使用 `user_updated`。
3. 房主通过 `playback_command` 提交 play / pause / seek / restore / rate / waiting / ended 或播放中的 heartbeat（约 2 秒）。服务端验证当前连接是房主、影片存在、revision 匹配、数值有限，更新 sequence 并广播 `playback_updated`。客户端通过 revision/sequence 接受当前快照，只作用于哈希和大小一致的本地文件或当前版本的在线影片。
4. `measure_latency` 是轻量确认请求，用于客户端估算一程延迟。服务端用单调时钟投影重入时的播放时间，成员用接收时的单调时钟继续估算。
5. 房主通过带确认的 `sync_subtitle` 提交当前 revision 的规范化 WebVTT 或 null 移除字幕，不超过 500 KB。服务端校验后写入媒体快照并广播 `media_updated`。晚加入者从 `room_joined.media.subtitle` 恢复，因此不依赖进入房间组件前后的事件时机。

### 在线点播

1. 房主粘贴完整视频链接。客户端按[共享规则](../packages/shared/src/videoLinks.ts)匹配平台并清除片段和无关查询参数，再发送 `identify_video(url)`。服务端独立校验链接长度（最多 2048 个字符）、协议和域名，按识别出的平台调用解析器。哔哩哔哩只保留分 P 参数 `p`，从详情页路径中提取编号，访问固定平台 API 并禁止跟随重定向。确认回包中的 `candidate` 含候选 ID、来源、标题、可选的封面地址 `coverUrl`、分集选择器名称 `partLabel`、分集、各集时长和默认分集 ID。候选只在当前房主连接和房间版本内有效，五分钟后失效，再次识别使先前候选失效。页面在输入变化或关闭时忽略旧确认，服务端按请求序号丢弃过时结果。哔哩哔哩封面仅允许 i 加数字的 hdslb.com 子域，统一为 HTTPS，仅在房主预览中使用，不进入媒体快照。
2. `select_video({ candidateId, partId, revision })` 再次检查房主、房间、版本与候选。取址成功且上下文仍有效才取消旧传输、清除字幕和成员文件状态，广播新的 `media_updated` 和 `user_updated`。起始地址版本为 1，影片从零暂停。识别或取址失败保留原片。错误码包括 `unsupported_source`、`part_missing`、`source_unavailable` 与 `invalid_media`。
3. 成员和房主发送 `online_ready({ revision, duration })`。首帧解码后提交实际时长，出错时提交 null。服务端只接受在线片的当前版本，通过 `onlinePlayback` 广播成员的影片版本和就绪或失败状态，成功时附带时长。就绪人数与移交资格使用同一判断。
4. `refresh_stream({ revision, version })` 只允许当前成员请求。较旧版本直接取得最新地址，当前版本合并并发解析，未来版本或已换片的请求被拒。只向请求者返回 `{ stream }`，不推进影片 revision 或播放 sequence。重连或字幕快照不会强制健康播放器换址。识别与选片共用每连接每分钟 12 次的限制，换址按当前房间影片每分钟最多解析 12 次。
5. 网络或来源错误自动换址一次，重新出帧五秒内再失败需手动重试。解码失败直接提示重试。自动播放被拒使用播放授权入口。房主发生错误时以 `waiting` 冻结进度，恢复后发送 `restore`。成员单端故障不改变房间播放状态。

## WebRTC 文件

只允许已验证的本地文件。每个接收者使用独立传输 ID，绑定房间和媒体 revision；每房间至多两笔建立直连或进行中，已接受的邀请依序排队；服务端只保留信令会话，不接收视频字节。

1. 房主发送 `send_transfer_offer`（文件信息、媒体 revision、含一至两项的目标列表、确认回调）；每项包含独立传输 ID 和接收连接 ID。服务端先核对整批成员与已发布的影片，再逐人创建邀请，通过 `receive_message` 发布一张带发送者、接收者、文件名、大小、媒体版本和房间播放位置的分享卡，再向目标成员发送 `receive_transfer_offer`（ID、文件信息、版本）。邀请超过 120 秒未结束时客户端结束会话。
2. 成员确认接收并成功准备内存、OPFS、IndexedDB 或用户选择的可写文件后，发送 `accept_transfer`；服务端通知双方 `transfer_queued`，可用发送槽位出现时通知双方 `transfer_accepted`。
3. 双方交换 `send_transfer_description` / `transfer_description`（SDP）和 `send_ice_candidate` / `ice_candidate`（ICE）。接受后直连等待最多 45 秒。
4. 有序 DataChannel 发送二进制分片（协商支持时 256 KiB，未知上限时 16 KiB，同步拒绝消息长度后从同一偏移减半重试，最小重试分片为 1 KiB）；接收方在真实写入后回报十进制文本累计字节，每约 150 ms 刷新。发送队列最多 512 KiB，待确认字节最多 4 MiB。60 秒无进展时结束。
5. 收齐并对比完整 SHA-256 后，接收端请求 `end_transfer` (completed)。只有接受过邀请的接收端可确认完成。服务端接受的首个终态经 `transfer_ended` 通知双方；成功文件才交给播放器。其他终态为 rejected、cancelled、failed。客户端等待终态确认最多 8 秒，随后本地释放并提示失败。离房或断线也结束传输。接受与终态会以原消息 ID 更新全房的卡片。字节进度仅在两端更新。

失败结果由面向用户的 `reason` 和可选的 `details` 组成。卡片可展开并复制诊断。发生错误的一端报告阶段、已确认字节、文件总字节、首片与通道上限；信令服务用两端连接握手中的构建标识补齐版本。连接尚未建立时相应数值显示未知。

## 自动诊断

`diagnostic` 携带 `sessionId`、媒体 `revision`、当前连接递增的 `seq`。服务端按连接核对成员、场次和媒体版本，每秒最多处理 12 条，每条 JSON 最长 512 个字符。接收反馈还要核对任务、接收者、阶段及单调递增的已写入量。诊断不含昵称、凭据、原始错误或媒体内容。

- `kind: player` 携带实际跟随播放标志 `playing` 和固定分类 `issue` 或空值。成员在变化时报告，预期播放时约每 30 秒补报。播放过后持续本机等待约 2 秒才提示缓冲，稳定跟随 15 秒内反复硬纠偏 3 次提示明显不同步。正常跳转、主动脱离、等待房主和暂停均不单独记卡顿。房主使用原有播放快照判断等待和恢复，另外报告播放或预览错误。房主 8 秒、跟随者 90 秒无预期反馈标记过期。
- 在线片复用当前版本的 `online_ready`。同一端连续加载失败只记一次，换址期间暂停心跳不算反馈过期，重新解码首帧后才记恢复。首帧就绪不代表共同开播。诊断与场次历史不含片名、候选封面、平台视频 ID 或播放地址。
- `kind: stream` 只在在线片故障状态变化时发送。`state` 为 `refreshing`（请求地址）、`decoding`（已取得地址，等待新首帧）或 `retry`（等待手动重试）。可选 `error` 只取 `network`、`decode`、`format`，最后一类表示浏览器无法加载媒体，无法据此确定 CDN 的 HTTP 状态。服务端仅接受当前版本中已报告加载失败的成员，恢复首帧后清除故障。播放中还须收到实际跟随反馈或房主播放快照才记录 `resumed`，暂停或反馈过期后不再计时。
- `kind: receive` 携带 `transferId`、`step`、已写入 `bytes` 与 `stalled`。准备存储前开始报告，取消选择保存路径回到原邀请。服务端维护排队与分配，接收端报告直连、接收、校验。传输时每 10 秒补报，15 秒无写入主动报告停滞，恢复写入立即报告，30 秒无反馈只标记过期。
- `end_transfer` 失败时附带 `step` 和 `failure` 分类。服务端从当前连接确定失败端，只将阶段、固定分类和首个有效终态写入该接收者的任务。重试分配新任务编号。原有分享卡的 `reason` 和 `details` 不落库。

## 管理 HTTP

同源 `/api/admin/` 下的请求均禁止缓存。写操作要求匹配的 Origin、JSON 与 `X-Local-Party: admin` 请求头。未配置管理口令返回 503。登录以外的接口逐请求验证 Cookie，失效返回 401。

| 方法与路径                  | 行为                                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST login`、`POST logout` | 提交 `{password}` 或空对象。登录限速返回 429，退出销毁当前会话。                                                                                                                         |
| `GET live`                  | 返回 `Dashboard`，含房间播放与成员反馈、当前在线昵称、房间名、任务、最近事件、平台统计、写入可用性与按代号及任务编号生成的 `impact`。                                                    |
| `GET history`               | 按结束或发现中断的 UTC 毫秒时间筛选，`from` 含起点、`to` 不含终点。支持 `sessionId` 精确查询、`problem`、`offset`，每页 50 场。`selected` 指定详情。过期场次仍可按编号查未过期关房操作。 |
| `POST close`                | 提交 `{sessionId, impact, operation, reason}`。同一操作返回已有状态，同场并发只执行一次。影响对象有变返回 409，需重新确认。                                                              |
| `GET operations/:operation` | 按操作编号核实关房结果，回执丢失时只读查询。`pending` 为待确认，`changed` 为未执行，`closed` 为已关闭，`unknown` 为重启后无法确认。                                                      |

### 管理页播放数据

- `GET live` 中 `playback` 只描述当前片。`source` 为 `file` 或 `bilibili`，`part` 只取数字序号，`position` 与 `duration` 单位为秒，`estimated` 标记平台时长，`rate` 为房主倍速。`identifyMs`、`resolveMs` 为当前片的识别与首次取址耗时。`attempt` 独立描述最近 5 分钟的选片尝试，成功放入后清空。成员的 `ready` 对应本地匹配或在线首帧就绪。
- `platform` 聚合本分钟及前 9 个自然分钟的有效结果。`identify`、`resolve`、`refresh` 分别计次，失败场次在各阶段内去重。过期结果、输入拦截和复用地址不计。`affectedMembers` 按场次与代号去重，`recoveries` 和 `meanRecoveryMs` 按窗口内恢复首帧的次数与耗时计算。请求成功率只描述服务端请求。
- `GET history` 列表含选片次数、来源类别、片源请求失败次数、在线加载失败及恢复次数。详情事件按发生顺序返回，`media` 标识成功选片，`sourceOk` 和 `sourceFailed` 记录阶段、结果与毫秒耗时。失败原因限超时、不支持、分 P 不存在或请求未成功。成员事件区分首次就绪、换址、等待重试、首帧恢复和恢复播放。旧事件缺失的字段保持未知。历史不含分 P、时长、进度和倍速。
