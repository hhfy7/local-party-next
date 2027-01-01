# 管理与场次记录讨论记录

[历史目录](README.md) · [现行资料](../README.md) · [项目决定](../decisions/README.md)

| 日期 | 当时状态 | 经过与证据 |
| --- | --- | --- |
| 2026-12-29 | 当前分支 | 用临时 SQLite 模拟分享超时，确认旧版按昵称可查，粘贴分享日志编号却找不到场次，传输结束后后台只剩计数。项目所有者确认[诊断信息与编号](../decisions/README.md#诊断信息与编号)。统一场次和任务编号，保留旧编号查找，后台和日志保留双端诊断。[检索方法](../USAGE.md#按编号查询分享) |
| 2026-12-19 | 已实施，原网络待复测 | [提案 0007](../proposals/0007-admin-diagnostics.md) 取代此前后台匿名历史与日志的决定。项目所有者确认实时、历史、应用日志均显示昵称、房间名及房号。内部编号继续区分重名和复用房号。仅实时管理可看跟随采样，历史保留分享终态摘要。[存储与日志](../DEPLOYMENT_GUIDE.md#服务端日志) · [管理回归](../TESTING.md#管理与存储回归) |
| 2026-12-12 | 已实施 | 历史按场次、事件与分享分别分页，保留全场播放统计，已确认详情免于重复读取。[接口](../COMMUNICATION_PROTOCOL.md#管理-http) · [跨页回归](../../packages/server/src/__tests__/unit/history.test.ts) · [页面刷新](../../packages/client/src/features/admin/__tests__/useAdminSnapshot.test.ts) |
| 2026-12-12 | 已实施 | 同一业务动作只确认一次结果。入房确认、播放反馈有效期、片源请求、分享终态与关房共用业务事实。当时日志编号独立于邀请和任务原始标识，授权管理员可跨查。此编号规则已由[统一编号决定](../decisions/README.md#诊断信息与编号)取代。[协议](../COMMUNICATION_PROTOCOL.md#管理-http) · [跨层验证](../../e2e/smoke/session-records.mts) |
| 2026-12-12 | 已实施 | 停服等待在途提交与补写，按业务提交顺序恢复，优先保留场次和分享终态。存活、建房和写入状态分开报告。[架构](../architecture/admin.md) · [队列回归](../../packages/server/src/__tests__/unit/journal.test.ts) · [排查](../DEPLOYMENT_GUIDE.md#判断场次存储是否可用) |
| 2026-12-12 | 已实施 | 应项目所有者要求整合管理分支与单容器部署。合并 [0001](../proposals/0001-local-admin-and-sqlite.md) 和 [0002](../proposals/0002-admin-playback.md)，保留主分支入房确认、片源与分享流程。服务端离线生成口令，只注入哈希，登录失败按 IP 暂封。SQLite 使用 Node 内置模块并挂载整个数据目录。[浏览器验收](../../e2e/specs/admin.spec.ts) · [数据库恢复](../../e2e/smoke/database.mts) |
