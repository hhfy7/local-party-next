# Local Party Next 单元测试完善指南

## 快速使用

从以下 3 个 Prompt 中选择你需要的功能，直接复制到 AI 对话框执行。

---

## Prompt 1：P2P 传输模块（最高优先级）

```markdown
/ralph-loop "
为 packages/client/src/hooks/p2p/ 和 packages/client/src/utils/p2p/ 补充 P2P 传输测试。

【目标模块】

- useP2PSender.ts、useP2PReceiver.ts、useP2PSignaling.ts
- FileSender.ts、FileReceiver.ts

【必须测试的场景】

1. WebRTC 连接建立（offer/answer/ice-candidate）
2. 文件分块传输（128KB 分块、顺序保证）
3. 背压控制（512KB 缓冲区阈值）
4. 传输进度计算
5. 错误处理（连接失败、传输中断）
6. 状态机转换（pending → connected → transferring → completed）

【验证流程（每轮执行）】

1. pnpm lint
2. pnpm tsc --noEmit
3. pnpm test:unit
4. lsp_diagnostics(新增测试文件)

【完成标准】

- P2P 模块行覆盖率 ≥ 95%
- 所有测试通过
- 无 lint/类型错误
  " --max-iterations=40
```

---

## Prompt 2：时间同步模块

```markdown
/ralph-loop "
为 packages/client/src/hooks/useVideoSync.ts 补充时间同步测试。

【必须测试的场景】

1. 房主心跳发送（暂停时不发送、5秒间隔）
2. 访客心跳接收（误差 > 2秒自动同步）
3. 初始同步时间补偿
4. 防抖逻辑（pause 150ms、seek 300ms）
5. 交互锁（远程操作时阻止本地发送）
6. 主动掉队检测（isManualPaused 状态）
7. triggerResync 手动追赶

【验证流程（每轮执行）】

1. pnpm lint
2. pnpm tsc --noEmit
3. pnpm test:unit
4. lsp_diagnostics

【完成标准】

- useVideoSync 行覆盖率 ≥ 95%
- 所有测试通过
- 无 lint/类型错误
- 有存在的测试不用写 测试不能重复 可以改进原来的测试
  " --max-iterations=25
```

---

## Prompt 3：房间认证模块

```markdown
/ralph-loop "
为 packages/server/src/socket/handlers/authHandler.ts 补充认证测试。

【必须测试的场景】

1. 房间创建（密码验证、房间ID生成）
2. 用户加入（密码校验、白名单、Token验证）
3. 顶号逻辑（多标签页处理）
4. 踢人和封禁（socket.disconnect、黑名单）
5. 房主掉线保护（5秒保护期）
6. 房主自动转移
7. 错误处理（房间不存在、密码错误）

【验证流程（每轮执行）】

1. pnpm lint
2. pnpm tsc --noEmit
3. pnpm test:unit
4. lsp_diagnostics

【完成标准】
- - 有存在的测试不用写 测试不能重复 可以改进原来的测试
- authHandler 行覆盖率 ≥ 90%
- 所有测试通过
- 无 lint/类型错误
  " --max-iterations=25
```

---

## Prompt 4：补充测试（可选）

```markdown
/ralph-loop "
补充以下模块的测试：

- useRoomLogic.ts（房间管理）
- useFileHandler.ts（文件处理）
- useSubtitle.ts（字幕同步）
- roomStore.ts（后端状态）

【必须测试】

- 核心业务逻辑
- 边界情况和异常处理
- 状态转换

【验证流程】

1. pnpm lint
2. pnpm tsc --noEmit
3. pnpm test:unit
4. lsp_diagnostics

【完成标准】

- 新增测试文件 ≥ 4 个
- 目标模块覆盖率 ≥ 85%
  " --max-iterations=20
```

---

## 验证命令速查

```bash
# 每轮必须执行的验证
pnpm lint                    # 检查代码风格
pnpm tsc --noEmit           # 检查类型
pnpm test:unit              # 运行单元测试

# 针对测试文件的 LSP 检查
# 在 AI 中使用 lsp_diagnostics 工具检查新增文件
```

---

## 执行顺序建议

| 顺序 | 模块     | 原因               | 预计时长 |
| ---- | -------- | ------------------ | -------- |
| 1    | P2P 传输 | 核心功能，缺口最大 | 4-6 小时 |
| 2    | 时间同步 | 核心功能，边界多   | 2-3 小时 |
| 3    | 房间认证 | 后端逻辑，完全未测 | 3-4 小时 |
| 4    | 补充测试 | 查漏补缺           | 2-3 小时 |

---

## 完成标准

当 AI 输出 `<promise>DONE</promise>` 时，表示满足：

- ✅ pnpm lint 通过
- ✅ pnpm tsc --noEmit 通过
- ✅ pnpm test:unit 全部通过
- ✅ lsp_diagnostics 无 error
- ✅ 覆盖率达标
