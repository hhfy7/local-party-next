# 需求看板

[项目决定](../decisions/README.md) · [已交付行为](../README.md) · [调研和原型](../research/README.md) · [V1–V3 界面前后对照](../assets/versions/index.html)

## 版本安排

2026-12-19 确认。提案号沿用建档顺序，下面按交付顺序排列。前三版可独立验收。2026-12-20 调整 V4 顺序，先支持短时中断。[设计原则](../DESIGN.md#产品设计原则) · [九个场景及早期原稿](../assets/party-roadmap.html)

- **V1 · [回房与房主权限](0009-room-recovery.md)**　保留 60 秒房主身份，支持在成员行确认移交和归还。能打开原件就从房间进度继续。
- **V2 · [快速开播](0010-quick-start.md)**　首页粘贴链接预览封面或拖入选片，确认建房后加载并停在开头。双人房一键邀请对方接收。
- **V3 · [直传稳定性](0008-transfer-quality.md)**　自动申请常亮，诊断低速，恢复仍可用的原任务。自适应窗口只做实验。
- **V4 · [本机复用和续传](0005-transfer-resume.md)**　已支持未完成大文件的 30 分钟断点续传，已接收整片的刷新复用独立评估。默认自动清理，在已有说明里折叠显示[本机临时存储](0005-transfer-resume.md#本机临时存储)。

**V4.2 的边界**　普通接收大文件时刷新，须在有效期内重新邀请并校验暂存。传完但没有另存仍无法自动找回。已保存到设备的文件仍可重新打开。房主身份保护不能延长文件通道寿命。[刷新实测](../research/reviews/2026-12-19-p2p-playback.md#接收完成后刷新)

## 全部提案

| 编号 | 提案 | 开发进度 | 验收与待办 |
| --- | --- | --- | --- |
| 0018 | [用邀请链接查房间](0018-admin-invite-search.md) | 已实施 | [验收场景](0018-admin-invite-search.md#验收场景) |
| 0017 | [弱网下的连续观看与同步](0017-playback-continuity.md) | 连续观看与成员状态已实施，主动等人和低码率未完成 | [未完成事项](0017-playback-continuity.md#未完成事项) · [验收矩阵](0017-playback-continuity.md#验收矩阵) · [复测](../research/playback/2026-12-31-bilibili/implementation.md) |
| 0016 | [夜景视觉优化](0016-night-scene.md) | 晴海入夜已实施 | [设计原则](0016-night-scene.md#设计原则) · [候选比较](0016-night-scene.md#如何比较) · [白鸥飞远](0016-night-scene.md#正式客户端) |
| 0015 | [限时等待与更新提醒](0015-scheduled-deploy.md) | 已上线，房间回归通过 | [计划发布记录](0015-scheduled-deploy.md#进度) · [验收场景](0015-scheduled-deploy.md#验收场景) |
| 0014 | [扩展可同步播放的视频链接](0014-video-sources.md) | 需求已确认，未实施 | [提示语](0014-video-sources.md#提示语) · [支持边界](0014-video-sources.md#支持边界) · [测试链接](0014-video-sources.md#测试链接) · [验收场景](0014-video-sources.md#验收场景) |
| 0013 | [单机发布与回房续看](0013-deploy-recovery.md) | 已合入，双端重启复测通过，生产强制更新待验 | [双端重启实验](../research/reviews/2026-12-20-deploy/README.md) · [实施与待验](0013-deploy-recovery.md#实施与待验) · [验收场景](0013-deploy-recovery.md#验收场景) |
| 0012 | [房间状态一致性与中断恢复](0012-room-consistency.md) | 已合入，单测与浏览器专项通过 | [交付记录](0012-room-consistency.md#交付记录) |
| 0011 | [建房到开播的交互与样式重设计](0011-screening-interaction.md) | [日夜两景](0011-screening-interaction.md#日夜两景)已实现 | [统一研究](../research/reviews/2026-12-19-screening/README.md) · [动效复测](0011-screening-interaction.md#连播与多人互动复测) |
| 0010 | [首页选片与双人快捷分享](0010-quick-start.md) | V2，已合入 | [桌面和手机验收](0010-quick-start.md#验收) |
| 0009 | [回房、房主移交与原片恢复](0009-room-recovery.md) | V1，已合入 | [身份、权限与恢复验收](0009-room-recovery.md#验收) |
| 0008 | [本地视频直传诊断、屏幕常亮与原通道恢复](0008-transfer-quality.md) | V3，已合入，保留 4 MiB | [双端实验](../research/reviews/2026-12-19-transfer-bench.md) |
| 0007 | [房间管理、成员进度与 P2P 故障排查](0007-admin-diagnostics.md) | 已合入 | [管理与日志回归](../TESTING.md#管理与存储回归)，原网络的后台诊断待核对 |
| 0006 | [一起看的观影体验](0006-watching-together.md) | 分批合入 | [任务进展](0006-watching-together.md#领任务) · 电脑到手机小视频已通过 |
| 0005 | [完整影片刷新复用与大文件断点续传](0005-transfer-resume.md) | V4.2 和[手动清理](0005-transfer-resume.md#本机临时存储)已合入，V4.1 暂缓 | [整片复用](0005-transfer-resume.md#v41完整影片刷新复用)与[残片续传](0005-transfer-resume.md#v42未完成文件断点续传)分开验收 |
| 0004 | [哔哩哔哩与 YouTube 短链、聊天推荐和房主私下选片](0004-video-sharing.md) | 已实现 | [双端与尺寸回归](0004-video-sharing.md#验收与留档) |
| 0003 | [YouTube 同屏点播与可选密钥](0003-youtube-sync.md) | 已合入 | [目标环境真实平台双端待验](0003-youtube-sync.md#验收与未决事项) |
| 0002 | [管理页的片源与播放诊断](0002-admin-playback.md) | 已实现 | [片源请求、单端恢复和历史回归](0002-admin-playback.md#回归验证) |
| 0001 | [本地管理后台与 SQLite 房间记录](0001-local-admin-and-sqlite.md) | 已实现 | [登录、强制关房、备份与恢复](../TESTING.md#管理与存储回归) |

新增提案时核对并行分支已经使用的编号，顺序递增。编号随提案保留。看板概括进度，子任务、依赖和验收证据留在提案内。首版范围反映当时的约定，后续调整见相应领域的现行文档。
