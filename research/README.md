# 调研目录

从问题查原始证据和决定过程。当前实现见[架构](../docs/CURRENT_ARCHITECTURE.md)，已确认的取舍和待验证问题见[讨论历史](../docs/history/README.md)，需求范围和验收条件见[提案目录](../docs/proposals/README.md)。

## 2026-12-12 · 项目深度调研

[优先问题与待补回归](2026-12-12-project-review/README.md) · [完整报告](2026-12-12-project-review/Local-Party-Next-Review.md) · [图文 PDF](2026-12-12-project-review/Local-Party-Next-Review.pdf) · [逐项测试](2026-12-12-project-review/tests.md) · [实测数据](2026-12-12-project-review/Local-Party-Next-Evidence.json)

基于 `master@88cf395`，从误选文件、进出房、邀请、换片和同步偏差追到对应测试，另附依赖审计、八个竞品、管理分支和工程改进建议。报告记录调研时的状态，优先问题待修复。

## 多视频源同屏

2026-12-12 的[讨论回顾](../docs/history/2026-12-12-video-sources.md)说明哪些设想被采用、哪些已被取代，以及合并 YouTube 后原有用户能看到什么变化。[分项调研](multi-video-sources/README.md)保留接入前的证据。

| 研究问题                                | 原始材料                                                                                                                                                             | 后续决定与状态                                                                                                              |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 一个入口怎样选片、换片？                | [初稿](frontend.md) · [第一版原型](source-picker.html) · [第二版选片稿](multi-video-sources/source-picker.md) · [第二版原型](multi-video-sources/source-picker.html) | 已采用统一入口。裸 BV 号和手动识别属于早期方案。现行操作是粘贴完整链接、自动识别、房主确认。[交互规则](../DESIGN.md)        |
| 哔哩哔哩能否直接播放，遇到 403 怎么办？ | [星靛同屏对照、音视频与跳转复测](multi-video-sources/bilibili/README.md) · [双端原始记录](multi-video-sources/bilibili/logs/)                                        | 已接入符合条件的单段 MP4。健康端保留当前地址，故障端尝试换址。[真实房间验收](../docs/TESTING.md#哔哩哔哩点播)               |
| YouTube 能否跟随房主前后跳转？          | [官方能力与 GitHub 实现对照](multi-video-sources/youtube-douyin/README.md) · [复测脚本](multi-video-sources/youtube-douyin/probe.mjs)                                | [提案 0003](../docs/proposals/0003-youtube-sync.md)已合并。密钥可选，真实平台双端验收待完成。                               |
| 抖音能嵌入，能否由房间控制？            | [开放平台接口与双端实验](multi-video-sources/youtube-douyin/README.md) · [浏览器记录](multi-video-sources/youtube-douyin/logs/2026-12-12.jsonl)                      | 暂缓接入。现有证据不足以让外层页面读取进度并同步跳转。[重新评估条件](../docs/proposals/0003-youtube-sync.md#验收与未决事项) |

[哔哩哔哩早期目录](bilibili/README.md)保留原始归档。其复测脚本和日志与主题目录下的对应副本相同，统计研究时只算一项。

## 其他专题的记录位置

| 专题                               | 决定与证据                                                                                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 手机控房、本地文件匹配、跨设备传片 | [2026-12-11 讨论与调查](../docs/history/2026-12-11-room-transfer.md)记录分享卡、站点配额、完整哈希和直接写入文件的取舍。早期手机布局已由[现行设计](../DESIGN.md)更新。                           |
| 房间交互、深浅主题与性能           | [品质升级计划](../docs/QUALITY_UPGRADE_PLAN.md)和[设计原型](../docs/assets/product-design/)保留目标。[性能实测](../docs/PERFORMANCE.md)记录首帧、组合负载和多 GiB 接收，测试条件与结果一并保留。 |
| 本地管理后台、SQLite 和播放诊断    | [提案目录](../docs/proposals/README.md)列出 0001 和管理后台分支的 0002。各分支的实现进度以对应版本为准。                                                                                         |

## 新研究怎样留档

把原始报告、复测条件和脱敏证据放在对应主题目录。形成需求时写入编号提案，已有方案的取舍写入讨论记录。两者均在[历史索引](../docs/history/README.md)留下日期、状态、原因与出处。决定变化时保留原文，注明由哪条新决定取代，并链接实现提交、验收结果或仍缺的证据。
