# 房间通信协议

Socket.IO 同源 `/socket.io/` 承载房间、媒体控制、字幕和 WebRTC 信令；HTTP 长轮询可升级到 WebSocket。事件名与 DTO 以 [共享类型](../packages/shared/src/types.ts) 为准。服务端内存模型不属于通信协议。

## 页面版本

提供前端静态文件的服务端在每次连接建立时向该连接发送一次 `client_build(buildTime)`，包含当前前端构建时间字符串。首页和房间页都接收，重连时重新比较。客户端只检查是否与本页构建时间相同，回滚同样适用。版本差异只用于提醒，不阻止入房或恢复，不触发自动刷新。开发环境由 Vite 单独提供页面，后端不发送该事件。

## 房间会话

- `create_room` 和 `join_room` 都带唯一的 `requestId` 和稳定 `clientId`。5 位房号不区分大小写。服务端在原连接发 `confirm_room(requestId, reply)`，只有当前进入意图回答 true 才核验身份、容量和场次并分配席位。普通及免密邀请将场次放入 `?session=`，加入时以 `instanceId` 核验，场次不符返回 `session_ended`。建房须先提交 SQLite，失败返回 `storage_unavailable`。成功回执直接携带房号、本人代号 `alias`、场次 `instanceId`、请求 ID、房名、房主、成员、历史、影片和恢复凭据。失败回执给出 code 和错误文字。客户端只提交一次当前连接的当前请求。
- 客户端在写入后发 `room_received(requestId, persisted)`。若原凭据有效但无法持久化新凭据，双方沿用原凭据，旧请求不再拥有连接。客户端总等待 8 秒，放弃时以 `leave_room(requestId)` 撤销当前请求或离开该次入房。服务端预确认期间不占座，已分配但未收到最终确认的席位最多保留 10 秒，随后释放席位并恢复已确认的凭据。明确取消会使本次凭据失效。若最终确认在断线或超时中丢失，浏览器可能已落盘，服务端只在该成员没有在线席位时接受这一次中断的凭据。下一次入房确认、移除成员或房间销毁会使它失效。主动离房立即移交，意外短断保留房主 5 秒，空房保留 5 分钟。
- `kicked(reason, cause)` 通知房主移除（`removed`）、同一身份的连接替换（`replaced`）或入房确认超时（`timeout`），终止本次恢复。重连以原场次、稳定身份、本人凭据和 `previousRequestId` 校验，每个新连接只自动尝试一次。普通新标签有当前凭据才可替换连接。
- `generate_invite_token` 仅允许房内成员请求。无密码房返回普通链接；密码房邀请绑定场次，3 分钟有效，放在 URL 的 `#token=` 片段中。入房后先清除片段再挂载播放器。失效返回 `invalid_invite`，原页面可改用 4 位密码。返回成员提交同一客户端标识与本人恢复凭据。
- `update_nickname` 后由 `user_updated` 广播确认后的数据，客户端更新自己的昵称缓存。加入/离开/房主变更分别使用 `user_joined`、`user_left`、`host_updated`。
- `room_closed(instanceId, stopped)` 通知管理员结束场次，`stopped` 表示有未完成的分享。只清除本场恢复凭据、回房入口与缓存句柄，释放临时资源、停止重入并回首页。已导出的文件保留。
- `kick_user` 仅房主可调用；被移除客户端在当前房间关闭前不能加入，相同昵称/IP 的新成员在 5 分钟内受限。有效的其他成员恢复凭据不受临时 IP/昵称限制。
- `send_message` 携带客户端请求 ID 和文本，由服务端按成员与 ID 去重并确认，记录成员身份及时间。系统消息有明确类别。服务端和前端按消息 ID 原位更新。历史上限为 100 条，淘汰时保留未结束的分享；确认 ID 在 15 分钟内最多保留 2048 个，防止确认丢失后历史滚出导致重复发送。房主通过 `clear_chat_history` 清空已结束的记录，广播 `chat_cleared`。进行中的分享仍可操作。

## 影片权威状态

`RoomMedia` 由服务端持有：

- `revision`：房间媒体版本，换片、撤销当前影片、移交房主时递增（匹配者接任保留当前影片与字幕）。
- `source` 为 null、`{ kind: "file", file }` 或 `OnlineVideo`。本地身份包含文件名、大小和完整 SHA-256。在线身份含来源、稳定视频 ID、片名与分集。`player: "youtube"` 按视频 ID 创建官方播放器，分集 ID 固定为 `main`。只有 `player: "native"` 带临时 `stream: { version, url }`。
- `playback`：当前版本、服务端 sequence、最近一次跳转 lastSeek、采样时间、影片时间点（秒）、基础倍速、播放/暂停/等待/结束状态与更新类别；空媒体为 null。
- `subtitle`：当前字幕的文件名、独立版本号、传输长度和 gzip 标志，未上传为 null。快照不携带正文。

流程：

1. 房主在本机确认所选文件名和大小后打开预览，取消不影响原片。只有选片时和首帧、完整 SHA-256 就绪时都是同场次、同一房主连接，且版本有效，才发送 `publish_file({requestId, revision, file})`。服务端独立核对房主、当前入房请求和版本，仅提取发布文件的名称、大小和摘要。确认打开替换文件时以 file 为 null 撤销当前片，随后使用撤销后的 revision。取消文件选择器不会撤片，重连、接任及接收完成均不主动发布。
2. 换片或撤销通过 `media_updated` 广播新版本，换片归零暂停并清除字幕。各端按大小和完整 SHA-256 本机比较，发送 `report_file_match`。不匹配只报 revision 和 matched=false，匹配后附 loading、ready 或 failed，ready 时提交时长供服务端限幅。此事件无权改片。公开成员统一只含 id、username、clientId、roomId 和可选 followState、matchedRevision、playbackStatus。实时 `user_updated` 和快照都不携带成员本机文件字段或时长。
3. 房主通过 `playback_command` 提交 play / pause / seek / restore / rate / waiting / ended 或播放中的 heartbeat（约 2 秒）。服务端验证当前连接是房主、影片存在、revision 匹配、数值有限，更新 sequence 并广播 `playback_updated`。客户端通过 revision/sequence 接受当前快照，只作用于哈希和大小一致的本地文件或当前版本的在线影片。服务端在 `lastSeek` 中记录当前版本最近一次房主跳转的序号和目标秒数 `{sequence, timestamp}`，初始、换片或移交时为 null。目标按片长限幅，不计传输延迟，不随心跳推进。临时暂停的成员看到新跳转后只更新暂停画面，恢复时再按最新快照同步。
4. `measure_latency` 回执带服务端毫秒时间。两种播放器将本地单调时钟与服务端时间对齐，每 10 秒取一次往返中点，优先使用近 20 秒内往返较短的样本。探测超时、断线、切换身份及页面可见性变化会撤销旧估计。播放中可带 `capturedAt`，服务端只对 0–1000 ms 内的有效样本按倍速推进，再按单调时钟外推。接收端按 `sampledAt` 估算下行。暂停、等待或结束不外推。heartbeat 的 `afterSequence` 必须与当前序号一致。成员用 `update_follow_state({revision, status})` 上报跟随状态，旧版本不能覆盖当前意图。临时暂停报告 `paused`，恢复跟随报告 `following`。服务端通过 `user_updated` 通知全房，不记录个人暂停位置，不生成聊天消息，也不改变房间进度或可播放人数。
5. 仅本地和原生在线片支持外部字幕。YouTube 会话拒绝字幕写入。字幕传输遵守下列规则。

### 字幕分发

- 房主发送 `sync_subtitle({ revision, subtitle })`。null 移除字幕。否则携带 name、version、size、gzip、offset 和二进制 chunk。首块从 0 开始且 version 为 null，成功回执给出服务端分配的版本，续块必须携带此版本并紧接上块。规范化 WebVTT 和传输内容分别限制为 500,000 字节。超过 4 KiB 且压缩有收益时浏览器使用 gzip。
- 每次只发一块，除尾块外固定 4 KiB，收到确认后再发下一块。传输中允许穿插播放命令。服务端仅为当前房主暂存一份未完成上传，重选、移除、换片、离房时释放。完整收齐后限制解压大小，检查 UTF-8 和 WebVTT，再替换旧轨并广播 `media_updated`。上传失败不影响已发布的字幕。字幕更新不改变影片 revision，也不重置场次的播放诊断或新增换片记录。
- 入房和重连回执只带 `media.subtitle` 描述。匹配影片的客户端通过 `read_subtitle({ revision, version, offset })` 顺序获取正文，每人最多一块在途。服务端逐块核对已确认的当前成员、影片版本、字幕版本和偏移。换片、移除或被移出后不能再取旧块。房主复用刚验证过的原文，接收失败时可原地重试，迟到结果不能覆盖新轨。

### 在线点播

1. 房主粘贴完整视频链接。客户端按[共享规则](../packages/shared/src/videoLinks.ts)匹配平台并清除片段和无关查询参数，再发送 `identify_video(url)`。服务端独立校验链接长度（最多 2048 个字符）、协议和域名，按识别出的平台调用解析器。哔哩哔哩只保留分 P 参数 `p`，从详情页路径中提取编号，访问固定平台 API 并禁止跟随重定向。YouTube 支持单条 watch、youtu.be、shorts 和 embed 链接，统一为只保留 `v` 的 HTTPS watch 链接。未设置密钥时跳过平台请求。密钥缺失、无效或配额用尽时，只向房主返回 `source_unavailable` 及「暂不支持 YouTube 播放」提示。确认回包中的 `candidate` 含候选 ID、来源、标题、可选的封面地址 `coverUrl`、分集选择器名称 `partLabel`、分集、各集时长和默认分集 ID。候选只在当前房主连接和房间版本内有效，五分钟后失效，再次识别使先前候选失效。页面在输入变化或关闭时忽略旧确认，服务端按请求序号丢弃过时结果。哔哩哔哩封面仅允许 i 加数字的 hdslb.com 子域，统一为 HTTPS。YouTube 封面限 `https://i.ytimg.com/vi/<视频 ID>/` 下的地址。封面只用于房主预览，不进入媒体快照。
2. `select_video({ candidateId, partId, revision })` 再次检查房主、房间、版本与候选。原生片需先取址，YouTube 直接采用已识别的 ID。确认上下文仍有效后才取消旧传输、清除字幕和成员文件状态，广播新的 `media_updated` 和 `user_updated`。原生片的起始地址版本为 1。两种影片都从零暂停。识别或取址失败保留原片。错误码包括 `unsupported_source`、`part_missing`、`source_unavailable` 与 `invalid_media`。
3. 成员和房主发送 `online_ready({ revision, duration })`。原生片首帧可解码、YouTube 进入播放后，取得有限且大于零的实际时长才上报。时长暂为零时继续等待，不记为已上报。出错时提交 null。服务端只接受在线片的当前版本，公开 matchedRevision 和 playbackStatus，时长不广播。可播放人数和优先移交资格都要求当前片匹配且可播，成员临时暂停保留匹配。
4. `refresh_stream({ revision, version })` 只允许当前原生在线片的房间成员请求。较旧版本直接取得最新地址，当前版本合并并发解析，未来版本或已换片的请求被拒。只向请求者返回 `{ stream }`，不推进影片 revision 或播放 sequence。重连或字幕快照不会强制健康播放器换址。每个平台独立限流，同一平台的识别与选片共用每连接每分钟 12 次的限制，换址按当前房间影片每分钟最多解析 12 次。
5. 原生片遇到网络或来源错误自动换址一次。前台播放或房主正在下载首帧时，在已有两秒心跳上检查数据不足且播放位置与缓冲量均无进展的情况。从第一次观察起持续 15 秒，在下一次检查时触发同样的恢复流程。离线时不请求新地址，已发生的网络错误等网络和房间连接都恢复后再处理。请求超时 12 秒，收到地址后另等 15 秒加载首帧，仅有元数据仍算加载中，超时可手动重试。重新出帧后须稳定五秒才允许下次自动换址，检查时应已完成定位、有画面且播放进度推进或处于暂停。解码失败直接提示重试。成员有声自动播放被拒后尝试静音跟随，仍被拒绝才上报 blocked。成员点播放后按最新快照追赶。房主发生错误时以 `waiting` 冻结进度，恢复后发送 `restore`。成员单端故障不改变房间播放状态。
6. YouTube 无需换址。成员首次开启跟随后应用最新快照，等待授权或被浏览器拦截时通过 `update_follow_state` 报告 `blocked`，设备不支持房主倍速时报告 `unsupportedRate`。成员使用官方播放器暂停和恢复时沿用房间的临时暂停规则，手动跳转或调速会自动纠正。本机重新加载播放器后重新读取当前房间进度。房主重新载入时先恢复到暂停状态。

## WebRTC 文件

只允许已验证的本地文件。每个接收者使用独立传输 ID，绑定房间和媒体 revision；每房间至多两笔建立直连或进行中，已接受的邀请依序排队；服务端只保留信令会话，不接收视频字节。

1. 房主发送 `send_transfer_offer`（文件信息、媒体 revision、含一至两项的目标列表、确认回调）；每项包含独立传输 ID 和接收连接 ID。服务端先核对整批成员与已发布的影片，再逐人创建邀请，通过 `receive_message` 发布一张带发送者、接收者、文件名、大小、媒体版本和房间播放位置的分享卡，再向目标成员发送 `receive_transfer_offer`（ID、文件信息、版本）。定向通知在连接建立时就由客户端保存，与当前连接、成员、传输 ID 和 revision 一起校验。卡片本身不授予接收权。120 秒未响应由服务端和两端收回，迟到或重复的状态不能复活终态。
2. 成员确认接收并成功准备内存、OPFS、IndexedDB 或用户选择的可写文件后，发送 `accept_transfer`；服务端通知双方 `transfer_queued`，可用发送槽位出现时通知双方 `transfer_accepted`。
3. 双方收到 `transfer_accepted` 后才[开始建立直连](../packages/client/src/features/transfer/TransferSession.ts)，交换 `send_transfer_description` / `transfer_description`（SDP）和 `send_ice_candidate` / `ice_candidate`（ICE）。[等待发送槽位](../packages/server/src/state/transferState.ts)的时间不计入[建连的 45 秒超时](../packages/client/src/features/transfer/__tests__/TransferSession.test.ts)。
4. 有序 DataChannel 发送二进制分片（协商支持时 256 KiB，未知上限时 16 KiB，同步拒绝消息长度后从同一偏移减半重试，最小重试分片为 1 KiB）；接收方在真实写入后回报十进制文本累计字节，首笔立即确认，随后每累计写入 1 MiB 或达到 150 ms 确认，卡片更新另行限频。发送队列最多 512 KiB，待确认字节最多 4 MiB。IndexedDB 暂存收到新片时，若累计满 1 MiB、距上次提交满 1 秒或已到尾片，就写入一批。事务提交后才确认字节。60 秒无进展时结束。
5. 收齐并对比完整 SHA-256 并完成写入提交后，接收端请求 `end_transfer` (completed)。只有接受过邀请的接收端可确认完成。服务端接受的首个终态经 `transfer_ended` 通知双方；成功文件才交给播放器。其他终态为 rejected、cancelled、failed。普通接收完成校验后即关闭直连。8 秒未获确认时显示等待提示，最多保留已校验暂存 30 秒。只有场次、入房请求、连接、传输 ID、影片版本与本机选片仍匹配时才交付一次。断开、换片或超时释放暂存后，迟到的成功记录不能覆盖本机未保留提示。其他结束请求仍等待最多 8 秒。指定设备文件关闭写入器后，如果回读大小与声明不符，提示写入不完整，不交付播放器。文件提交成功但断线或未获确认时，提示本机已保存、房间未确认，可自行打开。提交中的断线等待关闭结果，不会清理用户目标文件。离房或断线也结束传输。接受与终态会以原消息 ID 更新全房的卡片。字节进度仅在两端更新。

失败结果由面向用户的 `reason` 和可选的 `details` 组成。卡片可展开并复制诊断。发生错误的一端报告阶段、已确认字节、文件总字节、首片与通道上限；信令服务用两端连接握手中的构建标识补齐版本。连接尚未建立时相应数值显示未知。

## 自动诊断

`diagnostic` 携带 `sessionId`、媒体 `revision`、当前连接递增的 `seq`。服务端按连接核对成员、场次和媒体版本，每秒最多处理 12 条，每条 JSON 最长 512 个字符。接收反馈还要核对任务、接收者、阶段及单调递增的已写入量。诊断不含昵称、凭据、原始错误或媒体内容。

- `kind: player` 携带实际跟随播放标志 `playing` 和固定分类 `issue` 或空值。原生播放器和 YouTube 成员在状态变化时报告，预期播放时约每 30 秒补报。播放过后持续本机等待约 2 秒才提示缓冲，原生播放器稳定跟随 15 秒内反复硬纠偏 3 次提示明显不同步。正常跳转、临时暂停、等待房主和暂停均不单独记卡顿。房主使用原有播放快照判断等待和恢复，另外报告播放或预览错误。房主 8 秒、跟随者 90 秒无预期反馈标记过期。只有房主在场、快照未过期且正在播放，成员报告同版本实际跟随时，才确认首次共同开播或恢复跟随。
- 在线片复用当前版本的 `online_ready`。同一端连续加载失败只记一次，换址期间暂停心跳不算反馈过期，重新解码首帧后才记恢复。首帧就绪不代表共同开播。诊断与场次历史不含片名、候选封面、平台视频 ID 或播放地址。
- `kind: stream` 只在在线片故障状态变化时发送。`state` 为 `refreshing`（请求地址）、`decoding`（已取得地址，等待新首帧）或 `retry`（等待手动重试）。可选 `error` 只取 `network`、`decode`、`format`（浏览器无法加载媒体）、`noProgress`（持续缺数据）、`frameTimeout`（换址后首帧超时），无法据此确定 CDN 的 HTTP 状态。不上传采样值。服务端仅接受当前版本中已报告加载失败的成员，从 `retry` 进入 `refreshing` 时记录一次 `manualRetry`，不单独发消息。换址后首帧恢复时清除故障，在现有 `playError` 恢复事件中用 `result` 区分 `automatic` 和 `manual`，证据不足时不填。平均用时从故障上报算起，不含触发换址前的观察时间。播放中还须收到实际跟随反馈或房主播放快照才记录 `resumed`，暂停或反馈过期后不再计时。
- `kind: receive` 携带 `transferId`、`step`、已写入 `bytes` 与 `stalled`。准备存储前开始报告，取消选择保存路径回到原邀请。服务端维护排队与分配，接收端报告直连、接收、校验。传输时每 10 秒补报，15 秒无写入主动报告停滞，恢复写入立即报告，30 秒无反馈只标记过期。
- `end_transfer` 失败时附带 `step` 和 `failure` 分类。服务端从当前连接确定失败端，只将阶段、固定分类和首个有效终态写入该接收者的任务。重试分配新任务编号。原有分享卡的 `reason` 和 `details` 不落库。

## 管理 HTTP

同源 `/api/admin/` 下的请求均禁止缓存。写操作要求匹配的 Origin、JSON 与 `X-Local-Party: admin` 请求头。管理口令未配置、哈希或受信代理地址无效时返回 503。登录以外的接口逐请求验证 Cookie，失效返回 401。

| 方法与路径                  | 行为                                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST login`、`POST logout` | 提交 `{password}` 或空对象。同 IP 5 分钟内第 5 次错误封禁 15 分钟，限流返回 429 和 Retry-After 秒数。登录成功发放 8 小时会话，退出销毁当前会话。                                         |
| `GET live`                  | 返回 `Dashboard`，含房间播放与成员反馈、当前在线昵称、房间名、任务、最近事件、平台统计、写入可用性与按代号及任务编号生成的 `impact`。                                                    |
| `GET history`               | 按结束或发现中断的 UTC 毫秒时间筛选，`from` 含起点、`to` 不含终点。支持 `sessionId` 精确查询、`problem`、`offset`，每页 50 场。`selected` 指定详情。过期场次仍可按编号查未过期关房操作。 |
| `POST close`                | 提交 `{sessionId, impact, operation, reason}`。同一操作返回已有状态，同场并发只执行一次。影响对象有变返回 409，需重新确认。                                                              |
| `GET operations/:operation` | 按操作编号核实关房结果，回执丢失时只读查询。`pending` 为待确认，`changed` 为未执行，`closed` 为已关闭，`unknown` 为重启后无法确认。                                                      |

`GET history` 详情默认从最近一页开始。`eventOffset` 和 `taskOffset` 分别跳过较新的事件和分享，均为非负安全整数。事件按写入序号、分享按开始时间与任务编号分页，每页最多 200 条事件和 50 笔分享，页内按先后顺序返回。`moreEvents` 和 `moreTasks` 标识还有更早的记录。`playback` 汇总全场选片、片源请求、在线加载与缓冲，选片顺序只列最近 10 次。`summaryOnly=1` 只取列表、选中场次摘要和操作，不取事件、任务与播放概况。

建房先创建场次，房主也要收到 `room_received` 才计入在线峰值。成员完成确认后记录 `joined` 或 `returned`。`online` 为已确认人数，`members` 包含暂时占座的人，`confirmed` 标记是否已确认。释放未确认席位只记录 `unconfirmed`。离场事件的 `departure` 区分主动退出、切换房间、超时、被替换、被移出和断线。

[管理数据类型](../packages/shared/src/admin.ts)中的 `roomLogRef`、`transferLogRef` 仅随授权的实时数据及历史详情返回，分别对应结构化日志的 `room`、`transfer`。两者均为 12 位随机十六进制字符串，旧数据为 null。观影 Socket 不包含这些引用。

### 管理页播放数据

- `GET live` 中 `playback` 只描述当前片。`source` 为 `file`、`bilibili` 或 `youtube`，`part` 只取数字序号，`position` 与 `duration` 单位为秒，`estimated` 标记平台时长，`rate` 为房主倍速。`identifyMs`、`resolveMs` 为当前片的识别与首次取址耗时。`attempt` 以 `source` 区分哔哩哔哩与 YouTube，独立描述最近 5 分钟的有效选片尝试，成功放入后清空。成员的 `ready` 对应当前版本已匹配且可播放。
- `platform` 只统计哔哩哔哩，聚合本分钟及前 9 个自然分钟的有效结果。`identify`、`resolve`、`refresh` 分别计次，失败场次在各阶段内去重。过期结果、输入拦截和复用地址不计。`affectedMembers` 按场次与代号去重，`recoveries` 和 `meanRecoveryMs` 按窗口内恢复首帧的次数与耗时计算。请求成功率只描述服务端请求。
- `GET history` 列表含选片次数、来源类别、片源请求失败次数、在线加载失败及恢复次数。详情事件按发生顺序返回，`media` 标识成功选片，`sourceOk` 和 `sourceFailed` 记录哔哩哔哩及 YouTube 有效请求的来源、阶段、结果与毫秒耗时。失败原因限超时、不支持、分 P 不存在或请求未成功。成员事件区分首次就绪、换址、等待重试、首帧恢复和恢复播放。旧事件缺失的字段保持未知。历史不含分 P、时长、进度和倍速。
