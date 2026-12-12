# 房间通信协议

Socket.IO 同源 `/socket.io/` 承载房间、媒体控制、字幕和 WebRTC 信令；HTTP 长轮询可升级到 WebSocket。事件名与 DTO 以 [共享类型](../packages/shared/src/types.ts) 为准。服务端内存模型不属于通信协议。

## 页面版本

提供前端静态文件的服务端在每次连接建立时向该连接发送一次 `client_build(buildTime)`，包含当前前端构建时间字符串。首页和房间页都接收，重连时重新比较。客户端只检查是否与本页构建时间相同，回滚同样适用。版本差异只用于提醒，不阻止入房或恢复，不触发自动刷新。开发环境由 Vite 单独提供页面，后端不发送该事件。

## 房间会话

- `create_room` 和 `join_room` 都带唯一的 `requestId` 和稳定 `clientId`。5 位房号不区分大小写。服务端在原连接发 `confirm_room(requestId, reply)`，只有当前进入意图回答 true 才核验身份、容量和场次并分配席位。成功回执直接携带房号、场次 `instanceId`、请求 ID、房名、房主、成员、历史、影片和恢复凭据。失败回执给出 code 和错误文字。客户端只提交一次当前连接的当前请求。
- 客户端在写入后发 `room_received(requestId, persisted)`。若原凭据有效但无法持久化新凭据，双方沿用原凭据，旧请求不再拥有连接。客户端总等待 8 秒，放弃时以 `leave_room(requestId)` 撤销当前请求或离开该次入房。服务端预确认期间不占座，已分配但未收到最终确认的席位最多保留 10 秒，随后释放席位并恢复已确认的凭据。明确取消会使本次凭据失效。若最终确认在断线或超时中丢失，浏览器可能已落盘，服务端只在该成员没有在线席位时接受这一次中断的凭据。下一次入房确认、移除成员或房间销毁会使它失效。主动离房立即移交，意外短断保留房主 5 秒，空房保留 5 分钟。
- `kicked(reason)` 通知移除、连接替换或入房确认超时，终止本次恢复。重连以原场次、稳定身份、本人凭据和 `previousRequestId` 校验，每个新连接只自动尝试一次。普通新标签有当前凭据才可替换连接。
- `generate_invite_token` 仅允许房内成员请求。无密码房返回普通链接；密码房邀请绑定场次，3 分钟有效，放在 URL 的 `#token=` 片段中。入房后先清除片段再挂载播放器。失效返回 `invalid_invite`，原页面可改用 4 位密码。返回成员提交同一客户端标识与本人恢复凭据。
- `update_nickname` 后由 `user_updated` 广播确认后的数据，客户端更新自己的昵称缓存。加入/离开/房主变更分别使用 `user_joined`、`user_left`、`host_updated`。
- `kick_user` 仅房主可调用；被移除客户端在当前房间关闭前不能加入，相同昵称/IP 的新成员在 5 分钟内受限。有效的其他成员恢复凭据不受临时 IP/昵称限制。
- `send_message` 携带客户端请求 ID 和文本，由服务端按成员与 ID 去重并确认，记录成员身份及时间。系统消息有明确类别。服务端和前端按消息 ID 原位更新。历史上限为 100 条，淘汰时保留未结束的分享；确认 ID 在 15 分钟内最多保留 2048 个，防止确认丢失后历史滚出导致重复发送。房主通过 `clear_chat_history` 清空已结束的记录，广播 `chat_cleared`。进行中的分享仍可操作。

## 影片权威状态

`RoomMedia` 由服务端持有：

- `revision`：房间媒体版本，换片、撤销当前影片、移交房主时递增（匹配者接任保留当前影片与字幕）。
- `source` 为 null、`{ kind: "file", file }` 或 `OnlineVideo`。本地身份包含文件名、大小和完整 SHA-256。在线身份含来源、稳定视频 ID、片名与分集。`player: "youtube"` 按视频 ID 创建官方播放器，分集 ID 固定为 `main`。只有 `player: "native"` 带临时 `stream: { version, url }`。
- `playback`：当前版本、服务端 sequence、最近一次跳转 lastSeek、采样时间、影片时间点（秒）、基础倍速、播放/暂停/等待/结束状态与更新类别；空媒体为 null。
- `subtitle`：当前媒体归属的 WebVTT 文本和文件名，未上传为 null。

流程：

1. 本地文件先在本机预览。只有选片时和首帧、完整 SHA-256 就绪时都是同场次、同一房主连接，且版本有效，才发送 `publish_file({requestId, revision, file})`。服务端独立核对房主、当前入房请求和版本，仅提取发布文件的名称、大小和摘要。确认打开替换文件时以 file 为 null 撤销当前片，随后使用撤销后的 revision。取消文件选择器不会撤片，重连、接任及接收完成均不主动发布。
2. 换片或撤销通过 `media_updated` 广播新版本，换片归零暂停并清除字幕。各端按大小和完整 SHA-256 本机比较，发送 `report_file_match`。不匹配只报 revision 和 matched=false，匹配后附 loading、ready 或 failed，ready 时提交时长供服务端限幅。此事件无权改片。公开成员统一只含 id、username、clientId、roomId 和可选 followState、matchedRevision、playbackStatus。实时 `user_updated` 和快照都不携带成员本机文件字段或时长。
3. 房主通过 `playback_command` 提交 play / pause / seek / restore / rate / waiting / ended 或播放中的 heartbeat（约 2 秒）。服务端验证当前连接是房主、影片存在、revision 匹配、数值有限，更新 sequence 并广播 `playback_updated`。客户端通过 revision/sequence 接受当前快照，只作用于哈希和大小一致的本地文件或当前版本的在线影片。服务端在 `lastSeek` 中记录当前版本最近一次房主跳转的序号和目标秒数 `{sequence, timestamp}`，初始、换片或移交时为 null。目标按片长限幅，不计传输延迟，不随心跳推进。临时暂停的成员看到新跳转后只更新暂停画面，恢复时再按最新快照同步。
4. `measure_latency` 回执带服务端毫秒时间。两种播放器将本地单调时钟与服务端时间对齐，每 10 秒取一次往返中点，优先使用近 20 秒内往返较短的样本。探测超时、断线、切换身份及页面可见性变化会撤销旧估计。播放中可带 `capturedAt`，服务端只对 0–1000 ms 内的有效样本按倍速推进，再按单调时钟外推。接收端按 `sampledAt` 估算下行。暂停、等待或结束不外推。heartbeat 的 `afterSequence` 必须与当前序号一致。成员用 `update_follow_state({revision, status})` 上报跟随状态，旧版本不能覆盖当前意图。临时暂停报告 `paused`，恢复跟随报告 `following`。服务端通过 `user_updated` 通知全房，不记录个人暂停位置，不生成聊天消息，也不改变房间进度或可播放人数。
5. 仅本地和原生在线片支持外部字幕。YouTube 会话拒绝字幕写入。房主通过带确认的 `sync_subtitle` 提交当前 revision 的规范化 WebVTT 或 null 移除字幕，规范化后 UTF-8 不超过 500,000 字节。服务端校验后写入媒体快照并广播 `media_updated`。晚加入者从入房回执的 `media.subtitle` 恢复，因此不依赖进入房间组件前后的事件时机。

### 在线点播

1. 房主粘贴完整视频链接。客户端按[共享规则](../packages/shared/src/videoLinks.ts)匹配平台并清除片段和无关查询参数，再发送 `identify_video(url)`。服务端独立校验链接长度（最多 2048 个字符）、协议和域名，按识别出的平台调用解析器。哔哩哔哩只保留分 P 参数 `p`，从详情页路径中提取编号，访问固定平台 API 并禁止跟随重定向。YouTube 支持单条 watch、youtu.be、shorts 和 embed 链接，统一为只保留 `v` 的 HTTPS watch 链接。未设置密钥时跳过平台请求。密钥缺失、无效或配额用尽时，只向房主返回 `source_unavailable` 及「暂不支持 YouTube 播放」提示。确认回包中的 `candidate` 含候选 ID、来源、标题、可选的封面地址 `coverUrl`、分集选择器名称 `partLabel`、分集、各集时长和默认分集 ID。候选只在当前房主连接和房间版本内有效，五分钟后失效，再次识别使先前候选失效。页面在输入变化或关闭时忽略旧确认，服务端按请求序号丢弃过时结果。哔哩哔哩封面仅允许 i 加数字的 hdslb.com 子域，统一为 HTTPS。YouTube 封面限 `https://i.ytimg.com/vi/<视频 ID>/` 下的地址。封面只用于房主预览，不进入媒体快照。
2. `select_video({ candidateId, partId, revision })` 再次检查房主、房间、版本与候选。原生片需先取址，YouTube 直接采用已识别的 ID。确认上下文仍有效后才取消旧传输、清除字幕和成员文件状态，广播新的 `media_updated` 和 `user_updated`。原生片的起始地址版本为 1。两种影片都从零暂停。识别或取址失败保留原片。错误码包括 `unsupported_source`、`part_missing`、`source_unavailable` 与 `invalid_media`。
3. 成员和房主发送 `online_ready({ revision, duration })`。原生片首帧可解码、YouTube 进入播放后，取得有限且大于零的实际时长才上报。时长暂为零时继续等待，不记为已上报。出错时提交 null。服务端只接受在线片的当前版本，公开 matchedRevision 和 playbackStatus，时长不广播。可播放人数和优先移交资格都要求当前片匹配且可播，成员临时暂停保留匹配。
4. `refresh_stream({ revision, version })` 只允许当前原生在线片的房间成员请求。较旧版本直接取得最新地址，当前版本合并并发解析，未来版本或已换片的请求被拒。只向请求者返回 `{ stream }`，不推进影片 revision 或播放 sequence。重连或字幕快照不会强制健康播放器换址。每个平台独立限流，同一平台的识别与选片共用每连接每分钟 12 次的限制，换址按当前房间影片每分钟最多解析 12 次。
5. 原生片遇到网络或来源错误自动换址一次。请求超时 12 秒，收到地址后另等 15 秒加载首帧，仅有元数据仍算加载中，超时可手动重试。重新出帧五秒内再失败需手动重试。解码失败直接提示重试。成员有声自动播放被拒后尝试静音跟随，仍被拒绝才上报 blocked。成员点播放后按最新快照追赶。房主发生错误时以 `waiting` 冻结进度，恢复后发送 `restore`。成员单端故障不改变房间播放状态。
6. YouTube 无需换址。成员首次开启跟随后应用最新快照，等待授权或被浏览器拦截时通过 `update_follow_state` 报告 `blocked`，设备不支持房主倍速时报告 `unsupportedRate`。成员使用官方播放器暂停和恢复时沿用房间的临时暂停规则，手动跳转或调速会自动纠正。本机重新加载播放器后重新读取当前房间进度。房主重新载入时先恢复到暂停状态。

## WebRTC 文件

只允许已验证的本地文件。每个接收者使用独立传输 ID，绑定房间和媒体 revision；每房间至多两笔建立直连或进行中，已接受的邀请依序排队；服务端只保留信令会话，不接收视频字节。

1. 房主发送 `send_transfer_offer`（文件信息、媒体 revision、含一至两项的目标列表、确认回调）；每项包含独立传输 ID 和接收连接 ID。服务端先核对整批成员与已发布的影片，再逐人创建邀请，通过 `receive_message` 发布一张带发送者、接收者、文件名、大小、媒体版本和房间播放位置的分享卡，再向目标成员发送 `receive_transfer_offer`（ID、文件信息、版本）。定向通知在连接建立时就由客户端保存，与当前连接、成员、传输 ID 和 revision 一起校验。卡片本身不授予接收权。120 秒未响应由服务端和两端收回，迟到或重复的状态不能复活终态。
2. 成员确认接收并成功准备内存、OPFS、IndexedDB 或用户选择的可写文件后，发送 `accept_transfer`；服务端通知双方 `transfer_queued`，可用发送槽位出现时通知双方 `transfer_accepted`。
3. 双方交换 `send_transfer_description` / `transfer_description`（SDP）和 `send_ice_candidate` / `ice_candidate`（ICE）。接受后直连等待最多 45 秒。
4. 有序 DataChannel 发送二进制分片（协商支持时 256 KiB，未知上限时 16 KiB，同步拒绝消息长度后从同一偏移减半重试，最小重试分片为 1 KiB）；接收方在真实写入后回报十进制文本累计字节，首笔立即确认，随后每累计写入 1 MiB 或达到 150 ms 确认，卡片更新另行限频。发送队列最多 512 KiB，待确认字节最多 4 MiB。60 秒无进展时结束。
5. 收齐并对比完整 SHA-256 并完成写入提交后，接收端请求 `end_transfer` (completed)。只有接受过邀请的接收端可确认完成。服务端接受的首个终态经 `transfer_ended` 通知双方；成功文件才交给播放器。其他终态为 rejected、cancelled、failed。客户端等待终态确认最多 8 秒，超时释放未交付的暂存文件。指定设备文件关闭写入器后，如果回读大小与声明不符，提示写入不完整，不交付播放器。文件提交成功但断线或未获确认时，提示本机已保存、房间未确认，可自行打开。提交中的断线等待关闭结果，不会清理用户目标文件。离房或断线也结束传输。接受与终态会以原消息 ID 更新全房的卡片。字节进度仅在两端更新。

失败结果由面向用户的 `reason` 和可选的 `details` 组成。卡片可展开并复制诊断。发生错误的一端报告阶段、已确认字节、文件总字节、首片与通道上限；信令服务用两端连接握手中的构建标识补齐版本。连接尚未建立时相应数值显示未知。
