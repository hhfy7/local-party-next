# Local Party Next 数据生命周期与内存管理报告

本文档详细说明了应用中的数据流向、存储机制及内存回收策略，以确保系统长期运行的稳定性。

## 1. 服务端数据架构 (Server-Side)

本应用采用 **无数据库 (Database-less)** 架构，所有运行时数据均存储在 **服务器主内存 (RAM)** 中。

### 1.1 存储结构

```typescript
const roomStore = new Map<string, RoomState>()
// Key: RoomID (例如 "PFB1X")
// Value: RoomState 对象
```

### 1.2 房间生命周期 (Room Lifecycle)

- **创建 (Birth)**: 第一个用户发起 `create_room` 时，房间对象在内存中生成。
- **存活 (Life)**: 只要 `room.users.length > 0`，房间就一直存在。
- **空置缓刑 (Grace Period)**:
  - **触发条件**: Socket 收到 `disconnect` 事件。
  - **判定**: 移除用户后，检查 `room.users.length === 0`。
  - **执行**: `roomStore.scheduleCleanup(roomId)`。
  - **结果**: 房间保留 5 分钟，期间有人重新加入会调用 `roomStore.cancelCleanup(roomId)` 恢复房间。
- **销毁 (Death)**:
  - **触发条件**: 空置缓刑期结束后仍无人加入。
  - **执行**: 从 `rooms` Map 中删除该房间。
  - **结果**: 内存释放。之后再加入该 ID，会收到“房间不存在”错误。

### 1.3 房主断线保护

- 房主断开后不会立刻移交权限。
- Server 会启动 5 秒保护倒计时，优先允许同一个 `clientId` 的房主重连并恢复 `hostId`。
- 5 秒后若房主未恢复且房间还有成员，才把房主移交给当前用户列表中的第一位成员。

> **注意**: 如果服务器进程重启（如部署更新或 Crash），所有房间数据瞬间丢失。

---

## 2. 客户端持久化架构 (Client-Side Persistence)

为了提升用户体验（如自动登录、视频恢复），我们在浏览器端存储了少量元数据。

### 2.1 存储技术选型

- **LocalStorage**: 存储简单的文本数据（昵称、导航状态）。
- **IndexedDB (via idb-keyval)**: 存储复杂的对象数据（文件句柄 `FileSystemFileHandle`）。

### 2.2 数据项与过期策略 (TTL)

| 数据类型     | 存储位置     | Key 格式             | 有效期 (TTL) | 清理时机           | 占用空间 |
| :----------- | :----------- | :------------------- | :----------- | :----------------- | :------- |
| **用户昵称** | LocalStorage | `lp_username`        | 7 天         | 每次读取时检查     | < 1 KB   |
| **上次房间** | LocalStorage | `last_visited_room`  | **永久**     | 用户手动清除/覆盖  | < 100 B  |
| **浏览器ID** | LocalStorage | `lp_client_id`       | **永久**     | 用户清站点数据时清除 | < 100 B |
| **视频句柄** | IndexedDB    | `lp_video_${roomId}` | 24 小时      | 每次进入房间时检查 | ~ 1 KB   |

### 2.3 垃圾回收机制 (Client GC)

我们采用了 **惰性删除 (Lazy Expiration)** 策略：

1.  **写入时**: 附带 `expiresAt` 时间戳。
2.  **读取时**: `getVideoHandle(roomId)` 会检查当前时间是否超过 `expiresAt`。
    - 若过期 -> **立即删除**该条记录，并返回 null。
    - 若未过期 -> 返回数据。
3.  **长期堆积问题**:
    - 如果用户创建了 100 个房间且**再也不访问**，这 100 条记录会残留在 IndexedDB 中。
    - **影响评估**: 由于我们只存储“文件句柄”（引用）而非文件本身，每条记录极小（KB级）。即使残留 1万条，总大小也不过 10MB 左右，对现代浏览器几乎无影响，因此暂未引入后台自动清理任务。

---

## 3. 导航状态 (Navigation State)

为了提供类 App 的“无缝回归”体验，我们引入了“最近访问房间”机制。

### 3.1 逻辑流程

1.  **记录 (Record)**: 当用户成功 **创建** 或 **加入** 房间时，`roomId` 会被写入 `localStorage.last_visited_room`。
2.  **引导 (Rejoin)**: 用户下次访问首页 (`/`) 时，系统检测到该记录，会在 UI 显眼位置渲染 **"回到房间 XXX"** 按钮。
3.  **覆盖 (Override)**: 若用户选择创建/加入新房间，记录会被新 ID 覆盖（只保留最后一次）。
4.  **忘记 (Forget)**: 用户点击 UI 上的“关闭/忘记”按钮，或显式“退出房间”时，该记录被立即删除。

这既解决了“孤儿房间”难以找回的问题，又通过显式的“忘记”操作保护了用户隐私。

---

## 4. 前端大文件内存保护 (Runtime Memory)

### 4.1 Blob URL 机制

前端播放本地视频使用了 `URL.createObjectURL(file)`。这个 API 会在浏览器内存中创建一个指向文件的引用。如果不释放，即使页面跳转，这块内存（可能高达数 GB）也可能不被回收。

### 4.2 当前释放策略

在 `useFileHandler.ts` 中，当前会在切换视频源时释放旧的 Blob URL：

```typescript
const loadVideo = (file: File) => {
  // 1. 检查旧引用，如果有，必须释放！
  if (videoUrl) URL.revokeObjectURL(videoUrl)
  // 2. 创建新引用
  setVideoUrl(URL.createObjectURL(file))
}
```

这确保了连续切换视频时不会持续累积旧引用。当前代码还没有在 `useFileHandler` 卸载时主动释放最后一个 `videoUrl`，如果后续改动涉及路由卸载或多播放器实例，应补上对应 cleanup。

---

## 5. 总结

- **隐私性**: 视频文件**物理隔离**，仅在用户本地磁盘和浏览器内存中流转，绝不上传服务器。
- **服务器**: 零持久化，房间空置 5 分钟后自动 GC。
- **客户端**: 惰性缓存清理，兼顾体验与存储空间。
