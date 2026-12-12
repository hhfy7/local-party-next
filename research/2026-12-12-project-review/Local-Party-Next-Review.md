# Local Party Next · 项目深度审查与演进建议

## 01 · 结论与决策　让「一起看」这件事可信

**Local Party Next · 项目全景审查**　2026 年 12 月 12 日　[master · 88cf395](https://github.com/hhfy7/local-party-next/commit/88cf395d944d7dbd42dd320cdf1123c272b31419)

在四人测试房里，一名成员选错了文件，其他人立即能看到文件名。他接任房主并短暂断线后，重连就把误选的文件变成了全房目标。视频字节留在本机，房间却把本机选择当成了公开决定。这是我会先修的问题。

> **先让四个问题各自有确定答案。** 谁确认过这部片？谁收到了可操作的邀请？谁的设备真的能播？谁此刻愿意跟随？房间协议、播放器和界面应当给出相同的回答。

| 阅读路径 | 可据此作出的决定 |
|---|---|
| 02–05　复现与业务规则 | 收紧发布权限，消除超时占座、邀请丢失和旧文件占用 |
| 06–09　播放与体验 | 减少就绪误报、缓冲后意外掉队，决定首批产品改进 |
| 10–13　架构与工具 | 理清服务端职责、整合管理分支，安排升级和测试 |
| 14–20　验证与接手 | 建立性能基线、量化成败、新 Agent 接手路径 |

本次只做调查和隔离验证。所有设计均为建议。保留原工作区、用户文件与既有产品决定，未升级项目依赖，未部署。

## 02 · 研究范围　审查基线与已确认的业务约束

当前核验目标为 [远端 master](https://github.com/hhfy7/local-party-next/tree/88cf395d944d7dbd42dd320cdf1123c272b31419)。调查期间远端从 63de849 变为 88cf395，后者将前后端合为单容器。已重跑新版本。主工作区仍在 work@1747c48，本地 master 跟踪 origin/master，领先 work 六个提交。未把管理分支当成已上线能力。

### 哪些规则不能被「重构」悄悄改变

- 七人含房主。每次定向邀请一至两人，每批独立，最多两个发送槽。聊天满 100 条或清聊时保留活动分享卡。三个容量约束继续分别定义。
- 房主控全房。成员自主暂停、拖动、调速后可本地观看，主动追赶才返回。房主短暂断线有 5 秒保护，主动离开立即移交。空房保留 5 分钟。
- 本地先预览，完整 SHA-256 通过才能匹配或分享。分享需房主单独确认和接收方同意。业务服务器不接收视频字节，WebRTC 仅直连。
- 首页直接创建或加入，手机默认聊天，画面下方放视频动作。完整链接自动识别，房主确认后才让全房加载。YouTube 密钥可选，失败只影响选片者。哔哩哔哩只让故障端换址。保留本地、平台两类播放方式。按[既有决定](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/proposals/0003-youtube-sync.md)，抖音暂缓，等有可授权、可定位、可读进度的接口后再做双端测试。
- 服务端单文件、单容器，服务器拉源码构建。现有发布方式与已讨论的管理需求均属约束。

### 证据怎么读

| 标记 | 证据范围 |
|---|---|
| 浏览器实测 | 新版生产包、独立 Chromium 上下文与正常界面。延迟、禁存和断线等人为条件逐项列明 |
| 受控复现 | 真实模块配合替身、可控时钟或浏览器原语。不能外推发生率 |
| 静态判断 | 代码与路径推断，说明触发条件。旧版模块复现已比对新提交中相关文件无差异 |
| 提议 | 尚未实施。指标属于后续验收目标，没有声称已获得十倍提升 |

**核对依据**　[问题与历史](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/history/README.md) · [架构](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/CURRENT_ARCHITECTURE.md) · [通信协议](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/COMMUNICATION_PROTOCOL.md) · [设计](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/DESIGN.md) · [手机传片决定](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/history/2026-12-11-room-transfer.md) · [YouTube 提案](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/proposals/0003-youtube-sync.md)

P1 表示下一轮功能扩展之前优先解决的正确性、隐私或可用性问题。P2 表示边界可靠性和体验改进。该分级是本次审查判断。

## 03 · P1 · 文件与权限　误选文件不应变成房间选片

**浏览器实测 · 四个独立会话**　在仓库视频内追加合法的 MP4 free box，制作摘要不同的测试副本，取名「私人-测试.mp4」。未使用真实私人文件。

| 操作 | 实际观察 |
|---|---|
| A 选甲，B 误选乙，C 没有文件 | A 和 C 的成员卡标题均出现「视频不匹配 · 私人-测试.mp4 · 00:30」 |
| D 后加入，再退出 | D 获取同样的标题。问题同时存在于实时广播和入房快照 |
| A 主动离开，B 接任 | C 看见「等待房主选片」，但成员栏已经把 B 标为「已选片」 |
| 断开 B 的 WebSocket，原页重连 | B 没有再次选择，C 却收到乙的文件名和「打开同一文件，或等房主分享」 |

### 一个事件承担了两种权限

[PlaybackController 173–221](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.ts#L173-L221) 在身份建立、连接变化或时长变化时上报文件。[同步处理 60–102](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/socket/handlers/syncHandler.ts#L60-L102) 按**收到时的角色**解释。普通成员上报会将文件名、大小、完整哈希和时长写入公开 User。变成房主后同样的上报能改变媒体。文件名确实出现在界面，其他字段可从广播结构核实。没有证据表明视频内容被自动分享。

### 最小可行改法

1. **成员只报告匹配。** 房主目标身份已到本机，直接在浏览器比对大小和完整哈希。发出带场次、版本的匹配与解码状态。若仍需服务端核对，摘要仅留私有状态。房主明确选定的目标名称可保留。
2. **发布必须来自房主选片意图。** 文件选择开始时记录身份与版本，算完再次检查。成员变成房主不能继承旧选择。重连只恢复同一已发布目标。若接任时无匹配，显示「选为房间影片」，等待明确操作。普通房主首次选本地片仍按当前入口完成。
3. **验收两种顺序。** 先算完再移交，以及计算途中移交。旧选择均不得发布。实时消息、迟到快照和日志不出现非目标文件名或摘要。正确匹配者接任仍保留字幕与暂停位置。

[房主移交 55–76](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/state/roomMembership.ts#L55-L76) · [入房快照 286–301](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/socket/handlers/authHandler.ts#L286-L301) · [卡片标题 106–110](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/UserItem.tsx#L106-L110) · [现有多人测试](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/multiplayer.spec.ts)

## 04 · P1 · 入房与邀请　入房、退房和邀请的三个时序问题

**同一接收端的两次邀请。** 左侧是延迟加载房间脚本时的首邀，右侧是取消后重发。对照图见 PDF 第 4 页。两个视图都是收到邀请的人所见。

### 01　慢网入房缺失操作入口

在首页输入邀请链接加入，暂缓 RoomPage 分块响应。房主看见新成员就分享，待房主出现取消按钮后再放行。接收者读到「等待回应」，接受按钮计数为 0。重发立刻出现「接受 / 拒绝」。消息已进入全局状态，而一次性的邀请只在组件挂载后监听。

**处理与验收**　让连接层保存发给本人的有效邀请，页面只认领一次。按场次、连接、媒体版本和 transferId 去重。迟挂载、重复事件、清聊、取消和先换片后挂载都应覆盖。不要仅凭一条可见的历史消息赋予接收资格。

[懒加载](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/App.tsx#L9-L11) · [邀请发送](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/socket/handlers/p2pHandler.ts#L149-L162) · [监听](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/useP2PManager.ts#L83-L166) · [卡片](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/ShareCard.tsx#L71-L83)

### 02　首页提示超时，后台仍占一席

在 WebSocket 升级完成后，把访客两条入房下行消息各延迟 8.45 秒。请求在 8 秒超时。回包抵达后访客仍在首页，显示「连接超时，请重新尝试」。房主列表仍有此人，访客最近房间已写入。

**处理与验收**　让成功回执携带权威快照，只在当前请求生效时原子提交。服务端对超时后已分配席位做有界回收，补偿离开必须匹配原请求与场次。测试迟到回包在第二次成功之后到达、用户返回首页、重连和七人满房，不能误退新房间。

[8 秒期限](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/roomRequests.ts#L13-L74) · [无条件存快照](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/stores/useAppStore.ts#L86-L108) · [首页导航](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/RoomEntry.tsx#L74-L99)

### 03　点一次离开，却又自动加入

生产包未额外加延迟。房主和从首页加入的成员各离开两次，四次都是 leave_room → join_room → room_joined → leave_room。对方收到离开、加入、再离开。最终席位正确，中间状态会干扰成员提示和诊断计数。[离开](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/pages/RoomPage.tsx#L272-L282) 清空用户时，[自动加入](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/useRoomLogic.ts#L81-L98) 仍能排队。先标记退出意图，再清状态，队列执行时复查。每次退出只允许一次离开，意外断线仍需恢复。

## 05 · P1 · 直传与存储　换片时，上一部影片去了哪里？

### 房主换片和成员换片的结果不同

**浏览器实测**　生产包、真实 DataChannel、390 × 844 触摸视口。使用仓库小片追加 MP4 free box，132 MiB 接收并完成验证。下表由接收页读取 OPFS 目录、Web Locks 与界面状态。

| 阶段 | 暂存字节 | 锁 | 保存入口 |
|---|---:|---:|---|
| A 传完 | 138,412,032 | 1 | 有 |
| 房主换 B | 138,412,032 | 1 | 无 |
| 成员也改选 B | 0 | 0 | 无 |

复测时可见旧卡显示完成，舞台已经要求 B。观察到旧 Blob 仍挂在隐藏播放器上。没有证据显示每次都会无限累积，但连续两部大文件可能要同时容纳 A 和 B。旧测试最后是**成员自己选片**，覆盖不到中间状态。

**建议**　把用户主动打开的文件、可清理临时副本、用户指定的保存文件分开。切换不匹配版本时取消旧播放，释放已闲置的临时资源。若仍希望保留副本，在完成卡上给「另存 / 释放」和明确占用。空间紧张时先提供选择。导出途中继续持有引用。绝不自动清理用户目标文件。

### 文件已保存，房间却提示传输失败

**受控复现**　用真实 OPFS 句柄模拟系统选择器返回值，注入 3 B 完整载荷和断线。哈希正确，写入器关闭后目标已更新，房间尚未回执，随后卡片失败、播放器未交付。哈希失败保留原文件的保护仍有效。

将「已保存到设备」「房间确认」「交给播放器」分列。提交后断线提示“已保存到本机，房间未确认”，允许直接打开本机文件。覆盖慢关闭、取消、超时、换片、校验失败，禁止建议盲目覆盖重试。

[页面切换](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/pages/RoomPage.tsx#L180-L190) · [隐藏旧片](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/VideoStage.tsx#L143-L145) · [退役逻辑](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/useFileHandler.ts#L104-L118) · [接收提交](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/FileReceiver.ts#L212-L231) · [终态处理](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/TransferSession.ts#L423-L480) · [测试缺口](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L371-L372)

**手机现场仍待核实**　此前的“刚点接收就报大小问题”缺少两端版本、文件字节数、首片与错误原文。不能据此归因于旧片占用。先记录故障在存储准备、建连还是写入，再区分 0 B 与非零进度。

## 06 · P1 · 播放正确性　「2/2 就绪」到底保证了什么？

**浏览器实测**　两个人有同一文件。房主继续播放，成员暂停后，明细正确显示「本地观看」，汇总仍为「2/2 就绪」。这符合现有文件匹配定义，但房主无法从汇总判断对方是否正在跟随。

**受控复现**　三人同文件，首位成员的媒体只有元数据，随后模拟解码错误 3。实际控制器没有撤销匹配，服务端移交优先选中了故障成员，另一位正常成员仍在房内。当前规则把内容相同当成可接任依据，错误处理只对在线原生流撤销就绪。

| 独立事实 | 推荐判定 | 决定什么 |
|---|---|---|
| 文件是否匹配 | 完整哈希与大小相同 | 判重、可否分享、是否需要同片 |
| 设备能否播放 | 原生首帧，YouTube 实际起播且时长有效。错误撤销 | 播放提示、移交时优先健康成员 |
| 成员是否跟随 | 跟随、本地、等待手动、缓冲、离线 | 是否应用房主命令，显示下一步 |

**下一版**　房主看到「2 人已匹配 · 1 人本地观看」，成员看到「本地观看 · 追赶房主」。禁止凭推测显示“同步中”。健康候选优先，无健康者按既定移交顺序选房主并给恢复入口。房主解码失败应冻结房间进度，保留字幕与文件。不得强行替主动脱离者继续播放。

[就绪定义](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/shared/src/types.ts#L135-L143) · [本地错误分支](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.ts#L373-L377) · [成员状态](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/UserItem.tsx#L12-L56) · [移交逻辑](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/state/roomMembership.ts#L55-L76)

## 07 · 播放边界 · 受控复现　一次短缓冲为何会让成员掉队

### P1　YouTube 控制器把停顿误判成自主跳转

真实 YouTubePlayback 控制器，替身时钟与 IFrame 播放器。成员以 1× 跟随，在 0 秒进入缓冲，按 250 ms 采样，媒体时间不前进。恢复后房主跳到 45 秒。每组从相同初始状态开始。

| 停顿样本 | 后续房主跳转结果 |
|---|---|
| 500 ms | 跟至 45 秒 |
| 750、1,000、1,250、1,500 ms | 自动切至本地观看，停在 0 秒 |
| 1,750、3,000 ms | 恢复跟随至 45 秒 |

[采样逻辑 362–402](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/youtube/YouTubePlayback.ts#L362-L402) 只主动修正超过 1.5 秒的缓冲偏差，但超过 0.65 秒已经可能被判成用户跳转。恢复第一帧应先识别时钟是否停过，缺乏主动操作证据时保持跟随。测试两个阈值两侧、不同倍速、缓冲中真拖动、后台恢复和广告。不能简单扩大脱离阈值，避免吞掉真实操作。

### P2　地址拿到了，媒体还在无限等待

[StreamRecovery 93–120](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/StreamRecovery.ts#L93-L120) 中 12 秒只管取址确认。替换 src 后只给 stalled，不给元数据或 error。推进虚拟时间 120 秒，界面仍在获取，手动调用重试也没有第二次请求。[等待界面](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/VideoPlayer.tsx#L229-L248) 只在失败后显示重试。建议按进展计时，独立报告取址、媒体首帧、恢复。换片或重试应使旧回调过期。仅处理出错端。

### P2　字幕有一句能播，不等于导入成功

在两条 SRT 里把第二条箭头两侧改为各两个空格。系统 Chromium 156 的原生轨只解析第一句，单空格对照为两句。[转换与校验](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/subtitle.ts#L39-L88) 匹配单个空白，校验只要求存在 cue。按时间行接受可变水平空白，比较候选与可解析条数，部分失败保留旧轨并给出行号。两端统一按 UTF-8 字节计 500 KB。补 BOM、换行、混合有效与损坏片段。

**证据边界**　以上为注入条件或替身下的确定性结果。真实 YouTube 双端、设备解码失败率和 CDN 长期表现仍待验收。

## 08 · 产品设计 · 视觉与交互　把下一步放在问题出现的地方

### 保留这间放映室的识别度

日场暖白、夜场炭黑、三色胶片标记、衬线标题和一张静帧，已经有辨识度。保留首页直接进入。当前界面里同一份邀请在舞台、标签、卡片上出现，真正的决定只在卡片完成。建议按状态改变主次。

- 未收到邀请时，主按钮「打开同一文件」。收到邀请后突出「查看邀请 · 文件大小」，同片打开退为次操作。接受与拒绝仍只出现在原卡。
- 传输中把“正在接收”与“正在保存到设备”分开。失败后提供一个可行下一步。0 B 准备失败给存储选择，连接失败给重试或自行打开，校验失败提示重新分享。
- 只在需要人做决定时增强视觉权重。身份完成、首帧、分享结束各自更新已有位置，缓冲期间不重复弹通知。极短屏优先让用户返回正在处理的卡片。

### 两个动作细节

**同点重发**　生产包里首邀被拒后，在同一时间点再次分享。点击合并标记，焦点仍落在首张已拒卡。[ShareMarkers 38–66](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/ShareMarkers.tsx#L38-L66) 在 24 px 内聚合后取首张。优先本人可操作项，再选最新活动项，最后才取历史。键盘焦点与读屏播报应落在同一卡片，保持播放位置。

**动效**　复测减少动态效果时收起侧栏，100 ms 时活动动画数为 0。保留首帧揭幕和短位移动画。真正需要测的是点击到有效反馈、侧栏切换期间掉帧和焦点恢复，避免为了“丝滑”延后操作。

### 可访问性专项

axe-core 4.14.1 在 8 个状态扫描。两种首页未报问题。手机品牌 div 的 aria-label、成员人数标签、可见「换片」和读屏「更换视频」存在告警。重复分享卡共用一个区域名，候场缺一级标题。优先让可见文字包含在可访问名称中，人数用描述补充，历史卡能按接收人与时间区分。还需人工读屏验证。

[品牌](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/components/ui/CinemaUI.tsx#L3-L17) · [标签](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/RoomPanel.tsx#L53-L72) · [换片](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/VideoActions.tsx#L82-L105) · [现有体验约束](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/DESIGN.md)

## 09 · 竞品与机会　朋友一进房，就知道怎样一起看

查阅八个产品的官方说明、开发者商店页或项目 README。下表用于比较公开功能与交互取舍，未对竞品做实机跑分。点击产品名可回看一手资料。

| 产品 | 公开资料里的做法 | 对 Local Party 的意义 |
|---|---|---|
| [Syncplay](https://syncplay.pl/guide/client/) | 受控房间、准备意愿、自动播放、共享队列 | 区分可播放和跟随意愿，保留房主最终决定 |
| [Watch2Gether](https://community.w2g.tv/t/how-to-use-watch2gether/736) | 聊天推荐与播放列表 | 把房主预览放在已经发出的片源消息旁 |
| [TheClearSky / watch-together](https://github.com/TheClearSky/watch-together/blob/main/README.md#features) | 本地副本、文件直传、系统分享与二维码 | 直传已有同类产品。重点比较邀请与故障恢复的操作数 |
| [WatchParty](https://github.com/howardchung/watchparty/blob/master/README.md#description) | 支持 HLS 和可选浏览器转换 | 先给设备可播反馈。转码会牵动能耗、画质和文件身份 |
| [Teleparty](https://chromewebstore.google.com/detail/netflix-party-is-now-tele/oocalimimngaihdkbihfgmpkcpnmlaoa?hl=en) | 浏览器扩展同步，版本记录涉及广告和平台变化 | 一个嵌入演示不足以决定接入，先测广告、时钟、跳转 |
| [Rave](https://rave.io/faq) | Drive / Photos 路径要上传和等待处理，支持语音 | 强化同片免传、大文件可等待，避免承诺全网秒开 |
| [Jellyfin](https://jellyfin.org/posts/jellyfin-10-6-0/) | 自托管媒体服务，同用户多设备同步 | 本项目同一浏览器身份会接管连接。第二标签页应先说明影响 |
| [SyncWatch](https://github.com/xuange6610/SyncWatch/blob/main/README.md) | 自托管媒体库、语音、屏幕共享 | 扩大媒体基础设施会增加维护成本，暂缓引入 |

### 三个可以小规模试验的功能

1. **开场检查。** 已匹配、待点击、正在接收、本地观看分别计数。只在有例外时展开名单和动作。房主可随时开播。比较入房至双端同播的时间和纠错次数。
2. **从聊天预览。** 只有已发送、整条为白名单视频链接的消息才出现入口，仅房主点击后请求解析。仍需确认后换片。普通聊天粘贴产生零平台请求，不引入队列或新 Socket 事件。
3. **把邀请递给身边的人。** 复用现有邀请，补[系统分享](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share)与本机生成的二维码。短效链接先生成，再由用户点分享。过期即失效，取消不影响复制，二维码不交给第三方。

## 10 · 目标架构　只让一个地方决定房间发生了什么

**建议保留技术栈。** 单版本、七人房和个人维护成本决定了收益最高的是收拢业务决定。继续用 React、Vite、Zustand、Socket.IO、Node 单进程、原生媒体与 WebRTC。既有 revision、sequence、渐进 SHA-256、按接收端背压和按故障端换址都值得保留。

### 每类状态只有一个决定者

| 状态 | 谁决定 | 哪些信息可以跨边界 |
|---|---|---|
| 进入与离开 | 服务端成员逻辑 | 场次 ID、当场成员 ID、当前连接、请求 ID。恢复凭据只回本人 |
| 房间选片与播放 | 房主明确的选择，服务端核对身份与版本 | 当前目标、媒体版本、序号、基准时间和状态。不广播误选片 |
| 设备能否播放与跟随 | 每个播放器 | 可播、失败、等待、主动脱离。设备个人进度与原始错误留在本机 |
| 直传与交付 | 房间管资格、排队和终态，两端管存储 | 卡片状态与必要信令。高频进度不入全局 store 或数据库 |
| 诊断与历史 | 独立记录器 | 最少分类事件，回放诊断不能修改房间事实 |

**请求与下行**　保留 Socket.IO 的顺序、确认及重连能力。[官方交付语义](https://socket.io/docs/v4/delivery-guarantees/) 对已到达事件保证顺序，默认最多一次。给入房、明确换片、传输结束等少数动作关联操作号。重入下发足以恢复界面的快照。心跳只保留最新值，避免全局重试、持久化消息总线或为每次播控写库。

### 从三处拆，不按文件长度拆

- [RoomPage 465 行](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/pages/RoomPage.tsx) 只做布局与角色入口。把本地资源、发布意图、换片确认与释放放在同一会话对象。弹窗、标签和焦点仍归页面。
- [TransferSession 483 行](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/TransferSession.ts) 优先拆出可单测的状态转换。文件与通道读写仍由发送器和接收器持有。为排队、关闭文件、等待回执定义互斥状态与清理责任。
- [authHandler 422 行](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/socket/handlers/authHandler.ts) 先分开认证判断、席位提交与快照投影。Socket 层只解析、调用和回执。[shared](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/shared/src/types.ts) 以返回公共 DTO 的函数隔绝私有字段。先写回归测试，再移动边界。

**构建体积**　当前首页入口、房间、YouTube 脚本 gzip 后分别为 108.96、40.89、4.30 kB。保留按路由与平台拆包。交互测试以慢加载可操作为准。

不引入第二套全局状态、微服务、Redis 或全量事件溯源。单机房间容量、故障恢复要求或明确的多实例需求变化后再评估。

## 11 · 历史需求与集成　管理后台有实现，主线仍未提供

[管理分支 1398394](https://github.com/hhfy7/local-party-next/tree/1398394951f6d27dfa382a72ffbebdfa97f3d84b) 与当前主线的共同祖先是 1747c48。主线独有 6 个提交，管理分支独有 9 个。双方都动过的路径有 34 个，这个数字不能当作 Git 冲突数。主线 [提案目录](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/proposals/README.md) 仍把 0001 标作讨论中。

### 哪些已经讨论过

按管理分支 [0001 后续确认](https://github.com/hhfy7/local-party-next/blob/1398394951f6d27dfa382a72ffbebdfa97f3d84b/docs/proposals/0001-local-admin-and-sqlite.md#L7-L18) 和 [0002 播放诊断](https://github.com/hhfy7/local-party-next/blob/1398394951f6d27dfa382a72ffbebdfa97f3d84b/docs/proposals/0002-admin-playback.md)，同一前端内有单独管理入口、固定管理口令、实时看板与房间记录、按场次强制关房。首版不做全站功能开关和配置页。房主及成员自动上报必要诊断，实时显示昵称，历史使用当场代号。SQLite 留存关键事件，重启结束原房间。公网开放管理端不在这次确认范围。

### 建议分三次整合

1. **先隔离场次。** 普通邀请目前只复制房号路径，缓存昵称会尝试自动进入。同号复用时旧邀请存在进入新无密码场次的可能。区分手输房号与带场次的邀请。恢复凭据、最近房间和文件句柄按场次存放，旧标签页不得清除新记录。旧数据只读兼容迁移需按实际数据决定，涉及丢失先确认。[现成回归](https://github.com/hhfy7/local-party-next/blob/1398394951f6d27dfa382a72ffbebdfa97f3d84b/packages/server/src/__tests__/unit/admin.test.ts#L394-L428)
2. **再接 SQLite 与关房。** 单容器外独立可写目录，明确备份、一致性恢复及版本检查。建房和强制关房意图提交失败则不执行。诊断写入失败不打断已有观影。模拟队列写失败填满 1,024 条后，观察到任务中间态留下，failed 终态被舍弃。按任务合并中间态，预留终态与关房空间，补实际满盘、断电和重放测试。[记录队列](https://github.com/hhfy7/local-party-next/blob/1398394951f6d27dfa382a72ffbebdfa97f3d84b/packages/server/src/admin/journal.ts#L103-L123)
3. **最后接看板和平台诊断。** 分支 [screening](https://github.com/hhfy7/local-party-next/blob/1398394951f6d27dfa382a72ffbebdfa97f3d84b/packages/server/src/admin/screening.ts#L153-L220) 和 [数据库](https://github.com/hhfy7/local-party-next/blob/1398394951f6d27dfa382a72ffbebdfa97f3d84b/packages/server/src/admin/database.ts#L149-L150) 有 B 站专用假设。分开候选解析和当前放映。YouTube 配额不能计入 B 站故障。增加生产深链 /local-party/admin，沿用主线 Express 单文件入口。核对分支工作线程和数据库代码在无 node_modules 的镜像中实际可运行。

**隐私验收**　历史不收姓名、原始房号、IP、文件名、哈希、原始错误、聊天、字幕、地址和凭据。告知覆盖自动入房。分支[已实现](https://github.com/hhfy7/local-party-next/blob/1398394951f6d27dfa382a72ffbebdfa97f3d84b/packages/server/src/admin/database.ts#L24-L31)场次明细 7 天、关房操作 30 天的清理。主线尚无此策略。

## 12 · 依赖 · 风险和修复　五条公告，集中在三条依赖链

**2026-12-12 锁文件审计**　pnpm 10.34.9。全量结果为严重 1、高危 3、低危 1。仅生产依赖结果为高危 1，已包含在前者中。严重等级来自公告，实际影响还取决于平台与打包结果。

| 位置与公告 | 已锁定 | 有依据的候选路径 |
|---|---|---|
| socket.io-client → engine.io-client → [ws](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) | 6.6.8 → 8.21.3 | [6.6.9](https://registry.npmjs.org/engine.io-client/6.6.9) 允许 ws ^8.23.0，可解析至 8.23.2。保持 Socket.IO 双端 4.8.4 |
| ESLint → cross-spawn，Windows 上的三项公告 [一](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) [二](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) [三](https://github.com/advisories/GHSA-w3gc-668g-rf8f) | 7.0.6 | 三项均修复至少要 7.1.1。优先验证同主版本 7.1.2 |
| ESLint 工具链 → [minimatch](https://github.com/advisories/GHSA-3924-r96c-gp9w) | 11.0.9 | 11.0.10 起修复，候选 11.0.12 |

### 为什么要先查生产可达性

- [锁文件](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/pnpm-lock.yaml#L3135-L3147) 有两份 ws。生产服务端 app.cjs 实查打入 8.23.0。客户端 Node 路径关联的旧 ws 触发审计，浏览器入口映射至原生 WebSocket。因此一条生产审计告警不能直接证明线上服务端运行着旧库。
- 严重项是 Windows 开发工具链的公告。Linux 容器里不运行 ESLint。开发者和自动化仍应处理。升级 ESLint 也应核对实际解析结果。
- [Socket.IO Client](https://registry.npmjs.org/socket.io-client/4.8.4) 允许 engine.io-client ~6.6.1，[ESLint](https://registry.npmjs.org/eslint/10.15.0) 允许 cross-spawn ^7.0.6 与 minimatch ^11.0.5。先定向刷新依赖解析，不需先强制跨主版本覆盖。

### 第一批改动的验收标准

只审核相关锁文件差异。对三个包执行递归 why，确认不再解析到受影响版本。按锁重装后重跑两种审计、完整验证、生产 WebSocket 重连与单容器冒烟。记录复查日期与新公告。若上游仍受限，才考虑附移除条件的窄范围覆盖。

**本轮没有改动锁文件。** 以上候选已核对 npm 元数据与父包范围，未安装到项目或完成升级回归。

## 13 · 依赖 · 升级顺序　按回归风险分批升级

去重后有 40 个非工作区直接包，生产 13、开发 27。[npm Registry](https://registry.npmjs.org/) 查询时其中 13 个与 latest 不同。@types/node 的 latest 为 26.6.12，这里只列适合 Node 24 的候选。下表给出锁定版本和候选，优先级按收益与回归成本排列。

| 批次 | 当前 → 候选 | 验证重点 |
|---|---|---|
| 运行环境 | Node 24.22.3 → [24.24.0](https://nodejs.org/en/blog/release/v24.24.0)，@types/node 24.19.4 → 24.19.5 | 同步 .nvmrc 与 [镜像摘要](https://hub.docker.com/v2/repositories/library/node/tags/24.24.0-alpine)，保留 node24 打包目标，复测单文件 |
| 包管理 | pnpm 10.34.9 → [10.34.10](https://github.com/pnpm/pnpm/releases/tag/v10.34.10) | 干净安装、离线复现、锁文件最小差异 |
| 前端补丁 | react-router 8.5.3 → 8.5.4，react-error-boundary 6.1.6 → 6.1.7 | 邀请、子路径、重连和错误恢复 |
| 构建 | Vite 8.4.0 → 8.4.2，plugin-react 6.3.0 → 6.3.1 | 实际构建分块、哈希 Worker、生产懒加载 |
| 浏览器测试 | Playwright 1.65.1 → 1.66.0，jsdom 31.0.1 → 31.2.0 | 分开升级，记录浏览器版本变化，重跑解码、P2P、OPFS 和焦点 |
| 静态检查 | ESLint 10.15.0 → 10.17.0，typescript-eslint 8.74.0 → 8.75.0，globals 17.14.0 → 17.15.0 | 重新跑 lint，避免顺带大规模格式化 |
| 排版 | Prettier 3.10.1 → 3.10.2，eslint-config-prettier 10.1.8 → 10.2.0 | 低优先，单独评估规则差异 |
| 暂缓 | TypeScript 6.0.3 → 7.0.2 | [typescript-eslint 8.75.0](https://registry.npmjs.org/typescript-eslint/8.75.0) 的 peer 要求低于 6.1，先维持 6.0.3 |

**继续保留**　React / DOM 19.3.1、Zustand 5.1.0、Socket.IO 双端 4.8.4、hash-wasm 4.13.0、Tailwind 4.3.5、Express 5.3.0、Vitest 5.1.2、esbuild 0.28.2 均与当次 latest 一致。当前 Express 已负责静态文件、缓存和深链，保留它有明确价值。

**避免混升**　pnpm 12.29.0 另评，[v11 起构建脚本授权变化](https://github.com/pnpm/pnpm/releases/tag/v11.0.0) 会影响现有 onlyBuiltDependencies。Node 26 可先做旁路验证，[Corepack 分发变化](https://github.com/nodejs/corepack) 需要同步安装说明。四个 v4 [CI Action](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/.github/workflows/deploy.yml#L18-L42) 声明 Node 20，跟踪[迁移说明](https://github.blog/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/)，分批核对 runner 要求和可信提交。

## 14 · 实测记录 · 测试盲区　通过完整验证，仍有漏检路径

**复现环境**　Linux，Node 24.22.3，pnpm 10.34.9，Playwright 1.65.1 与项目固定 Chromium 159.0.8154.6。独立克隆 master，按锁安装，生产冒烟校验完整哈希与 clean 标记。所有房间与视频均为测试数据。

| 验证 | 结果与范围 |
|---|---|
| pnpm verify | 退出 0。链接、ESLint、类型检查、服务端 104 与客户端 141 个单测通过 |
| Chromium 常规回归 | 52/52 通过，含平台受控响应、移动视口、多成员、时间轴、字幕和聊天。Vite 日志出现连接重置，未引起用例失败 |
| P2P 分组 | 15/15 通过，含真实 DataChannel、128–516 MiB、排队、导出与边界夹具。另有大文件专项见下一页 |
| 生产与 Docker | 构建与生产冒烟通过。新单容器以临时挂载环境 CA 的方式构建，未关闭 TLS 校验。镜像冒烟通过，验证健康、排空恢复、非 root、静态资源、入房与刷新 |
| UI 复核 | pnpm review:cinema 完成 14 张截图。另对邀请、超时和重连做生产包独立复测 |
| 在线播放 | 真实 B 站 BV1B7411m7LV 双端 1080p，未缓冲区跳转后均获 206 并恢复，单次采样 485.174 / 485.149 秒。YouTube 仅受控替身与无密钥路径 |

### 独立执行两个包的 Vitest V8 覆盖率

| 范围 | 语句 | 分支 | 函数 | 行 | 70% 配置 |
|---|---:|---:|---:|---:|---|
| 服务端 | 78.86% | 77.92% | 74.14% | 82.30% | 通过 |
| 客户端 | 44.16% | 39.99% | 34.17% | 46.15% | 失败 |

[verify](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/package.json) 和 [CI](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/.github/workflows/deploy.yml) 未执行该阈值。单测统计不含 E2E，RoomPage、useP2PManager、服务端 app 记录 0% 单测行覆盖，浏览器和容器依然覆盖了部分路径。YouTubePlayback 单测行覆盖 93.9%，仍漏掉短缓冲窗口。

先让新增领域逻辑必须覆盖成功、过期、取消、断线及错误恢复。全量覆盖率先记录趋势，再按模块逐步兑现现有阈值。别用空渲染、扩大排除范围或删除失败配置换数字。

## 15 · 性能实测 · 用户等了多久　首帧和真正可分享差了几秒

**生产包五轮中位数，单位毫秒。** 运行 [perf:room](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/benchmarks/room-performance.mjs)，AMD EPYC 9V74，1440 × 900，CDP CPU 4 倍降速。文件按固定顺序使用测试 MP4 扩大 free box。首帧取 loadeddata，完整验证取界面控件可用，包含少量轮询等待。

| 文件 | 元数据 | 首帧 | 首帧范围 | 完整验证 |
|---|---:|---:|---:|---:|
| 987,616 B 原片 | 137 | 137 | 131–173 | 211 |
| 128 MiB | 87 | 136 | 87–213 | 944 |
| 132 MiB | 88 | 240 | 62–266 | 935 |
| 256 MiB | 169 | 293 | 161–362 | 1,547 |
| 512 MiB | 90 | 218 | 151–360 | 3,044 |

**最值得做的体验改进**　512 MiB 时，用户已看到画面，验证仍需约几秒。保留即时预览与完整哈希。把原有验证进度配上“本机可预览，验证后可分享”，完成后在同一位置开放操作。样本只测 I/O 与校验，文件越大首帧未必越慢，无法推断高分辨率解码速度。

### 交互与同步

- 每轮 100 条历史、1 个输入框。输入十个字符未重新格式化日期，脚本时间中位数 13 ms，5 轮共 1 个输入长任务。侧栏帧间隔 P95 均 17 ms，最长一次 83 ms，页面未捕获异常为 0。
- 稳态偏差 P95 在 1、1.25、1.75、2 倍速分别为 42、1、16、23 ms。测试先等待进入 250 ms 内，再取 5、5、20、5 个样本。不能当成开播或跨网延迟。新增「到首次共同播放」「跳转后回到目标范围」并分开记录。
- 房主上行延迟的对照实验见下一页。分开报告同机稳态和受限条件，两者对产品的意义不同。

### 大文件专项

同机 Chromium 普通临时配置，1 GiB 与 4 GiB 加 1 字节均通过。用例各耗时 57.2 秒、约 3.2 分钟，含校验与成员换片回收。接收页每秒采样的 backingStorageSize 峰值分别约 46.1、60.1 MiB，不代表浏览器总内存。

[发送窗口](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/FileSender.ts#L79-L100) 4 MiB，[确认节拍](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/TransferSession.ts#L352-L374) 150 ms，满窗连续发送理想量级约 26.7 MiB/s。建议对照试验“每写满 1–2 MiB 或 150 ms 先到即确认”，界面另行节流。保留接收背压和 512 KiB 发送队列，双路吞吐、内存、聊天和解码都要测。

## 16 · 受控网络 · 播放同步　房主上行慢 150 毫秒，会发生什么？

**浏览器实测**　生产包，两个独立 Chromium 会话打开同一片。双方暂停在第 2 秒。待 Socket.IO 升级为 WebSocket 后，从播放开始只对房主发往服务端的帧追加延迟。成员侧与下行均保留同机网络。两组顺序互换，每个条件新建两个房间。

| 倍速与上行附加延迟 | 第 1 场中位数 | 第 2 场中位数 | 合并中位数 | 超过 250 ms |
|---|---:|---:|---:|---:|
| 1×　0 ms | 20.5 | 5 | 11 | 0 / 32 |
| 1×　150 ms | 160 | 144 | 155.5 | 0 / 32 |
| 2×　0 ms | 21.5 | 14 | 18 | 0 / 32 |
| 2×　150 ms | 347.5 | 294 | **312** | **32 / 32** |

单位为毫秒，计算房主媒体时间减成员媒体时间。成员开播后每 400 ms 并发读两页，各 16 次，未等待收敛。读取时间相差最多 13 ms。2× 加延迟组范围 273–366 ms。32 个时间点来自两次会话，不能当成 32 场独立试验。

### 现有校正为何没能消除它

[房主上报后](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/state/media.ts#L37-L55)，服务端以收到时刻为起点，把房主发送时的位置作为当前值。[成员推算](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/syncPolicy.ts#L10-L36) 加入自身网络耗时估计。房主上行已经走过的时间丢了。150 ms × 2 正好对应约 300 ms 的媒体差距。即使成员完美跟随这个目标，仍然跟不上房主屏幕。

### 先把测试写进协议，再决定补偿算法

1. 先测房主单向、成员单向、对称、抖动与恢复。入场和跳转从发出动作起计，分别记录开播、首次进入目标、连续保持 5 秒和硬跳次数。把没有收敛的样本单列。
2. 将房主采样时刻与发送时刻绑定。优先用带有效期、附带误差范围的时钟估计。比较无补偿、房主半程 RTT、带置信区间的外推。单向延迟仅凭 RTT 无法精确还原，时钟跳变或后台唤醒后重估。
3. 仅推进连续播放。暂停、缓冲、换片、主动脱离和房主移交都应作废旧估计。以各组偏差、跳转频率、音调和用户主动追赶次数一起决策。不要把成员拉向未经确认的时间。

**建议的首道门槛**　既有同机断言继续通过，新增受限组稳态 P95 以 250 ms 为目标。每种条件先增至十场，公布原始样本与失败场数。当前数据只证明存在可重复的偏差。

## 17 · 跨浏览器与负载　在播放、聊天和传输同时发生时

**生产构建**　[perf:combined](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/benchmarks/combined-load.mjs) 用 FFmpeg 生成 12 秒 H.264、30 fps，再以 free box 扩至目标大小。房主循环播放，同时传给 390 × 844 页面，发送十条聊天、切主题和侧栏。下表为每种环境各一轮。

| 分辨率 / 体积 | 首帧 / 验证 | 传输确认 | 有效速率 | 聊天 P95 |
|---|---:|---:|---:|---:|
| 1080p / 132 MiB | 85 / 951 ms | 5.46 s | 24.2 MiB/s | 79 ms |
| 4K / 516 MiB | 72 / 4,049 ms | 22.21 s | 23.2 MiB/s | 87 ms |
| 4K / 132 MiB 受限 | 485 / 1,057 ms | 185.93 s | 0.7 MiB/s | 289 ms |

**受限条件**　两个页面施加 CDP 四倍 CPU 降速和网络模拟，延迟 80 ms，上下行 2 / 5 MiB/s。未对 UDP 单独整形。受限组与其他浏览器检查有时间重叠。结果不可外推至公网。

前三组均完整交付且成员换片清空暂存。房主视频丢帧依次为 2/258、3/767、99/5,594。受限组有 24 个长任务和 173 个超过 25 ms 的画面回调间隔。只看 rAF 的 P95 均为 17 ms，会漏掉这些停顿。

**4K / 516 MiB 受限**　[420 秒完成断言](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/benchmarks/combined-load.mjs#L219-L222)超时，整项退出 1。最后一次进度采样约 353.2 MiB，超时仍在接收。未观察到完成或中断。应分别记录总耗时与[连续无进展 60 秒](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/TransferSession.ts#L348-L350)，后者才触发产品超时。

**补充对照**　另用 12 MiB 同片，暂停播放，普通和四倍 CPU 设置下分别开关网络模拟，每组两轮。从点接受到卡片完成，关闭时 0.88–2.96 秒，开启时 10.80–19.97 秒。先分离链路和 CPU 再调分片。

### 同片观看是关键的恢复入口

- **Firefox 159**　两个 Linux 会话。生产包建房、聊天、964.5 KiB MP4 直传通过。房主跳至第 5 秒播放，两页均为 1920 × 1080 且在播放，单次采样 6.013 / 6.041 秒。
- **WebKit 27.2**　Linux WPE，临时媒体运行库。建房、聊天、解码正常。复测 45 秒直连超时。移除项目协议的同页双端原生对照仍超时，仅有 mDNS 主机候选。改为成员自行打开同片后，跳转和跟随恢复。未证实是项目缺陷，不代表 Safari 真机表现。
- **真机验收**　在 iPhone Safari 与 Android Chrome 对测同 Wi-Fi、异网、后台及锁屏恢复。记录失败端、阶段、已写入量和恢复动作，不留网络地址。两端都能解码时即使无法直传，也要能继续聊天、打开同片、追赶房主。

## 18 · 运营边界 · 隐私与故障　哪些风险必须在扩大使用前核实

### 入口、记录和共享网络

**阻止站点存储会卡死入口，已复现。** 注入 localStorage 访问抛 SecurityError，生产首页与邀请页进入“页面暂时无法显示”。[存储工具](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/storage.ts#L30-L85) 的异常处理再次访问 localStorage。内存后备应覆盖读、写、清除和同标签身份，明确提示刷新无法恢复。存储不可写不能伪装成连接超时。单独测试配额耗尽、只读和完全禁用。

**同 IP 新人会被连带拦截，已复现。** 移除 B 后，全新会话和不同昵称仍收到“您已被移出房间，请等待 5 分钟”。[当前提示](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/KickConfirmModal.tsx) 已明说同 IP 规则。若站点使用统一反代，[取址逻辑](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/socket/handlers/authHandler.ts#L158-L177) 可能把反代当作所有用户。当前主线已无内置 Nginx，外部拓扑未知。保留规则前提下只采用可信来源信息，并区分本人和同网络提示。调整封禁政策另行确认。

**减少长期可识别信息。** [登录日志](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/socket/handlers/authHandler.ts#L286-L301) 记录昵称和房号。免密邀请令牌放在[邀请链接查询串](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/RoomInviteButton.tsx#L25-L35)，加载 YouTube 脚本前已清除，但首次访问仍可能进入接入层日志。考虑改用 URL 片段并在读取后清除，覆盖复制、首页粘贴、密码补填和刷新。候选 [持有 RoomState](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/socket/handlers/sourceHandler.ts#L54-L68)，过期只在确认时校验，建议离房、取消和超时释放引用。

### 第三方播放器和直连来源

- [YouTube 开发者政策 III.A](https://developers.google.com/youtube/terms/developer-policies) 涉及条款、隐私政策与同意。仓库 README 有链接，未见相应产品内入口。[加载播放器](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/youtube/YouTubePlayer.tsx#L97-L129) 早于跟随授权。确认宿主站已有的告知范围，覆盖房主首次识别、封面、成员加载和晚加入。拒绝后仍允许本地观影与聊天。
- [哔哩哔哩用户协议](https://www.bilibili.com/blackboard/protocal/licence.html) [正文版本](https://i0.hdslb.com/bfs/activity-plat/manifest/production/98559.js) 第 1.2 与 5.6(3) 涉及使用范围和程序获取数据。公开部署前核对现有站外播放授权。一次 206 和双端解码仅证明当时技术路径可用。此处不作违法结论，不移除已确认的功能。

### 单容器的首次切换

[部署指南](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/DEPLOYMENT_GUIDE.md) 规定首次先拉源码。服务器旧脚本已加载的函数不会因中途 pull 自动刷新。按确认的手工首次切换流程演练。另测排空后操作被中断、房主保护期和恢复接入。此次未触碰生产。

## 19 · 工程实践 · 新 Agent 接手　从事件名到回归测试，三分钟找到入口

**随附证据文件**　Local-Party-Next-Evidence.json 的 protocol.events 以事件名索引。可直接找声明、发送、监听、测试字面量和协议行号。路径基于 master 88cf395。以下为本次 TypeScript 语法树分析。未把检查写入仓库。

### 38 个跨端事件逐项核对

22 个客户端上行、16 个服务端下行，全部找到方向正确的发送和监听。协议正文能精确匹配 36 个名称，缺少 leave_room 和 kicked。31 个事件在测试或测试工具里有字面量引用。余下 7 个包括 receive_transfer_offer 和 measure_latency。间接覆盖仍然有效，引用计数不能替代行为验证。

| 要查的行为 | 实际调用路径 | 最有价值的增量检查 |
|---|---|---|
| update_media | [控制器](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.ts#L203) 与 [换片清理](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/useVideoSync.ts#L32) → [同步入口](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/socket/handlers/syncHandler.ts#L60) | 选片、校验、移交、重连的先后次序 |
| receive_transfer_offer | [分享处理](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/socket/handlers/p2pHandler.ts#L161) → [传输管理](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/useP2PManager.ts#L166) 和 [页面](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/pages/RoomPage.tsx#L118) | 延迟加载时保留回应权。切换版本后作废 |
| leave_room | [全局状态](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/stores/useAppStore.ts#L166) → [退出处理](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/socket/handlers/authHandler.ts#L420) | 一次主动离开只产生一次成员离开 |

### 哪些规则值得自动化

[历史索引](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/history/README.md) → [当前架构](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/CURRENT_ARCHITECTURE.md) → [事件规则](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/COMMUNICATION_PROTOCOL.md) → [现有测试](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/docs/TESTING.md)。房主移交直达 [认证测试](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1438) 与 [多人回归](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/multiplayer.spec.ts#L9)。按锁安装，首次准备浏览器，修改后执行 pnpm verify。改打包再测单容器。

**严格类型试跑**　当前配置通过。额外逐项运行 tsc，只统计本次选项新增的编译诊断。下表括号内为扣除单测后的条数。shared 三组均为 0，可先在那里启用。客户端和服务端逐处表达非空前提，避免批量加入非空断言。[房主移交](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/state/roomMembership.ts#L51-L58)已先判断空数组，索引诊断本身不能证明有故障。

| 额外选项 | 客户端 | 服务端 |
|---|---:|---:|
| noUncheckedIndexedAccess | 23（20） | 25（11） |
| exactOptionalPropertyTypes | 25（25） | 6（6） |
| noImplicitReturns 和 noImplicitOverride | 5（5） | 1（1） |

**维护建议**　链接检查补 research 与锚点。协议检查逐项对照事件、注册和测试。认证单测 32 处 @ts-ignore 换成类型化测试工具。Node 与浏览器区分全局类型。将 build.mjs 和 smoke 脚本纳入检查。16 对重复调研文件是已注明的归档，可校验摘要或用索引指向唯一副本，避免两处维护。

## 20 · 决策与交付顺序　下一次开发，从可复现的失败开始

### 建议按四组独立交付

| 顺序 | 第一件事 | 何时算完成 |
|---|---|---|
| 1　权限与恢复 | 将第 03–05 页案例各写成会失败的生产包回归。分开发布和匹配，统一入房提交，补邀请认领和临时文件释放 | 迟到消息、重连与移交不改变未确认选择。接收人始终有且仅有一处可操作入口。文件与锁可解释、可回收 |
| 2　依赖与验证 | 独立更新三条传递链和 Node 补丁，补覆盖率报告 | 逐项核对公告消失或有明确处置，双端重连与单容器回归通过 |
| 3　播放与产品 | 解码失败撤销就绪，修复短缓冲和换址，先改聚合状态和故障动作 | 受控序列零误脱离。跨浏览器和真机分别记结果，房主不替成员决定是否跟随 |
| 4　管理与体验 | 场次隔离、SQLite 记录、看板依次接入。再实验聊天预览和本机二维码 | 旧链接不能进入同号新场。故障不打断已有播放。未确认换片、误曝光、未同意传输均为零 |

### 用三个指标衡量「10 倍」方向

**入场成功**　对具备同片、需要传片、在线平台三条路径，分别测从最后一人加入到所有愿意跟随者连续播放 5 秒的中位数和 P95。记录失败者与退出者，禁止只计成功样本。

**恢复成功**　固定断线、慢加载、换片、权限拒绝、磁盘写入失败的回放集。测“需要重建房间或重新传整片的次数 / 总次数”。先取基线，再以降至十分之一为挑战目标。不能靠降低校验或忽略失败达标。

**接手成本**　新 Agent 5 分钟内应能指出一个规则的实现、所有调用方、回归测试和未决条件。用「房主换片后释放暂存」检验。避免新增重复总览。

### 需要单独确认的边界

**数据和发布**　涉及清空历史、覆盖用户文件、撤销全部有效邀请、不可回滚的数据库迁移，先给出影响与恢复办法。只增新协议字段或调整内部事件，沿用项目只支持当前版本的规则。

**产品方向**　默认保留无账号、单房主、业务服务器不接收视频的模式。暂缓公共房间、扩展平台抓取、云端媒体库、服务器转码和默认中继。如果真实设备数据显示大量观影失败集中在直连，再把带宽成本、隐私、授权和运维责任连同方案提交确认。
