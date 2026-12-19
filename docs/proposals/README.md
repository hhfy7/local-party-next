# 需求看板

[项目决定](../decisions/README.md) · [已交付行为](../README.md) · [调研和原型](../research/README.md)

| 编号 | 提案 | 开发进度 | 验收与待办 |
| --- | --- | --- | --- |
| 0007 | [房间管理、成员进度与 P2P 故障排查](0007-admin-diagnostics.md) | 已合入 | [管理与日志回归](../TESTING.md#管理与存储回归)，原网络的后台诊断待核对 |
| 0006 | [一起看的观影体验](0006-watching-together.md) | 分批合入 | [任务进展](0006-watching-together.md#领任务) · 电脑到手机小视频已通过，反向传输、手机后台返回和分项体验待测 |
| 0005 | [大文件断点续传](0005-transfer-resume.md) | 未开发 | [暂存与恢复范围待决定](0005-transfer-resume.md#待决定) |
| 0004 | [哔哩哔哩与 YouTube 短链、聊天推荐和房主私下选片](0004-video-sharing.md) | 已实现 | [双端与尺寸回归](0004-video-sharing.md#验收与留档)，真机和真实 YouTube 播放待验 |
| 0003 | [YouTube 同屏点播与可选密钥](0003-youtube-sync.md) | 已合入 | [目标环境真实平台双端待验](0003-youtube-sync.md#验收与未决事项) |
| 0002 | [管理页的片源与播放诊断](0002-admin-playback.md) | 已实现 | [片源请求、单端恢复和历史回归](0002-admin-playback.md#回归验证) |
| 0001 | [本地管理后台与 SQLite 房间记录](0001-local-admin-and-sqlite.md) | 已实现 | [登录、强制关房、备份与恢复](../TESTING.md#管理与存储回归) |

新增提案时核对并行分支已经使用的编号，顺序递增。编号随提案保留。看板概括进度，子任务、依赖和验收证据留在提案内。首版范围反映当时的约定，后续调整见相应领域的现行文档。
