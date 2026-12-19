# 调研目录

原始报告记录当时的样本、实验和建议。沿[项目决定](../docs/decisions/README.md)查看采用理由，沿[需求看板](../docs/proposals/README.md)查看实施与验收。新增研究见[留档规则](../docs/AGENTS.md)。

[聊天和待播](#聊天和待播) · [平台与原型](#多视频源同屏) · [产品和工程](#产品和工程复核) · [直传与其他专题](#其他专题的记录位置)

## 聊天和待播

### 2026-12-13 · 哔哩哔哩和 YouTube 短链分享

[短链调研](2026-12-13-video-sharing.md)对照三条实测样本和 GitHub 上的公开实现。[离线示意稿](2026-12-13-chat-demo.html)可切换成员和房主，体验聊天卡片原位加载、待播和换片。另见[房主私下选片](2026-12-13-chat-demo.html#preview)与[手机、平板和电脑布局](2026-12-13-video-sharing.md#手机平板和电脑怎样排)。[提案 0004](../docs/proposals/0004-video-sharing.md)已实施，实测范围和真机待验项见[验收记录](../docs/proposals/0004-video-sharing.md#验收与留档)。

### 2026-12-13 · 聊天长链接修复

[同一条链接为何从 P2 变成了 P1](2026-12-13-chat-link-length.md)记录截断原因、修复取舍和双端复测。完整链接的发送与预览见[使用说明](../docs/USAGE.md#聊天与待播)。

### 2026-12-13 · B 站选集与连播

[一个链接怎样从头播到尾](2026-12-13-bilibili-autoplay.md)记录单片、分 P 和跨视频合集的交互取舍、双端实验及手机和平板验收步骤。

### 2026-12-13 · 待播与提前分享

[第一阶段已实现](2026-12-13-up-next.md#第一阶段--从哪里进入待播)。房主可从本地选片、在线链接或聊天预览加入待播，切换后再分享本地影片。见[同片去重与请求次数](2026-12-13-up-next.md#同一视频怎样去重)。[看 A 时怎样提前传 B](2026-12-13-up-next.md#第二阶段--看-a-时提前分享-b)仍为第二阶段讨论稿。

## 多视频源同屏

2026-12-12 的[讨论回顾](../docs/history/2026-12-12-video-sources.md)说明哪些设想被采用、哪些已被取代，以及合并 YouTube 后原有用户能看到什么变化。[分项调研](multi-video-sources/README.md)保留接入前的证据。

| 研究问题 | 原始材料 | 后续决定与状态 |
| --- | --- | --- |
| 一个入口怎样选片、换片？ | [初稿](frontend.md) · [第一版原型](source-picker.html) · [第二版选片稿](multi-video-sources/source-picker.md) · [第二版原型](multi-video-sources/source-picker.html) | 已采用统一入口。裸 BV 号和手动识别属于早期方案。现行操作是粘贴完整链接、自动识别、房主确认。[交互规则](../DESIGN.md) |
| 哔哩哔哩能否直接播放，遇到 403 怎么办？ | [星靛同屏对照、音视频与跳转复测](multi-video-sources/bilibili/README.md) · [双端原始记录](multi-video-sources/bilibili/logs/) | 已接入符合条件的单段 MP4。健康端保留当前地址，故障端尝试换址。[真实房间验收](../docs/testing/online.md#哔哩哔哩点播) |
| YouTube 能否跟随房主前后跳转？ | [官方能力与 GitHub 实现对照](multi-video-sources/youtube-douyin/README.md) · [复测脚本](multi-video-sources/youtube-douyin/probe.mjs) | [提案 0003](../docs/proposals/0003-youtube-sync.md)已合并。密钥可选，真实平台双端验收待完成。 |
| 抖音能嵌入，能否由房间控制？ | [开放平台接口与双端实验](multi-video-sources/youtube-douyin/README.md) · [浏览器记录](multi-video-sources/youtube-douyin/logs/2026-12-12.jsonl) | 暂缓接入。现有证据不足以让外层页面读取进度并同步跳转。[重新评估条件](../docs/proposals/0003-youtube-sync.md#验收与未决事项) |

[哔哩哔哩早期目录](bilibili/README.md)保留原始归档。其复测脚本和日志与主题目录下的对应副本相同，统计研究时只算一项。

## 产品和工程复核

### 2026-12-13 · 主分支全流程复核

[六个场景的对照复测](2026-12-13-master-review.md)说明何时会影响一起观影、怎样恢复，以及哪些是现行规则。另附[测试范围和待验证条件](2026-12-13-master-review.md#验证范围)。

### 2026-12-13 · 竞品与工程质量复核

[竞品、功能机会与工程实测](2026-12-13-product-and-quality.md)记录竞品取舍、三次旧缺陷对照、测试覆盖边界和 20 个提交的文档抽样。[主分支复测](2026-12-13-product-and-quality.md#归档时复核)保留调研当时的结果。换片面板与成员警告修复、聊天预览、传输恢复入口和待播进展见[片源讨论](../docs/history/sources.md)和[直传讨论](../docs/history/transfer.md)。

### 2026-12-12 · 项目深度调研

1. [工程执行稿](2026-12-12-project-review/01-engineering.md)　按五个阶段完成六项架构调整和 15 项缺陷修复，独立验证性能与自动化测试。当时采用的依赖冻结随后解除，见[工程记录](../docs/history/engineering.md)。
2. [产品讨论备忘](2026-12-12-project-review/02-product.md)　保留聊天选片等早期候选，当前做法见[使用说明](../docs/USAGE.md#聊天与待播)。
3. [工程复测记录](2026-12-12-project-review/03-acceptance.md)　逐项列出修复提交、回归、环境限制和[原始测量](2026-12-12-project-review/03-measurements.json)。

## 其他专题的记录位置

| 专题 | 决定与证据 |
| --- | --- |
| 手机控房、本地文件匹配、跨设备传片 | [2026-12-11 讨论与调查](../docs/history/2026-12-11-room-transfer.md)记录分享卡、站点配额、完整哈希和直接写入文件的取舍。后续[跨网受控对照](../docs/testing/transfer.md#受控对照记录)单独保留。早期手机布局已由[现行设计](../DESIGN.md)更新。 |
| 房间交互、深浅主题与性能 | [品质升级计划](../docs/QUALITY_UPGRADE_PLAN.md)和[设计原型](../docs/assets/product-design/)保留目标。[性能实测](../docs/PERFORMANCE.md)记录首帧、组合负载和多 GiB 接收，测试条件与结果一并保留。 |
| 本地管理后台、SQLite 和播放诊断 | [播放诊断原型](admin-playback.html) · [提案 0001 和 0002](../docs/proposals/README.md) · [现行部署与备份](../docs/DEPLOYMENT_GUIDE.md#管理入口与口令) |
