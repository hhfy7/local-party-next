# 按任务查项目资料

[项目首页](../README.md) · [使用说明](USAGE.md) · [界面规范](DESIGN.md) · [架构与代码边界](CURRENT_ARCHITECTURE.md) · [需求看板](proposals/README.md) · [项目决定](decisions/README.md) · [讨论历史](history/README.md) · [调研](research/README.md) · [留档规则](AGENTS.md)

## 修改或排查

| 任务 | 现行规则和实现 | 验证与排查 |
| --- | --- | --- |
| 建房、邀请、重连、房主移交 | [房间与身份](architecture/room.md) · [入房协议](COMMUNICATION_PROTOCOL.md#房间会话) · [权限处理](../packages/server/src/socket/handlers/authHandler.ts) | [邀请与回房](../e2e/specs/auth-security.spec.ts) · [媒体权限](../packages/server/src/__tests__/unit/media.test.ts) |
| 同步、临时暂停、手机返回、竖屏 | [播放器](architecture/playback.md) · [影片权威状态](COMMUNICATION_PROTOCOL.md#影片权威状态) · [观影任务](proposals/0006-watching-together.md#领任务) | [多人跟随](../e2e/specs/multiplayer.spec.ts) · [竖屏实测](testing/online.md#竖屏影片) |
| 本地预览、文件匹配、字幕 | [媒体身份](architecture/room.md) · [字幕分发](COMMUNICATION_PROTOCOL.md#字幕分发) | [首帧与校验](../e2e/specs/performance.spec.ts) · [迟到与换片](../e2e/specs/subtitle.spec.ts) |
| 分享卡、排队、直连失败、大文件接收 | [传输与存储](architecture/transfer.md) · [WebRTC 时序](COMMUNICATION_PROTOCOL.md#webrtc-文件) · [恢复边界](decisions/README.md#文件直传) | [单机与跨网](testing/transfer.md) · [多成员回归](../e2e/specs/p2p.spec.ts) · [分享日志](DEPLOYMENT_GUIDE.md#服务端日志) |
| 哔哩哔哩、YouTube、换址、连播 | [在线选片](architecture/sources.md) · [点播协议](COMMUNICATION_PROTOCOL.md#在线点播) · [平台取舍](decisions/README.md#在线片源) | [平台验收](testing/online.md) · [密钥配置](DEPLOYMENT_GUIDE.md#youtube-点播) |
| 聊天推荐、待播、选集 | [用户操作](USAGE.md#聊天与待播) · [选片交互](DESIGN.md#从选片到开播) · [待播取舍](decisions/README.md#推荐和待播) | [聊天选集](TESTING.md#聊天选集) · [双端回归](../e2e/specs/online-video.chat.spec.ts) |
| 手机布局、主题、弹窗和焦点 | [屏幕与操作](DESIGN.md#屏幕与操作) · [键盘焦点](DESIGN.md#点击与键盘焦点) | [手机交互](../e2e/specs/mobile-layout.spec.ts) · [读屏与键盘](TESTING.md#读屏与键盘复核) |
| 管理登录、系统设置、场次、双端诊断和 SQLite | [系统设置交互](DESIGN.md#管理页系统设置) · [场次与故障](architecture/admin.md) · [管理接口](COMMUNICATION_PROTOCOL.md#管理-http) · [备份与恢复](DEPLOYMENT_GUIDE.md#sqlite-数据备份与恢复) | [本地调试](TESTING.md#本地后台调试) · [存储回归](TESTING.md#管理与存储回归) · [日志检索](DEPLOYMENT_GUIDE.md#按房号和昵称检索) · [日志回归](TESTING.md#服务端日志) |
| 配置、构建、上线和旧页面更新 | [部署指南](DEPLOYMENT_GUIDE.md) · [本地与网站登录](DEPLOYMENT_GUIDE.md#管理入口与口令) · [构建代理](DEPLOYMENT_GUIDE.md#docker-与-npm-构建代理) · [版本通知](COMMUNICATION_PROTOCOL.md#页面版本) | [容器冒烟](../e2e/smoke/container.sh) · [旧页面回归](../e2e/smoke/client-update.mts) |
| 工程质量与性能 | [测试与验收](TESTING.md) · [性能基准与实测](PERFORMANCE.md) | [覆盖率](TESTING.md#单测与覆盖率) · [生产与组合负载](TESTING.md#生产与组合负载) |

## 研究或规划

[建房到开播的交互研究](research/reviews/2026-12-19-screening/README.md) · [独立原型](research/reviews/2026-12-19-screening/preview.html) · [提案 0011](proposals/0011-screening-interaction.md) · [正式界面验收](TESTING.md#从建房到开播的验收)

[产品设计原则](DESIGN.md#产品设计原则) · [四版路线与验收](proposals/README.md#版本安排) · [交互原型](assets/party-roadmap.html) · [P2P 实验与刷新复测](research/reviews/2026-12-19-p2p-playback.md)

[产品讨论与竞品](research/README.md#产品和工程复核) · [早期品质升级与原型](history/quality-upgrade.md) · [调查经过和旧方案](history/README.md) · [当前需求和待验项](proposals/README.md)
