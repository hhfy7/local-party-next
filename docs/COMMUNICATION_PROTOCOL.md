# 房间通信协议

Socket.IO 同源 `/socket.io/` 承载房间、媒体控制、字幕和 WebRTC 信令；HTTP 长轮询可升级到 WebSocket。事件名与 DTO 以 [共享类型](../packages/shared/src/types.ts) 为准。服务端内存模型不属于通信协议。

## 房间会话

- `create_room` / `join_room` 是带确认的请求（成功返回房间号，失败返回类型化 code 和显示文字），房间号为 5 位大写字母或数字，查询不区分大小写。输入由服务端验证。成功时先发送 `room_joined` 完整快照，再确认请求；快照包括成员与房主、最多 100 条聊天记录、当前媒体与字幕、调用者恢复凭据。
- `generate_invite_token` 仅允许房内成员请求。无密码房返回普通链接；密码房邀请 3 分钟有效。失效返回 `invalid_invite`，原页面可改用 4 位密码。返回成员提交同一客户端标识与本人恢复凭据。
- `update_nickname` 后由 `user_updated` 广播确认后的数据，客户端更新自己的昵称缓存。加入/离开/房主变更分别使用 `user_joined`、`user_left`、`host_updated`。
- `kick_user` 仅房主可调用；被移除客户端在当前房间关闭前不能加入，相同昵称/IP 的新成员在 5 分钟内受限。有效的其他成员恢复凭据不受临时 IP/昵称限制。
- `send_message` 携带客户端请求 ID 和文本，由服务端按成员与 ID 去重并确认，记录成员身份及时间。系统消息有明确类别。服务端和前端按消息 ID 原位更新。历史上限为 100 条，淘汰时保留未结束的分享；确认 ID 在 15 分钟内最多保留 2048 个，防止确认丢失后历史滚出导致重复发送。房主通过 `clear_chat_history` 清空已结束的记录，广播 `chat_cleared`。进行中的分享仍可操作。

## 影片权威状态

`RoomMedia` 由服务端持有：

- `revision`：房间媒体版本，换片、撤销当前影片、移交房主时递增（匹配者接任保留当前影片与字幕）。
- `source` 为 null、`{ kind: "file", file }` 或 `OnlineVideo`。本地身份包含文件名、大小和完整 SHA-256。在线身份含来源、稳定视频 ID、片名与分集。`player: "youtube"` 按视频 ID 创建官方播放器，分集 ID 固定为 `main`。只有 `player: "native"` 带临时 `stream: { version, url }`。
- `playback`：当前版本、服务端 sequence、采样时间、影片时间点（秒）、基础倍速、播放/暂停/等待/结束状态与更新类别；空媒体为 null。
- `subtitle`：当前媒体归属的 WebVTT 文本和文件名，未上传为 null。

流程：

1. 浏览器先准备本地预览，后台验证完整 SHA-256。完成身份与媒体元数据后通过 `update_media` 更新自己的已选影片和时长；显式撤销先上报 `{ file: null, revision }`。在线片只接受房主针对当前版本的撤销，迟到的文件信息不能覆盖在线片。
2. 房主的不同文件使服务端开启新 revision，将 playback 初始化为零秒暂停并清空字幕，向全房发送 `media_updated`；成员状态使用 `user_updated`。
3. 房主通过 `playback_command` 提交 play / pause / seek / restore / rate / waiting / ended 或播放中的 heartbeat（约 2 秒）。服务端验证当前连接是房主、影片存在、revision 匹配、数值有限，更新 sequence 并广播 `playback_updated`。客户端通过 revision/sequence 接受当前快照，只作用于哈希和大小一致的本地文件或当前版本的在线影片。
4. `measure_latency` 是轻量确认请求，用于客户端估算一程延迟。服务端用单调时钟投影重入时的播放时间，成员用接收时的单调时钟继续估算。
5. 仅本地和原生在线片支持外部字幕。YouTube 会话拒绝字幕写入。房主通过带确认的 `sync_subtitle` 提交当前 revision 的规范化 WebVTT 或 null 移除字幕，不超过 500 KB。服务端校验后写入媒体快照并广播 `media_updated`。晚加入者从 `room_joined.media.subtitle` 恢复，因此不依赖进入房间组件前后的事件时机。

### 在线点播

1. 房主粘贴完整视频链接。客户端按[共享规则](../packages/shared/src/videoLinks.ts)匹配平台并清除片段和无关查询参数，再发送 `identify_video(url)`。服务端独立校验链接长度（最多 2048 个字符）、协议和域名，按识别出的平台调用解析器。哔哩哔哩只保留分 P 参数 `p`，从详情页路径中提取编号，访问固定平台 API 并禁止跟随重定向。YouTube 支持单条 watch、youtu.be、shorts 和 embed 链接，统一为只保留 `v` 的 HTTPS watch 链接。未设置密钥时跳过平台请求。密钥缺失、无效或配额用尽时，只向房主返回 `source_unavailable` 及「暂不支持 YouTube 播放」提示。确认回包中的 `candidate` 含候选 ID、来源、标题、可选的封面地址 `coverUrl`、分集选择器名称 `partLabel`、分集、各集时长和默认分集 ID。候选只在当前房主连接和房间版本内有效，五分钟后失效，再次识别使先前候选失效。页面在输入变化或关闭时忽略旧确认，服务端按请求序号丢弃过时结果。哔哩哔哩封面仅允许 i 加数字的 hdslb.com 子域，统一为 HTTPS。YouTube 封面限 `https://i.ytimg.com/vi/<视频 ID>/` 下的地址。封面只用于房主预览，不进入媒体快照。
2. `select_video({ candidateId, partId, revision })` 再次检查房主、房间、版本与候选。原生片需先取址，YouTube 直接采用已识别的 ID。确认上下文仍有效后才取消旧传输、清除字幕和成员文件状态，广播新的 `media_updated` 和 `user_updated`。原生片的起始地址版本为 1。两种影片都从零暂停。识别或取址失败保留原片。错误码包括 `unsupported_source`、`part_missing`、`source_unavailable` 与 `invalid_media`。
3. 成员和房主发送 `online_ready({ revision, duration })`。原生片首帧解码后、YouTube 进入播放且取得有效时长后，提交实际时长，出错时提交 null。服务端只接受在线片的当前版本，通过 `onlinePlayback` 广播成员的影片版本和就绪或失败状态，成功时附带时长。就绪人数与移交资格使用同一判断。
4. `refresh_stream({ revision, version })` 只允许当前原生在线片的房间成员请求。较旧版本直接取得最新地址，当前版本合并并发解析，未来版本或已换片的请求被拒。只向请求者返回 `{ stream }`，不推进影片 revision 或播放 sequence。重连或字幕快照不会强制健康播放器换址。每个平台独立限流，同一平台的识别与选片共用每连接每分钟 12 次的限制，换址按当前房间影片每分钟最多解析 12 次。
5. 原生片遇到网络或来源错误自动换址一次，重新出帧五秒内再失败需手动重试。解码失败直接提示重试。自动播放被拒使用播放授权入口。房主发生错误时以 `waiting` 冻结进度，恢复后发送 `restore`。成员单端故障不改变房间播放状态。
6. YouTube 无需换址。成员首次开启跟随后应用最新快照，等待授权或被浏览器拦截时通过 `update_follow_state` 报告 `blocked`，自行操作或倍速不受支持时报告 `local`。本机重新加载播放器后重新读取当前房间进度。房主重新载入时先恢复到暂停状态。

## WebRTC 文件

只允许已验证的本地文件。每个接收者使用独立传输 ID，绑定房间和媒体 revision；每房间至多两笔建立直连或进行中，已接受的邀请依序排队；服务端只保留信令会话，不接收视频字节。

1. 房主发送 `send_transfer_offer`（文件信息、媒体 revision、含一至两项的目标列表、确认回调）；每项包含独立传输 ID 和接收连接 ID。服务端先核对整批成员与已发布的影片，再逐人创建邀请，通过 `receive_message` 发布一张带发送者、接收者、文件名、大小、媒体版本和房间播放位置的分享卡，再向目标成员发送 `receive_transfer_offer`（ID、文件信息、版本）。邀请超过 120 秒未结束时客户端结束会话。
2. 成员确认接收并成功准备内存、OPFS、IndexedDB 或用户选择的可写文件后，发送 `accept_transfer`；服务端通知双方 `transfer_queued`，可用发送槽位出现时通知双方 `transfer_accepted`。
3. 双方交换 `send_transfer_description` / `transfer_description`（SDP）和 `send_ice_candidate` / `ice_candidate`（ICE）。接受后直连等待最多 45 秒。
4. 有序 DataChannel 发送二进制分片（协商支持时 256 KiB，未知上限时 16 KiB，同步拒绝消息长度后从同一偏移减半重试，最小重试分片为 1 KiB）；接收方在真实写入后回报十进制文本累计字节，每约 150 ms 刷新。发送队列最多 512 KiB，待确认字节最多 4 MiB。60 秒无进展时结束。
5. 收齐并对比完整 SHA-256 后，接收端请求 `end_transfer` (completed)。只有接受过邀请的接收端可确认完成。服务端接受的首个终态经 `transfer_ended` 通知双方；成功文件才交给播放器。其他终态为 rejected、cancelled、failed。客户端等待终态确认最多 8 秒，随后本地释放并提示失败。离房或断线也结束传输。接受与终态会以原消息 ID 更新全房的卡片。字节进度仅在两端更新。

失败结果由面向用户的 `reason` 和可选的 `details` 组成。卡片可展开并复制诊断。发生错误的一端报告阶段、已确认字节、文件总字节、首片与通道上限；信令服务用两端连接握手中的构建标识补齐版本。连接尚未建立时相应数值显示未知。
