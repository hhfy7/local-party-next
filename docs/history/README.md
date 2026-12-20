# 讨论与故障调查

记录中的状态对应当时的版本与环境。查今天的行为见[任务索引](../README.md)，查仍影响设计的取舍见[项目决定](../decisions/README.md)，查待办见[需求看板](../proposals/README.md)。

## 讨论历史

| 主题 | 当时讨论的问题 | 专项材料 |
| --- | --- | --- |
| [文件直传与设备存储](transfer.md) | 分享卡、站点配额、原通道恢复、刷新后续传、迟到的候选地址和跨网失败 | [手机接收与文件校验调查](2026-12-11-room-transfer.md) · [断点续传](../testing/transfer.md#断点续传) · [受控对照](../testing/transfer.md#受控对照记录) |
| [观影与手机体验](playback.md) | 双人观影、临时暂停、竖屏全屏、后台返回与成员提示 | [产品讨论](../research/reviews/2026-12-12-project-review/02-product.md) · [观影原型](../proposals/0006-watching-together.md#先看界面) |
| [在线片源、推荐和待播](sources.md) | 统一选片、BV 号、封面、YouTube 超时、换址、选集与去重 | [两版选片原型与最终决定](2026-12-12-video-sources.md) · [平台实测](../research/README.md#多视频源同屏) |
| [管理与场次记录](admin.md) | 管理登录、播放诊断、关房和故障补写 | [昵称与双端诊断](../proposals/0007-admin-diagnostics.md) · [后台首版评审](../proposals/0001-local-admin-and-sqlite.md) · [放映片段](../proposals/0002-admin-playback.md) |
| [工程、验证和发布](engineering.md) | 依赖调整、单容器、代理、页面更新、测试分片和发布条件 | [五阶段升级](quality-upgrade.md) · [工程验收](../research/reviews/2026-12-12-project-review/03-acceptance.md) |
