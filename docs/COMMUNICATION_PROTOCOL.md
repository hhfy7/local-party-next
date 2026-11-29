# 房间与文件传输协议

Socket.IO 承载房间事件、播放状态和信令。开发与部署均向网页所在源的 `/socket.io/` 建立连接。服务端支持 HTTP 长轮询和 WebSocket 升级。事件名称与参数以[共享类型](../packages/shared/src/types.ts)为准。

## 加入与播放

- 房间号由 5 位大写字母或数字组成，加入时不区分大小写。服务端用同一个大写房间号查找房间、签发邀请和通知成员。
- 房内成员可以复制邀请链接。无密码房返回普通房间地址，房间关闭前有效。密码房签发自生成起 3 分钟有效的免密凭据。凭据失效时，`join_room` 返回错误码 `invalid_invite`，访客可在原页面输入 4 位房间密码。已加入的成员使用自己的重连凭据恢复身份。
- 房主移除成员后，该客户端标识在房间关闭前都不能重新加入。服务端还会在 5 分钟内限制来自同一 IP 地址或使用同一昵称的新成员。
- 创建或加入房间成功后，服务端发送 `room_joined`，返回房间名称、成员列表、房主、聊天历史和该成员的重连凭据。如果房主已选片，一并返回文件信息和当前播放进度。断线重连后，客户端重新加入房间。
- 成员通过 `update_nickname` 修改自己的昵称。服务端校验昵称、向房间发送 `user_updated`，然后确认修改。客户端收到自己的新昵称后更新浏览器缓存。历史消息保留发送时的昵称。
- 选片或接收视频后，客户端通过 `update_status` 上报文件名、大小、SHA-256 和时长。服务端通过 `user_updated` 更新成员信息。房主上报不同的视频时，服务端先将房间进度设为零秒暂停，再发送 `host_video_changed`。房主移交时清除原房主的文件和进度，新房主随后上报自己的文件和进度。
- 房主通过 `send_sync` 提交播放、暂停或跳转，通过 `send_heartbeat` 更新进度。服务端检查房主身份后转发 `receive_sync` 或 `receive_heartbeat`。成员根据 SHA-256 匹配本地文件。播放指令和心跳仅作用于匹配的视频。成员可以在本机暂停和恢复同步。
- 房主通过 `sync_subtitle` 提交字幕。服务端向房间发送 `subtitle_synced`。新加入的成员也能取得房间已有的字幕。

## 传文件

每次传输都使用独立的传输 ID。房间同一时间只处理一次传输。

1. 房主发送 `send_transfer_offer`，包含传输 ID 和文件名、大小、类型。服务端把 `receive_transfer_offer` 发给当前成员。
2. 成员发送 `accept_transfer`。服务端通知房主 `transfer_accepted`。
3. 双方通过 `send_transfer_description` / `transfer_description` 交换 SDP，通过 `send_ice_candidate` / `ice_candidate` 交换 ICE 候选。WebRTC DataChannel 建立后，房主开始发送文件。两端根据本地已传输的字节数更新进度。
4. 成员收齐文件后发送 `end_transfer`，结果为 `completed`。服务端结束本次传输并通过 `transfer_ended` 通知双方。成员可以在房间中播放收到的文件。
5. 拒绝、取消或失败也使用 `end_transfer`，并携带对应结果。双方释放该传输的资源后才能重新开始。
