# 按问题查规则与历史

[调研目录](../../research/README.md) · [需求提案](../proposals/README.md) · [当前架构](../CURRENT_ARCHITECTURE.md) · [一次改动该留什么](#一次改动该留什么)

| 项目问题                                                 | 现行答案与证据                                                                                                                                                   |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 同类产品怎么做，现有测试能拦住哪些回归？ | [竞品与功能取舍](../../research/2026-12-13-product-and-quality.md#竞品与机会) · [撤回修复的对照实验](../../research/2026-12-13-product-and-quality.md#测试能否发现旧问题) |
| 点击或按键关闭弹窗后，焦点回到哪里，如何避免方框压住相邻控件？ | [点击与键盘焦点](../../DESIGN.md#点击与键盘焦点) · [入房说明回归](../../e2e/specs/auth-security.spec.ts) · [滚动列表回归](../../e2e/specs/admin.spec.ts) |
| 如何查服务端日志，按房间和分享追踪故障？                 | [级别、筛选与留存](../DEPLOYMENT_GUIDE.md#服务端日志) · [隐私与降噪回归](../../packages/server/src/__tests__/unit/logger.test.ts)                                |
| 项目深度调研哪些先做，哪些留待讨论？                     | [重构、缺陷与验收](../../research/2026-12-12-project-review/01-engineering.md) · [产品讨论备忘](../../research/2026-12-12-project-review/02-product.md)          |
| 推送后谁构建镜像，前端和后端如何一起启动？               | [单容器部署与首次切换](../DEPLOYMENT_GUIDE.md) · [构建](../../Dockerfile) · [容器冒烟](../../e2e/smoke/container.sh)                                             |
| 发布后已打开的旧页面如何更新？ | [缓存与刷新](../DEPLOYMENT_GUIDE.md#用户如何收到前端更新) · [版本通知](../COMMUNICATION_PROTOCOL.md#页面版本) · [旧页面回归](../../e2e/smoke/client-update.mjs) |
| Docker 有代理，为什么 npm 和 pnpm 下载仍会超时？ | [镜像拉取、构建代理与排查](../DEPLOYMENT_GUIDE.md#docker-与-npm-构建代理) · [构建参数](../../docker-compose.yml) |
| 选片原型中的 BV 号和识别按钮为什么不见了？               | [两版原型与最终决定](2026-12-12-video-sources.md) · [现行交互](../../DESIGN.md)                                                                                  |
| 单人后台怎样生成口令、限制 IP、持久化记录？ | [部署与备份](../DEPLOYMENT_GUIDE.md#管理入口与口令) · [鉴权回归](../../packages/server/src/__tests__/unit/adminLogin.test.ts) · [场次与诊断](../CURRENT_ARCHITECTURE.md#场次记录与故障处理) |
| 本地开发为何留空可信代理，网站登录怎样按访客 IP 限制失败次数？ | [本地登录](../DEPLOYMENT_GUIDE.md#本地开发登录) · [网站配置](../DEPLOYMENT_GUIDE.md#通过-nginx-访问管理后台) · [Nginx 规则](../../deploy/nginx/local-party-admin.conf) |
| 本地开发和 Docker 部署分别改哪个配置文件？ | 每台机器只维护仓库根目录的一份 `.env`。见[统一模板](../../.env.example)、[加载方式](../DEPLOYMENT_GUIDE.md#宿主机配置)和[数据库位置](../DEPLOYMENT_GUIDE.md#sqlite-数据备份与恢复)。 |
| 怎样不改本地口令和数据库就能调试管理页？ | [调试命令](../TESTING.md#本地后台调试)使用临时口令和内存库，由[启动脚本](../../scripts/dev-admin.mjs)通过真实登录表单进入看板。 |
| 为什么上传或移除字幕不能算作换片？ | 字幕更新沿用当前影片，保留播放诊断和选片次数。见[放映片段规则](../proposals/0002-admin-playback.md)和[字幕同步回归](../../packages/server/src/__tests__/unit/syncHandler.test.ts)。 |
| 为何先做 YouTube，暂缓抖音？需要用户 Cookie 吗？         | [提案 0003](../proposals/0003-youtube-sync.md) · [平台调研与实测](../../research/multi-video-sources/youtube-douyin/README.md)                                   |
| YouTube 怎样配置密钥、跳转和追赶？                       | [部署](../DEPLOYMENT_GUIDE.md#youtube-点播) · [播放器](../CURRENT_ARCHITECTURE.md) · [验收](../TESTING.md#youtube-点播)                                          |
| 哔哩哔哩如何选片，加载失败时谁换址？                     | [协议](../COMMUNICATION_PROTOCOL.md) · [调研与原型](../../research/multi-video-sources/README.md) · [双端回归](../../e2e/specs/online-video.spec.ts)             |
| 谁能暂停房间，换房主后怎样继续？                         | [媒体与权限](../CURRENT_ARCHITECTURE.md) · [服务端回归](../../packages/server/src/__tests__/unit/media.test.ts)                                                  |
| 七人可以同时向几人分享？清空聊天会取消邀请吗？           | [传输协议](../COMMUNICATION_PROTOCOL.md) · [多成员与卡片用例](../../e2e/specs/p2p.spec.ts)                                                                       |
| 手机点击接收即失败，应从哪里查？                         | 展开分享卡的传输详情，先看失败端、阶段与已确认字节。[本轮调查记录](2026-12-11-room-transfer.md)                                                                  |
| 网络中断后能继续接收吗？ | [原通道恢复与期限](../COMMUNICATION_PROTOCOL.md#webrtc-文件) · [大文件断点续传提案](../proposals/0005-transfer-resume.md) |
| 为什么单机 P2P 通过，跨网却卡住？ | [单机检查、失败卡和跨网排查](../TESTING.md#单机检查与跨网排查) · [分享日志检索](../DEPLOYMENT_GUIDE.md#服务端日志) |
| 手机上如何找邀请、聊天草稿和接收按钮？                   | [界面规则](../../DESIGN.md) · [手机交互](../../e2e/specs/mobile-layout.spec.ts)                                                                                  |
| 看到首帧时能同步、分享吗？换片后迟到成员该看到哪份字幕？ | [媒体版本与身份](../COMMUNICATION_PROTOCOL.md) · [预览测试](../../e2e/specs/performance.spec.ts) · [字幕回归](../../e2e/specs/subtitle.spec.ts)                  |
| 实测过哪些环境？耗时与吞吐如何复测？                     | [测试与设备边界](../TESTING.md) · [分环境性能记录](../PERFORMANCE.md)                                                                                            |
| 房间有数据库吗？昵称、权限和历史消息在哪里约束？         | [状态与存储](../CURRENT_ARCHITECTURE.md) · [共享规则](../../packages/shared/src/types.ts) · [房间入口](../../packages/server/src/socket/handlers/authHandler.ts) |

## 一次改动该留什么

按一个完整任务核对。下一位维护者能找到**现在该怎么做、为什么这样做、怎样发现它又坏了**，记录就够了。优先修改已有段落，每条规则保留一个主要出处，其他位置用链接。讨论记录写清触发条件、取舍和回归入口，直接链接相关文档或测试。需要查实现变更时按文件查 Git 历史。

| 这次改变了什么 | 留在哪里 |
| --- | --- |
| 用户操作、权限、失败后能做什么 | [使用说明](../USAGE.md)或[界面规范](../../DESIGN.md)，写清角色、触发条件、结果和不应受影响的对象。 |
| Socket 或 HTTP 行为、存储、发布方式 | 按影响更新[通信协议](../COMMUNICATION_PROTOCOL.md)、[架构](../CURRENT_ARCHITECTURE.md)或[部署](../DEPLOYMENT_GUIDE.md)。注明计时起点、数据寿命、失败处理等实际改变的条件。 |
| 修复偏离既有规则的缺陷 | 在回归测试里写明复现条件和预期。规则已经清楚就直接引用，新增复测方法才补[测试说明](../TESTING.md)。 |
| 有取舍、推翻过旧方案或仍有疑问 | 在下表留一行，链接到决定依据、回归或实测。尚待讨论的候选留在[调研](../../research/README.md)，需要单独界定范围和验收时再写[提案](../proposals/README.md)。 |
| 内部改名、格式或等价重构 | 修正失效的引用即可。若行为和接手方式都没变，用提交说明和测试留痕。 |

**交付前复核**　对照最终差异检查涉及的角色、默认值和失败分支。运行 `node scripts/check-doc-links.mjs` 后，打开改过的入口核对描述与测试断言。待验证项写清缺哪种环境或观察，复测后回填原条目。涉及真实场次时只保留脱敏证据。

**示例**　2026-12-12，已复测。上传或移除字幕沿用当前放映片段。修复前，选一次片再上传和移除字幕，后台会算成三次选片。见[片段规则](../proposals/0002-admin-playback.md)和[服务端回归](../../packages/server/src/__tests__/unit/syncHandler.test.ts)中的“更新不算换片”。这条结论可由单测确认，字幕在手机上能否正常显示需要另外验证。

## 讨论历史

按日期倒序记录会改变后续判断的决定或悬而未决的问题。每条注明日期、状态、适用范围、取舍原因与依据。有讨论原文直接链接原文，口头决定用简短摘要并注明出处。决定被取代时保留原条目，标记“已取代”并指向新决定。现状以对应领域文档和测试为准。

| 日期            | 状态       | 主题与依据                                                                                                                                                                                                                                                                                                                               |
| --------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-19 | 已实施，原网络待复测 | [提案 0007](../proposals/0007-admin-diagnostics.md) 取代此前后台匿名历史与日志的决定。项目所有者确认实时、历史、应用日志均显示昵称、房间名及房号。内部编号继续区分重名和复用房号。仅实时管理可看跟随采样，历史保留分享终态摘要。[存储与日志](../DEPLOYMENT_GUIDE.md#服务端日志) · [管理回归](../TESTING.md#管理与存储回归) |
| 2026-12-16 | 已实施，原网络待复测 | Wi-Fi 与手机热点间双方都有映射却无应答。继续只做直连。单机对照发现发送端收集结束后可能过早重启，丢掉迟到的对端映射。首轮同时看双方进度。单纯拉长后续等待会挤占末轮时间，改为首次建连时让最后两次尝试重叠 3 秒。发送端选定、接收端确认后只传一份，仍用一张卡、两次重试和 45 秒建连总期限。卡片分别显示对端请求和本端收到的应答。见[重试规则](../COMMUNICATION_PROTOCOL.md#webrtc-文件)与[受控对照](../TESTING.md#单机检查与跨网排查)。无法据此认定现场故障来源。 |
| 2026-12-16 | 方向已定，交互待验证 | 项目所有者确定以双人观影为主。直传改动合入后，因原网络多次失败，将双端诊断与跨网复测纳入首批任务，保留失败卡信息。播放状态、手机、追剧与恢复按序推进，互动最后评估。[执行清单与原型](../proposals/0006-watching-together.md)沿用[成员区提示的取舍](../../research/2026-12-12-project-review/02-product.md#需要详细的开场准备页吗)。当前播放和隐私规则不变。 |
| 2026-12-15 | 已实施，实际异网待对照 | 用户需要在同一张卡片分别查看两端错误。按端显示最近的路径探测结果与累计 STUN 报错，未上报和零应答分开。单个候选无效时继续尝试其他路径。云环境对现有四个服务和 Cloudflare 的独立测试均未发现映射，保留现有配置。见[单机排查](../TESTING.md#单机检查与跨网排查)与[信令约束](../COMMUNICATION_PROTOCOL.md#webrtc-文件)。 |
| 2026-12-15 | 已修复，异网和真机待复测 | 用户反馈竖片挤压聊天且异网直传超时。上下布局为消息区留出空间并允许上拉放大。实测部分浏览器只有音轨却报告可播，本地片改为核对画面尺寸。见[手机回归与解码对照](../TESTING.md#竖屏影片)。现场失败时文件尚未开传，一侧有映射地址，另一侧只看到主机地址。首轮仍在收集时延后定时重启，保留原超时并记录映射轮次。缺双方实际网络对照，见[跨网排查](../TESTING.md#单机检查与跨网排查)。 |
| 2026-12-15 | 已复测，原手机待验收 | 用户截图显示 YouTube 竖片从房间入口放大后仍被转成横屏。浏览器接受容器全屏也可能旋转，竖持触屏设备改为[直接在网页内展开](../CURRENT_ARCHITECTURE.md#播放器和会话身份)。全屏图标移到右下角，回收常驻提示条的高度，保留授权与异常提示。见[带声音的回归与两条链接实测](../TESTING.md#竖屏影片)。 |
| 2026-12-15 | 方向判断沿用，竖持全屏策略见上条 | 用户反馈 Shorts 放大后被放在横屏中间，B 站竖片在房间内也偏小。普通链接与 Shorts 可指向同片，改按[嵌入尺寸或实际解码尺寸](../CURRENT_ARCHITECTURE.md#播放器和会话身份)判断。竖片由本机放大播放器容器，保留完整画面、进度和跟随入口。见[跨尺寸回归](../../e2e/specs/online-video.spec.ts)与[样片实测和真机边界](../TESTING.md#竖屏影片)。 |
| 2026-12-15 | 短时恢复已实施，跨网待验证 | 用户确认没有中继，先做 ICE 重启和传输途中恢复。为避免双方抢发协商，统一由房主发起，重试不延长原超时。房间断线沿用 5 秒房主保护期，仅恢复已协商的原页面。见[协议](../COMMUNICATION_PROTOCOL.md#webrtc-文件)与[丢候选、断信令和文件校验回归](../../e2e/specs/p2p.spec.ts)。旧通道失效后的[大文件续传](../proposals/0005-transfer-resume.md)单独提案，未开发。仍缺用户现场网络和失败卡。 |
| 2026-12-14 | 已实施，现场待核实 | 用户反馈异网传片转圈后失败，原卡看不出步骤。云环境同页传片通过，四个 STUN 地址均未在 30 秒内发现映射。两者可以同时发生。保留直连与手动重试，增加[等待提示与失败诊断](../COMMUNICATION_PROTOCOL.md#webrtc-文件)和[无候选后重试回归](../../e2e/specs/p2p.spec.ts)。缺用户现场的失败卡与双端网络对照，无法指认具体 NAT 或存储故障。[复测方法](../TESTING.md#单机检查与跨网排查) |
| 2026-12-13 | 已实施 | 用户确认[可见推荐卡自动加载封面](../USAGE.md#聊天封面)，本机可关闭。旧版关闭与从未选择均无存储值，升级后都按新默认处理。实测 YouTube 官方脚本超过一分钟仍在传输，改为超时提醒并保留原播放器。见[封面回归](../../e2e/specs/online-video.spec.ts)和[加载诊断](../TESTING.md#youtube-点播)。 |
| 2026-12-13 | 超时处理已由上条取代 | 收到嵌入页不代表 YouTube 播放器就绪。实测慢连接在下载播放器脚本时被原 20 秒超时中断。保留此时的手动重试，最多再等 40 秒。见[重试与迟到就绪回归](../../packages/client/src/features/player/youtube/YouTubePlayer.test.tsx)与[实测](../TESTING.md#youtube-点播)。 |
| 2026-12-13 | 已实施，真机待验收 | 从聊天点「选集」曾在舞台重复显示影片并压缩正在播放的画面。现在[推荐卡直接展开目录](../../DESIGN.md#从选片到开播)，小屏只把目录放到底部，确认留在原消息。短屏保留 YouTube 画面与跟随入口。见[双端与尺寸回归](../../e2e/specs/online-video.spec.ts)及[实测边界](../TESTING.md#聊天选集)。 |
| 2026-12-13 | 已实施，真机待验收 | [短链分享](../../research/2026-12-13-video-sharing.md)改为发送后全房看推荐。摘要查询与房主私下选片分开，避免成员发消息使候选失效。用同场缓存和限频减少请求。原先默认关闭聊天封面的决定已由上方可见时加载取代。见[提案与实测](../proposals/0004-video-sharing.md#验收与留档)、[跨尺寸与双端回归](../../e2e/specs/online-video.spec.ts)。 |
| 2026-12-13 | 已修复，已复测 | 同一条长链接从聊天预览时可能因截断从 P2 变成 P1。现在超长单条视频链接先解析再精简，其他超长内容留在草稿。见[复现与回归](../../research/2026-12-13-chat-link-length.md)和[消息规则](../COMMUNICATION_PROTOCOL.md)。 |
| 2026-12-13 | 已实施 | 项目所有者确认按视频 ID 去重，B 站区分分 P。重复预览复用本页待播目录，避免消耗识别额度。确认播放仍需有效候选，连播独立于普通待播。见[待播取舍与请求次数](../../research/2026-12-13-up-next.md#同一视频怎样去重)和[浏览器回归](../../e2e/specs/online-video.spec.ts)。 |
| 2026-12-13 | 已实施，待真机验收 | 原生下拉菜单的长标题会越出选片卡，系统高亮也与房间主题不一致。确认采用[卡内选集和窄屏底部面板](../../DESIGN.md#从选片到开播)，短分 P 保留并排按钮。倍速与后台共用选项样式，保留各自提交时机。见[选集与连播](../../e2e/specs/online-video.spec.ts)、[后台回归](../../e2e/specs/admin.spec.ts)。 |
| 2026-12-13 | 已实施，待真机验收 | [B 站选集与连播](../../research/2026-12-13-bilibili-autoplay.md)由一个视频链接识别目录，单片不新增控件。房主一次发起连续播放，保护成员暂停、静音和普通待播。见[交互](../../DESIGN.md#从选片到开播)、[协议](../COMMUNICATION_PROTOCOL.md#哔哩哔哩连播)与[多端回归](../../e2e/specs/online-video.spec.ts)。 |
| 2026-12-13 | 已复核，规则不变 | [换片与邀请场景复核](../../research/2026-12-13-master-review.md)区分了短断期间选片、同名邀请、格式不支持和在线待播等场景。仅移除首页入口时保留场次凭据，见[首页回归](../../packages/client/src/features/room/__tests__/RoomEntry.test.tsx)。 |
| 2026-12-13 | 第一阶段已实施 | 用户确认待播按需出现。房主通过选片卡或聊天预览添加，保留当前影片和分享，片尾只提示。列表只存本页，减少对聊天和播放区的占用。见[界面规范](../../DESIGN.md#从选片到开播)、[双端与手机回归](../../e2e/specs/online-video.spec.ts)。[第二阶段提前分享](../../research/2026-12-13-up-next.md#第二阶段--看-a-时提前分享-b)涉及独立接收与暂存，仍在讨论。 |
| 2026-12-13 | 已实施，已复测 | 文件保存后断线，完整文件仍可用。接收者可在当前影片的失败或未确认卡片上重新选文件，沿用本地校验。见[身份与版本限制](../../packages/client/src/features/transfer/__tests__/ShareCard.test.tsx)及[保存后断线复测](../../e2e/specs/p2p.spec.ts)。 |
| 2026-12-13 | 已确定 | [最近的推送](https://github.com/hhfy7/local-party-next/actions/runs/49046945098)中，常规浏览器测试用时 5 分 43 秒，决定将它拆成五片，真实 P2P 分两片，单测与构建冒烟独立执行。每台运行机保留单 worker，避免干扰播放采样。三组全部通过才部署。见[工作流](../../.github/workflows/deploy.yml)和[分片复测](../TESTING.md)。本地命令保持不变。 |
| 2026-12-13 | 已修正，已复测 | 管理员关房时，浏览器若同步拒绝打开 IndexedDB，会打断房间退出。句柄删除的同步和异步失败现在都由调用方处理。Chromium 模拟两种失败均能返回首页，无法保证缓存删除成功。见[清理回归](../../packages/client/src/utils/__tests__/storage.test.ts)和[场次校验](../../packages/client/src/stores/__tests__/useAppStore.test.ts)。 |
| 2026-12-13 | 已修正，已复测 | 房主在首片发布前打开换片面板，发布完成时保留输入。服务端已清除旧候选，须按新版本重新识别再确认。见[两种顺序的对照](../../research/2026-12-13-product-and-quality.md#快速换片时面板消失)、[房间回归](../../packages/client/src/pages/RoomPage.test.tsx)和[过期回执](../../packages/client/src/features/player/__tests__/SourcePicker.test.tsx)。 |
| 2026-12-13 | 已修正，已复测 | 旧版成员选同片时误见房主换片警告。现在按角色区分提示。返回后邀请仍有效，确认后只取消分享，双方进度与字幕不变。见[双端复测](../../research/2026-12-13-product-and-quality.md#归档时复核)。 |
| 2026-12-13 | 已确定 | 用户选定在入房按钮下方用问句打开说明，保留房间内回看入口。区分本地直传、平台供片和管理后台可见信息，自动上报机制不变。见[界面规范](../../DESIGN.md#进入房间)和[入口回归](../../e2e/specs/auth-security.spec.ts)。 |
| 2026-12-12 | 已实施 | 通过 engine.io-client 升级修复 [ws 安全公告](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)，集中管理跨包版本并检查依赖声明。见[依赖维护](../TESTING.md#依赖维护)。 |
| 2026-12-12 | 已实施 | 升级 TypeScript 7，业务代码与测试统一启用索引访问和精确可选属性等严格检查。Oxlint 负责静态检查，Oxc Parser 核对协议，保留 Prettier 与 Tailwind 排序。见[静态检查与格式化](../TESTING.md#静态检查与格式化)和[协议检查回归](../../scripts/check-contracts.test.mjs)。 |
| 2026-12-12 | 已确定 | 哔哩哔哩常规验证只用[离线样本](../TESTING.md#离线网络专项)。持续缺数据时仅故障端自动换址，按[状态变化](../COMMUNICATION_PROTOCOL.md#自动诊断)记录恢复，偶发成功换址不触发平台告警。 |
| 2026-12-12 | 已实施，待真机验收 | 项目所有者要求修复传片误报、弱网超时、选片误公开及手机控制遮挡。房主核对文件后才发布，邀请显示本批预计发送量。普通接收以本机交付结果为准。字幕按版本分块收发，避免堵塞控制与入房。解除上一轮依赖冻结，更新 Node 24、pnpm 10 与相关依赖。见[协议](../COMMUNICATION_PROTOCOL.md)、[传输回归](../../e2e/specs/p2p.spec.ts)、[大字幕回归](../../e2e/specs/subtitle.spec.ts)和[手机入口](../../e2e/specs/room-interaction.spec.ts)。 |
| 2026-12-12 | 已实施 | 历史按场次、事件与分享分别分页，保留全场播放统计，已确认详情免于重复读取。[接口](../COMMUNICATION_PROTOCOL.md#管理-http) · [跨页回归](../../packages/server/src/__tests__/unit/history.test.ts) · [页面刷新](../../packages/client/src/features/admin/__tests__/useAdminSnapshot.test.ts) |
| 2026-12-12 | 已实施 | 同一业务动作只确认一次结果。入房确认、播放反馈有效期、片源请求、分享终态与关房共用业务事实。日志编号独立于邀请和任务原始标识，授权管理员可跨查。[协议](../COMMUNICATION_PROTOCOL.md#管理-http) · [跨层验证](../../e2e/smoke/session-records.mjs) |
| 2026-12-12 | 已实施 | 停服等待在途提交与补写，按业务提交顺序恢复，优先保留场次和分享终态。存活、建房和写入状态分开报告。[架构](../CURRENT_ARCHITECTURE.md#场次记录与故障处理) · [队列回归](../../packages/server/src/__tests__/unit/journal.test.ts) · [排查](../DEPLOYMENT_GUIDE.md#判断场次存储是否可用) |
| 2026-12-12 | 已实施 | 应项目所有者要求整合管理分支与单容器部署。合并 [0001](../proposals/0001-local-admin-and-sqlite.md) 和 [0002](../proposals/0002-admin-playback.md)，保留主分支入房确认、片源与分享流程。服务端离线生成口令，只注入哈希，登录失败按 IP 暂封。SQLite 使用 Node 内置模块并挂载整个数据目录。[浏览器验收](../../e2e/specs/admin.spec.ts) · [数据库恢复](../../e2e/smoke/database.mjs) |
| 2026-12-12 | 已实施，待真机验收 | 房主暂停时，部分手机会推迟预加载。按项目所有者确认的方案，成员自动加载一次，必要时点击加载画面。避免用播放后立即暂停的方式触发成员临时暂停。[验收](../TESTING.md#暂停后从邀请链接进房) · [三端回归](../../e2e/specs/online-video.spec.ts) |
| 2026-12-12 | 已确定 | 项目所有者确认复用 Socket 连接和重连提示前端更新，不轮询、不强制刷新，以免打断用户操作。按[实际构建时间](../CURRENT_ARCHITECTURE.md#构建与诊断)区分同一提交的不同构建，旧分包不可用时引导[手动刷新](../../e2e/smoke/client-update.mjs)。 |
| 2026-12-12 | 已复测 | 取消选片或中止授权时保留缓存，拒绝权限或文件失效时清理旧句柄。新片打开后，旧选片的读取或缓存操作失败不得误报。见[选片与恢复](../../packages/client/src/features/player/__tests__/useFileHandler.test.ts)。 |
| 2026-12-12 | 已复测 | 设备文件关闭后若回读大小不符，显示写入失败。文件完整但房间确认中断时仍显示本机已保存。见[目标文件提交与房间确认](../../packages/client/src/features/transfer/__tests__/TransferSession.test.ts)。 |
| 2026-12-12 | 已复测 | WebVTT 首句紧贴文件头且时间损坏时，预检和浏览器都可能漏掉同一句。上传前检查区块内误入的时间行，拒绝整轨并保留旧字幕。见[文本预检](../../packages/client/src/features/subtitle/__tests__/subtitle.test.ts)、[发布条件](../../packages/client/src/features/subtitle/__tests__/useSubtitle.test.tsx)和[三端回归](../../e2e/specs/subtitle.spec.ts)。 |
| 2026-12-12 | 已确定 | 项目所有者确认只维护[一份 Compose](../../docker-compose.yml)。ECS 的代理地址留在部署用户环境，按需为构建启用宿主机网络。保留 Docker 服务已有的拉取代理，不给运行容器或其他项目注入构建代理。见[部署与验证](../DEPLOYMENT_GUIDE.md#docker-与-npm-构建代理)。 |
| 2026-12-12 | 已由 12 月 13 日的分片方案取代 | 项目所有者确认将[常规验证和 P2P](../../.github/workflows/deploy.yml)拆到独立运行机并行执行，缩短等待时间并避免干扰播放采样。两项均通过才自动部署。本地保留串行验证，代理隧道下直连超时见 [P2P 快速检查](../TESTING.md#p2p-快速检查)。 |
| 2026-12-12 | 已确定 | 项目所有者确认方案 B。成员可临时暂停，房主跳转只更新暂停画面，避免突然出声。成员点播放才恢复跟随。全员在列表里看到暂停状态，聊天不通知。取代[独立观看与手动追赶](2026-12-12-video-sources.md)。手机已出画面但显示加载中与进度脱离可分别复现。见[协议](../COMMUNICATION_PROTOCOL.md)、[本地回归](../../e2e/specs/multiplayer.spec.ts)和[手机验证边界](../TESTING.md#哔哩哔哩点播)。 |
| 2026-12-12      | 已确定     | 项目所有者确认手动运行 [deploy.sh](../../deploy.sh) 拉取并部署 master，Actions 继续限定已验证提交。按用户要求，发布默认不因活动房间而取消，保留可选的空闲检查。[手动部署](../DEPLOYMENT_GUIDE.md#手动部署) · [部署保护测试](../../e2e/smoke/deploy-guards.sh) |
| 2026-12-12 | 已实施，待验收 | 房主主动选片才能发布，成员只报匹配。成员资格以服务端确认的入房请求为准，能播与跟随分开判定。接收端提交本机文件后即使房间确认中断也提示已保存。[逐项复验与剩余条件](../../research/2026-12-12-project-review/03-acceptance.md) · [性能对照](../PERFORMANCE.md#2026-12-12-工程复测结果) |
| 2026-12-12      | 依赖冻结已解除 | 项目所有者确认冻结依赖，按[工程执行稿](../../research/2026-12-12-project-review/01-engineering.md)做中等规模重构。六项架构调整、15 项修复、性能和新增测试分别验收。[产品候选](../../research/2026-12-12-project-review/02-product.md)待工程验收后讨论，暂不实施。                                                                        |
| 2026-12-12 | 已复测 | 重构前常规验证通过，额外复测发现误选文件公开、邀请遗漏、超时占座、退房重入、旧片占用和跟随偏差等问题。见[复现条件](../../research/2026-12-12-project-review/01-engineering.md)和[逐项复验](../../research/2026-12-12-project-review/03-acceptance.md#逐项复验)。 |
| 2026-12-12      | 已确定     | 用户确认后端打成一个文件，前后端共用一个容器，只带构建产物。保留服务器拉取代码并重新构建的方式，CI 不传镜像。[工作流](../../.github/workflows/deploy.yml) · [发布脚本](../../deploy.sh) · [部署](../DEPLOYMENT_GUIDE.md)                                                                                                                 |
| 2026-12-12      | 部分已取代 | 初稿允许裸 BV，第二版只接收链接。两版的手动识别已由粘贴后自动识别取代。保留房主确认，避免误粘贴打断放映。[讨论与证据](2026-12-12-video-sources.md) · [调研目录](../../research/README.md)                                                                                                                                                |
| 2026-12-12      | 已确定     | 用户要求哔哩哔哩、YouTube 共用粘贴入口，YouTube 密钥可选。未配置、无效或配额耗尽只提示选片的房主，按平台分别限流，保留当前影片和同步状态。[提案 0003（实施后补录）](../proposals/0003-youtube-sync.md) · [服务端回归](../../packages/server/src/__tests__/unit/sourceHandler.test.ts) · [双端回归](../../e2e/specs/online-video.spec.ts) |
| 2026-12-12      | 已确定     | 用户确认首页直接创建或加入，候场按链接自动识别，确认后全员加载。本地文件先在本机打开，分享单独确认。手机默认聊天，视频操作归属画面下方。[界面规范](../../DESIGN.md) · [选片回归](../../e2e/specs/online-video.spec.ts) · [手机回归](../../e2e/specs/mobile-layout.spec.ts)                                                               |
| 2026-12-12      | 待验证     | 以房主前后跳转、成员同步跟随为准。YouTube 已接入官方播放器，真实平台双端同步待验收。抖音样本能嵌入播放，尚缺可验证的外部控制与进度接口。[调研与复测](../../research/multi-video-sources/youtube-douyin/README.md) · [验收条件](../TESTING.md#youtube-点播)                                                                               |
| 2026-12-12      | 已确定     | 在线播放由房间内媒体版本、平台、视频和分集标识。快照重建和换址保留会话，重新选同一集仍开启新会话。[架构](../CURRENT_ARCHITECTURE.md) · [换址与移交测试](../../packages/client/src/features/player/playback/PlaybackController.test.ts)                                                                                                   |
| 2026-12-12      | 已确定     | 本地与哔哩哔哩共用播放快照。只接收视频链接，发送前去掉分享参数。识别后由房主确认，避免误粘贴中断放映。同一 URL 在不同端可能分别返回 206、403，因此只给故障端换址。[调研证据](../../research/multi-video-sources/bilibili/README.md) · [实现与边界](../CURRENT_ARCHITECTURE.md) · [实测入口](../TESTING.md)                               |
| 2026-12-11      | 部分已取代 | 手机首屏由 2026-12-12 的[界面规范](../../DESIGN.md)取代，大文件接收规则继续生效。原评审第 9 项发布流程排除。[决定与理由](2026-12-11-room-transfer.md)                                                                                                                                                                                    |
| 2026-12-11      | 待核实     | 用户手机点击接受即提示大小的具体原因、真机空间与后台限制。[现场所缺证据](2026-12-11-room-transfer.md)                                                                                                                                                                                                                                    |
| 2026-12-11 核对 | 已确定 | 含房主最多七人，每批可邀请一至两人。各批邀请独立，聊天保留历史卡片。见[文件分享协议](../COMMUNICATION_PROTOCOL.md#webrtc-文件)和[多人回归](../../e2e/specs/p2p.spec.ts)。 |
