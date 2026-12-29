# Local Party Next 项目指南

只维护当前版本。除非明确要求兼容，修改接口时同步更新所有调用方和测试，清理旧实现及无用依赖。以长期维护成本和验证结果判断是否重构。新增抽象、重试或降级时，说明它解决的具体问题。

- 改动可能导致已保存的数据丢失时，先说明影响并取得确认。
- 视频内容不得经过业务服务器。本地文件由浏览器点对点直传。
- 业务诊断默认不脱敏。日志、管理后台、查询和内部留档统一遵循[诊断信息与编号](docs/decisions/README.md#诊断信息与编号)。

## 搜索代码

追踪 TypeScript 符号或评估改动影响时，优先考虑项目的 LSP 脚本。`def` 从使用处定位定义，`refs` 跨包查引用并区分同名字段，`callers` 按调用方列出调用行。更多用法见 `node scripts/lsp.mjs --help`。

```sh
node scripts/lsp.mjs refs packages/shared/src/types.ts User.id --limit 5
node scripts/lsp.mjs callers packages/shared/src/types.ts canTransferHostTo
```

查文本、配置或 `transfer_host` 这类 Socket 事件名用 `rg`。已知位置可直接读源码，遇到回调或 store 转发时可沿注册和赋值处继续追踪。

根据已有查询结果缩小阅读范围，优先核对仍可能改变结论的疑点。证据充分后，避免重复搜索和无关阅读。

## 项目资料

按需从[任务索引](docs/README.md)查相关规则、决定和证据，结合实现、调用方与测试判断。接续需求时对照[看板](docs/proposals/README.md)和当前分支。

按[留档规则](docs/AGENTS.md)随任务更新受影响的资料，保留可复用的调研和已确认的取舍。交付时说明更新位置和待验项。用户指定只讨论时，结论留在对话中。

## 验证改动

- 交付前通过 `pnpm lint`，并按风险选择[回归测试](docs/TESTING.md)。仅在跨模块高风险改动、完整验收或用户明确要求时执行 `pnpm verify`。
- 修改时间同步、P2P 状态机、权限或复杂状态逻辑时补单测。修复边界问题时先用回归测试复现。
