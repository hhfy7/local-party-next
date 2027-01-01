# 在线片源、推荐和待播讨论记录

[历史目录](README.md) · [现行资料](../README.md) · [项目决定](../decisions/README.md)

| 日期 | 当时状态 | 经过与证据 |
| --- | --- | --- |
| 2026-12-13 | 已实施 | 用户确认[可见推荐卡自动加载封面](../USAGE.md#聊天封面)，本机可关闭。旧版关闭与从未选择均无存储值，升级后都按新默认处理。实测 YouTube 官方脚本超过一分钟仍在传输，改为超时提醒并保留原播放器。见[封面回归](../../e2e/specs/online-video.chat.spec.ts)和[加载诊断](../testing/online.md#youtube-点播)。 |
| 2026-12-13 | 超时处理已由上条取代 | 收到嵌入页不代表 YouTube 播放器就绪。实测慢连接在下载播放器脚本时被原 20 秒超时中断。保留此时的手动重试，最多再等 40 秒。见[重试与迟到就绪回归](../../packages/client/src/features/player/youtube/__tests__/YouTubePlayer.test.tsx)与[实测](../testing/online.md#youtube-点播)。 |
| 2026-12-13 | 已实施，真机待验收 | 从聊天点「选集」曾在舞台重复显示影片并压缩正在播放的画面。现在[推荐卡直接展开目录](../DESIGN.md#从选片到开播)，小屏只把目录放到底部，确认留在原消息。短屏保留 YouTube 画面与跟随入口。见[双端与尺寸回归](../../e2e/specs/online-video.chat.spec.ts)及[实测边界](../TESTING.md#聊天选集)。 |
| 2026-12-13 | 已实施，真机待验收 | [短链分享](../research/chat/2026-12-13-video-sharing.md)改为发送后全房看推荐。摘要查询与房主私下选片分开，避免成员发消息使候选失效。用同场缓存和限频减少请求。原先默认关闭聊天封面的决定已由上方可见时加载取代。见[提案与实测](../proposals/0004-video-sharing.md#验收与留档)、[跨尺寸与双端回归](../../e2e/specs/online-video.chat.spec.ts)。 |
| 2026-12-13 | 已修复，已复测 | 同一条长链接从聊天预览时可能因截断从 P2 变成 P1。现在超长单条视频链接先解析再精简，其他超长内容留在草稿。见[复现与回归](../research/chat/2026-12-13-chat-link-length.md)和[消息规则](../COMMUNICATION_PROTOCOL.md)。 |
| 2026-12-13 | 已实施 | 项目所有者确认按视频 ID 去重，B 站区分分 P。重复预览复用本页待播目录，避免消耗识别额度。确认播放仍需有效候选，连播独立于普通待播。见[待播取舍与请求次数](../research/chat/2026-12-13-up-next.md#同一视频怎样去重)和[浏览器回归](../../e2e/specs/online-video.picker.spec.ts)。 |
| 2026-12-13 | 已实施，待真机验收 | 原生下拉菜单的长标题会越出选片卡，系统高亮也与房间主题不一致。确认采用[卡内选集和窄屏底部面板](../DESIGN.md#从选片到开播)，短分 P 保留并排按钮。倍速与后台共用选项样式，保留各自提交时机。见[选集与连播](../../e2e/specs/online-video.series.spec.ts)、[后台回归](../../e2e/specs/admin.spec.ts)。 |
| 2026-12-13 | 已实施，待真机验收 | [B 站选集与连播](../research/multi-video-sources/bilibili/2026-12-13-bilibili-autoplay.md)由一个视频链接识别目录，单片不新增控件。房主一次发起连续播放，保护成员暂停、静音和普通待播。见[交互](../DESIGN.md#从选片到开播)、[协议](../COMMUNICATION_PROTOCOL.md#哔哩哔哩连播)与[多端回归](../../e2e/specs/online-video.series.spec.ts)。 |
| 2026-12-13 | 已复核，规则不变 | [换片与邀请场景复核](../research/reviews/2026-12-13-master-review.md)区分了短断期间选片、同名邀请、格式不支持和在线待播等场景。仅移除首页入口时保留场次凭据，见[首页回归](../../packages/client/src/features/room/__tests__/RoomEntry.test.tsx)。 |
| 2026-12-13 | 第一阶段已实施 | 用户确认待播按需出现。房主通过选片卡或聊天预览添加，保留当前影片和分享，片尾只提示。列表只存本页，减少对聊天和播放区的占用。见[界面规范](../DESIGN.md#从选片到开播)、[双端与手机回归](../../e2e/specs/online-video.picker.spec.ts)。[第二阶段提前分享](../research/chat/2026-12-13-up-next.md#第二阶段--看-a-时提前分享-b)涉及独立接收与暂存，仍在讨论。 |
| 2026-12-13 | 已修正，已复测 | 房主在首片发布前打开换片面板，发布完成时保留输入。服务端已清除旧候选，须按新版本重新识别再确认。见[两种顺序的对照](../research/reviews/2026-12-13-product-and-quality.md#快速换片时面板消失)、[房间回归](../../packages/client/src/pages/__tests__/RoomPage.test.tsx)和[过期回执](../../packages/client/src/features/player/__tests__/SourcePicker.test.tsx)。 |
| 2026-12-12 | 已确定 | 哔哩哔哩常规验证只用[离线样本](../testing/online.md#离线网络专项)。持续缺数据时仅故障端自动换址，按[状态变化](../COMMUNICATION_PROTOCOL.md#自动诊断)记录恢复，偶发成功换址不触发平台告警。 |
| 2026-12-12 | 部分已取代 | 初稿允许裸 BV，第二版只接收链接。两版的手动识别已由粘贴后自动识别取代。保留房主确认，避免误粘贴打断放映。[讨论与证据](2026-12-12-video-sources.md) · [调研目录](../research/README.md) |
| 2026-12-12 | 已确定 | 用户要求哔哩哔哩、YouTube 共用粘贴入口，YouTube 密钥可选。未配置、无效或配额耗尽只提示选片的房主，按平台分别限流，保留当前影片和同步状态。[提案 0003（实施后补录）](../proposals/0003-youtube-sync.md) · [服务端回归](../../packages/server/src/__tests__/unit/sourceHandler.test.ts) · [双端回归](../../e2e/specs/online-video.embed.spec.ts) |
| 2026-12-12 | 待验证 | 以房主前后跳转、成员同步跟随为准。YouTube 已接入官方播放器，真实平台双端同步待验收。抖音样本能嵌入播放，尚缺可验证的外部控制与进度接口。[调研与复测](../research/multi-video-sources/youtube-douyin/README.md) · [验收条件](../testing/online.md#youtube-点播) |
| 2026-12-12 | 已确定 | 在线播放由房间内媒体版本、平台、视频和分集标识。快照重建和换址保留会话，重新选同一集仍开启新会话。[架构](../CURRENT_ARCHITECTURE.md) · [换址与移交测试](../../packages/client/src/features/player/playback/__tests__/PlaybackController.test.ts) |
| 2026-12-12 | 已确定 | 本地与哔哩哔哩共用播放快照。只接收视频链接，发送前去掉分享参数。识别后由房主确认，避免误粘贴中断放映。同一 URL 在不同端可能分别返回 206、403，因此只给故障端换址。[调研证据](../research/multi-video-sources/bilibili/README.md) · [实现与边界](../CURRENT_ARCHITECTURE.md) · [实测入口](../TESTING.md) |
