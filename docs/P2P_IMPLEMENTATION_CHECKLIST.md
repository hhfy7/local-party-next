# P2P 功能实施待办清单 (P2P_IMPLEMENTATION_CHECKLIST.md)

本文档用于追踪 P2P 视频分享功能的实施进度。AI 助手在执行任务时，应严格参考此清单，每完成一步后更新状态。

**核心原则**:

1.  **按序执行**: 禁止跳过阶段。
2.  **质量优先**: 每次修改后运行 `pnpm lint`。
3.  **内存优先**: 传输文件默认存入内存 (Blob) 直接播放，仅在用户请求时导出到硬盘。
4.  **架构限制**: 当前服务端限制房间最多 2 人，因此生产可用路径是 **一对一** 传输。前端已有顺序队列状态，但多人房间能力尚未由服务端放开。

---

## ✅ 第一阶段：后端信令系统 (The Switchboard) - 已完成

- [x] 1.1 扩展类型定义
- [x] 1.2 实现后端信令逻辑

## ✅ 第二阶段：前端 P2P 核心逻辑 (The Engine) - 已完成

- [x] 2.1 创建 Hook (`useP2PTransfer.ts`)
- [x] 2.2 核心传输逻辑验证 (React 闭包陷阱修复, 状态隔离, 流控优化)

---

## ✅ 第三阶段：UI 集成与内存播放 (The Experience) - 已完成

**目标**: 实现房主分享、成员接收、进度展示、以及“阅后即焚”的内存播放体验。

- [x] **3.1 后端系统消息 (`packages/server/src/socket/handlers/p2pHandler.ts`)**
  - [x] 在 `send_transfer_offer` 事件中，向房间广播 `type: 'system'` 的聊天消息 ("房主 xxx 发起了视频分享")
  - [x] **检查**: 运行 lint / unit test 验证无报错

- [x] **3.2 创建 UI 组件**
  - [x] 创建 `TransferConfirmModal.tsx`: 成员接收邀请弹窗 (显示文件名、大小)
  - [x] 创建 `TransferProgress.tsx`: 悬浮/嵌入式进度条 (支持取消操作)
  - [x] 创建 `TransferStatusPanel.tsx`: 桌面侧栏内嵌传输状态

- [x] **3.3 更新聊天面板 (`ChatPanel.tsx`)**
  - [x] 添加 "分享视频" 按钮 (仅房主 && 已选文件时可见)
  - [x] 绑定点击事件到 `useP2PManager.actions.openShareDialog`
  - [x] **检查**: 视觉效果符合 "右侧聊天框" 设计

- [x] **3.4 传输状态展示**
  - [x] 桌面端通过 `TransferStatusPanel` 展示当前传输状态
  - [x] 移动端通过 `MobileTransferProgress` 展示步骤和进度
  - [ ] 用户列表逐人传输状态尚未作为稳定功能发布

- [x] **3.5 集成 RoomPage (`RoomPage.tsx`)**
  - [x] **状态管理**: 使用 `useP2PManager` 统一管理 UI 状态和传输动作
  - [x] **挂载组件**: 引入 `P2POverlay` 统一挂载 Modal 和 Progress 组件
  - [x] **中断逻辑**:
    - 房主取消: 调用 `cancelTransfer` -> 触发 Socket 事件 -> 成员端关闭弹窗/进度条并提示错误
    - 成员拒绝/取消: 调用 `rejectTransfer` -> 触发 Socket 事件 -> 房主端收到拒绝提示
  - [x] **内存播放逻辑**:
    - 传输完成后，使用 `URL.createObjectURL` 生成链接并传给播放器
    - **不自动弹出保存框**，而是显示 "导出文件" 按钮
  - [x] **检查**: 已有 P2P E2E 测试覆盖主要流程

- [x] **3.6 第三阶段验收测试**
  - [x] 房主点击分享 -> 聊天框显示系统提示
  - [x] 成员收到弹窗 -> 点击接受 -> 显示进度
  - [x] 传输过程中点击取消 -> 双方正确复位
  - [x] 传输完成 -> 成员自动开始播放视频 (无需保存到硬盘)
  - [x] 成员点击 "导出" -> 弹出系统保存框

---

## ⏳ 第四阶段：高级优化 (Optional)

- [ ] 大文件内存警告 (>500MB 提示建议立即保存)
- [ ] 传输断点续传 (Resumable)
- [ ] 1对多并发传输支持 (Future)

---

_Last Updated: 2026-06-09_
