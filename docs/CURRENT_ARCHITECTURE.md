# Local Party Next 当前架构说明

> 本文以当前代码为准。AI 维护项目时，应先读本文，再读更细的协议、P2P 和测试文档。

## 1. 项目定位

Local Party Next 是一个 1v1 本地视频同屏观看工具。视频文件不上传到业务服务器；用户选择本地文件后，浏览器本地播放，必要时通过 WebRTC DataChannel 点对点传给房间内另一位成员。

当前房间上限由服务端硬编码为 2 人。前端存在顺序传输队列状态，但多人房间不是当前稳定能力。

## 2. 包结构

```text
packages/client   React 19 + Vite + Tailwind + Zustand
packages/server   Express + Socket.io，运行时状态保存在内存
packages/shared   前后端共享 TypeScript 事件和数据类型
```

共享 Socket 类型定义在 `packages/shared/src/types.ts`。修改 Socket 事件时，必须同步检查 client、server 和测试。

## 3. 核心数据流

### 房间

1. 用户在首页创建或加入房间。
2. Server 在内存 `roomStore` 中创建或查找房间。
3. Server 通过 `room_joined` 返回 `roomId`、`hostId`、用户列表、聊天历史和最后播放状态。
4. 房间空置后保留 5 分钟，期间重新加入会恢复；5 分钟后删除。

### 房主权威同步

- 只有房主发送 `send_sync` 和 `send_heartbeat`。
- 成员本地暂停或拖动进度不会发同步指令，不影响其他人。
- 房主播放时每 5 秒发送心跳。
- 成员播放中如果和房主误差超过 2 秒，会自动跳转到房主进度；成员主动暂停时忽略心跳并显示追赶入口。

### 房主断线

- 房主断线后有 5 秒保护期。
- 同一 `clientId` 的房主在保护期内重连，会恢复房主身份。
- 保护期结束后仍未恢复，且房间里还有其他成员，才移交房主。

## 4. 文件与 P2P

- 本地视频通过 `URL.createObjectURL(file)` 播放。
- 文件句柄用 IndexedDB 缓存 24 小时，只保存句柄引用，不保存视频内容。
- P2P 文件传输使用 WebRTC DataChannel。
- Socket.io 只负责转发 offer、answer、ICE candidate、接受/拒绝/取消/完成/失败等事件。
- 当前 ICE 配置使用公共 STUN 服务器辅助打洞；视频内容不会经过 STUN 或业务服务器。
- 接收完成后默认内存播放；用户点击保存/导出时才调用 `showSaveFilePicker()`。

## 5. 当前需要特别小心的边界

- `useP2PManager` 负责 P2P UI 状态和用户动作，`useP2PTransfer` 负责底层 sender/receiver 协调。
- Socket 事件不要在多个层级重复注册，避免同一 answer、ICE 或取消事件被处理两次。
- 服务端房间和聊天记录都只在内存中，部署或进程重启会丢失。
- Docker 前端容器只托管静态文件；生产 Socket 反代依赖宿主机 Nginx 的 `/socket.io/` 配置。

## 6. 推荐验证

```bash
pnpm lint
pnpm test:unit
pnpm build
pnpm test:no-p2p
```

P2P E2E 对网络环境敏感；VPN、复杂 NAT 或浏览器权限差异都可能导致连接失败。
