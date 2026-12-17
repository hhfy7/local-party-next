# 当前架构

Local Party Next 是最多七人同步观看本地文件和在线点播的个人应用。业务服务端处理房间、聊天、媒体解析、播放快照、字幕和传输信令。浏览器读取本地文件并按需点对点直传。在线影片由浏览器直连平台 CDN 或通过平台播放器加载。业务服务端不接收视频字节。房主拥有房间播放控制权，成员只控制自己的播放器。

## 代码边界

| 位置                                        | 所有权                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `packages/client/src/App.tsx`、`pages/`     | 路由、房间加入门槛、播放器与侧栏组装。房间页面按需加载。                                         |
| `packages/client/src/stores/useAppStore.ts` | Socket 连接、房间快照、当前成员、最多 100 条消息（保留进行中的分享）。组件只订阅实际需要的切片。 |
| `packages/client/src/features/admin/`       | 独立按需加载的管理入口、登录、实时与历史视图，沿用当前主题。                                     |
| `packages/server/src/admin/`                | 登录和鉴权、读取看板与历史、校验管理操作并发起关房。                                             |
| `packages/server/src/sessions/`             | 归并房间已确认的动作，计算播放、传输和片源诊断，生成看板及匿名记录。                             |
| `packages/server/src/storage/`              | SQLite 工作线程、记录补写与故障报告、结构升级和分页查询。                                        |
| `packages/client/src/features/room/`        | 创建/加入表单、恢复请求、房间面板和布局、候场背景、邀请、昵称与管理操作。                        |
| `packages/client/src/features/chat/`        | 持久于当前房间的聊天草稿、滚动状态和单实例消息列表。既有消息不随输入更新。                       |
| `packages/client/src/features/player/`      | 选片、文件身份与 Blob URL、原生与 YouTube 播放、同步和直连地址恢复。                             |
| `packages/client/src/features/subtitle/`    | 字幕选择、格式归一化、按媒体版本提交。track 组件拥有其 Blob URL。                                |
| `packages/client/src/features/transfer/`    | 按接收者与媒体 revision 区分的分享会话、RTC 连接、流量窗口、接收存储和确认状态。进度单独订阅。   |
| `packages/client/src/components/ui/`        | 通用对话框、主题选择、状态提示和错误恢复边界。                                                   |
| `packages/server/src/sources/`              | 在线来源的输入解析、元数据和播放地址。平台 API 参数只在服务端构造。                              |
| `packages/server/src/state/`                | 房间成员索引、房主恢复/移交、媒体及聊天领域状态；服务端专有模型 `RoomState`。                    |
| `packages/server/src/socket/handlers/`      | Socket 输入验证、授权、事件绑定、反馈及信令转发。                                                |
| `packages/shared/src/types.ts`              | 观影协议、媒体和消息模型、共享容量限制，统一导出 [管理类型](../packages/shared/src/admin.ts)。    |

## 房间、身份与媒体

- [roomRequests](../packages/client/src/features/room/roomRequests.ts) 在 Zustand 内管理进入意图、连接、请求和恢复。页面只注册访问和消费结果。同一房号的不同场次以 instanceId 隔离。成功回执是唯一的快照提交入口，离开立即撤销自动恢复。[roomAdmission](../packages/server/src/state/roomAdmission.ts) 负责身份、席位、快照，[publicUser](../packages/server/src/state/publicUser.ts) 统一筛选公开字段。服务端在分配前预确认，最终确认未到会回收席位。断线前已写入的新凭据可用于恢复空缺的本人席位，不能替代已确认的新连接。
- [localMedia](../packages/client/src/features/player/localMedia.ts) 把房主主动选片时的权限绑定到该次选择。验证后复核连接、发起人、场次、角色和版本。成员文件只在本机比较，不传名称、大小或摘要。匹配决定邀请资格，当前版本匹配并可解码才计入“可播放”和优先移交。跟随、手动授权、临时暂停与缓冲独立表达。

- 房间含房主容量为 7 人，房主可单独候场。浏览器标识 `clientId` 是稳定成员身份；当前 `User.id` 对应 Socket 连接，重连会改变。恢复凭据验证通过才能替换同一成员的连接。聊天作者使用稳定成员标识，而非连接 ID；历史昵称保留发送时的值。建房、加入、改名都先去首尾空白，按同一长度上限规范化昵称。超长输入保留前 12 个 UTF-16 码元，避免截断代理对；空名拒绝。
- 服务端用连接→房间索引定位成员。房主短断后保留 5 秒恢复期，主动退出立即移交；优先选当前片匹配且设备可播的在线成员，保留影片与字幕并开启新 revision，否则等待新房主选片，空房间保留 5 分钟。后端重启会结束所有房间。
- 房间媒体快照包含本地或在线影片身份、递增媒体 revision、当前播放快照及字幕描述。每个有效播放更新由服务端分配递增 sequence。换片清除字幕、从零秒暂停；不同 revision 或旧序号的指令不改变当前电影。
- 房主选择、拖入或恢复本地文件后先核对文件名与大小。确认前保留原片、分享和上次选择，确认后创建本地预览。Worker 增量计算完整文件 SHA-256。只有身份验证完成且房主文件一致后才参与房间同步、分享或字幕提交。取消/替换文件终止旧 Worker，禁止旧结果回写。成员匹配错误时显示所需文件，旧视频暂停。首次定位可能与首帧事件重叠，定位完成及可播放事件也会核对解码状态。[本地首帧](../packages/client/src/features/player/localMedia.ts)要求可用帧、有效时长和非零画面宽高。浏览器仅能播放音轨时不发布影片，也不将已匹配成员计为可播，尺寸迟到时重新核对。已有首帧的影片在定位或短暂缓冲时保留可播资格，解码错误则撤销。
- 播放控制走原生媒体事件。成员根据单调时钟和连接往返时间估算目标，微小漂移保持原速度，小漂移轻微调速，大漂移跳转；离散 seek 立即发送。房主点按时间轴直接定位，拖动只预览时间，松手后定位。成员只读进度。成员解码目标帧期间心跳不重复定位。房主跳转后连续一个同步周期仍缺少数据，房间才进入缓冲等待。画面单击播放或暂停，中央双击或 F 切换全屏，房主可通过两侧双击和控制栏按钮前后跳 10 秒，方向键每步预览 5 秒，长按和拖动都在松开时提交一次；Esc 或失焦取消预览。远程播放与暂停事件分别按队列计数识别；异步播放请求在新暂停或会话切换后失效，浏览器的暂时中止不误报为播放权限不足。
- 成员临时暂停时，播放器在本机记住暂停位置，向房间报告 `paused`。新的房主跳转仅更新该位置，普通心跳、房主开播和调速都不会解除临时暂停。换址或短断重连时，通过快照的 `lastSeek` 识别错过的跳转，取房主当时指定的目标，避免把之后的播放时间算入暂停画面。点播放恢复跟随，按房间最新进度、倍速和播放状态执行。换片或房主移交开启新版本，清除旧暂停点。
- 本地片和哔哩哔哩共用[标签页播放标记](../packages/client/src/features/player/playback/tabPlayback.ts)。`sessionStorage` 最多保留一条，按场次、场内成员代号、角色和媒体版本核对，只记静音（含音量为零）与成员临时暂停。离房、身份或版本变化、两个标记都取消时清除。连播原页按既有规则跨集延续。存储受限时原播放器仍可用。重载后，确认入房且片源匹配才在首次播放前恢复。暂停取房间快照，之后只响应新的跳转。不保存个人进度、文件信息、链接、凭据或草稿，不增加上报字段。
- 支持 WebVTT、SRT 和 ASS。上传方读取 UTF-8 或带 BOM 的 UTF-16。ASS 导入对白、时间、硬换行及基本对齐，忽略字体、绘图、定位动画及卡拉 OK 特效。SRT 和 ASS 在上传方转换为浏览器原生 WebVTT。提交前[逐段校验](../packages/client/src/features/subtitle/subtitle.ts)时间、UTF-8 字节数和原生解析条数。WebVTT 文件头、注释和样式等区块与下一句之间要有空行，防止浏览器静默丢句。发现损坏时整轨拒绝，房间保留旧轨。时间行出错或前面缺少空行时提示原始行号。显示字幕时，控制栏为原生字幕预留独立空间，控制栏隐藏后恢复完整画面。快照只带字幕描述。[分块收发](../packages/client/src/features/subtitle/subtitleTransfer.ts)与[服务端提交](../packages/server/src/state/subtitle.ts)将正文和入房、播放控制分开，上传或下载均等待上一块确认后再传下一块。只在匹配影片上创建字幕 track，换片及卸载释放旧 URL。

## 播放器和会话身份

- 两种播放器共用 [FollowPolicy](../packages/client/src/features/player/playback/syncPolicy.ts) 解释过期快照、应用与纠偏、临时暂停、等待和恢复。[PlaybackClock](../packages/client/src/features/player/playback/PlaybackClock.ts) 用低延迟样本估算上下行时间，心跳绑定最新序号。原生播放器起播时相差不超过 250 毫秒可用原帧起播，按一个心跳周期调速，最多偏离基础速度 4%。常规播放相差不足 200 毫秒不会触发调速，已开始的调速在差距缩至 50 毫秒以内时结束。显式跳转单独执行。YouTube 层依据缓冲期间实际媒体位移和平台倍速处理，避免把停顿当成手动跳转。

- [PlaybackController](../packages/client/src/features/player/playback/PlaybackController.ts) 负责订阅和卸载、发送心跳、判断缓冲并分派原生媒体事件。[HostPlayback](../packages/client/src/features/player/playback/HostPlayback.ts) 区分首次进入、房主重连和成员接任。接任期间等待新 revision，恢复定位和播放完成后只发一次状态。[FollowerPlayback](../packages/client/src/features/player/playback/FollowerPlayback.ts) 处理命令去重、漂移修正与临时暂停，区分同步命令触发的浏览器事件和成员操作。两个角色模块均不访问 Socket 或全局状态。
- [在线会话标识](../packages/shared/src/types.ts) 由房间内的 revision、平台 ID、视频 ID 和分集 ID 共同确定。字幕、同步控制器、资源清理和异步换址使用同一标识。连播时视频元素和网页全屏容器按首集版本保持挂载，其他在线选片按会话标识挂载。相同会话收到新的快照对象时，更新标题和字幕，保留本机可用地址。即使重放相同分集，新 revision 也会让上一次播放的事件和换址结果失效。
- [YouTubePlayer](../packages/client/src/features/player/youtube/YouTubePlayer.tsx) 只在确认 YouTube 影片后挂载。加载官方脚本前清除地址栏的邀请令牌。组件按会话标识和本机重试次数重建，切换时释放计时器、订阅和 iframe。房主用平台控件操作，成员在本次进房首次跟随时主动开启。创建官方播放器后等待就绪，20 秒时显示重试和单独观看，60 秒仍未就绪则报告超时并保留原 iframe。迟到的就绪事件仍可启动控制器，实际播放后才能恢复可播放状态。收到就绪或平台错误、手动重试与换片时取消等待计时。脚本启动播放前检查页面可见且播放器露出超过一半。错误只影响当前设备，房主播放中失败会冻结房间进度。
- 原生影片按 `videoWidth` 和 `videoHeight` 判断竖片，元数据就绪、解码尺寸变化和媒体清空时重新判断。YouTube 在同一次 `videos.list` 请求中指定宽高上限，只读取 `player.embedWidth` 和 `player.embedHeight` 计算比例。短链和普通链接可以指向同一影片，封面也可能横向，均不作为方向依据。比例小于 1 时用 [`fs=0`](https://developers.google.com/youtube/player_parameters#fs) 关闭嵌入播放器的全屏按钮，保留官方播放控制与字幕。
- 原生播放器与 YouTube 竖片共用 [usePlayerFullscreen](../packages/client/src/features/player/usePlayerFullscreen.ts)。触屏设备竖持播放竖片时直接用网页布局展开，因为有些浏览器接受 `requestFullscreen()` 后仍会强制横屏。其他情况下优先请求容器全屏，竖片在不支持或请求失败时也用网页布局。支持 `CloseWatcher` 的浏览器在网页全屏期间监听返回手势，退出或卸载时释放监听。切换只改变原容器的布局，不移动或重建 iframe，也不改变房间播放状态。
- [YouTubePlayback](../packages/client/src/features/player/youtube/YouTubePlayback.ts) 使用 [IFrame API](https://developers.google.com/youtube/iframe_api_reference) 的状态与倍速事件，配合每 250 毫秒一次的本地时钟采样识别跳转。房主播放中约每两秒发一次心跳。成员通过共用的 [targetTime](../packages/client/src/features/player/playback/syncPolicy.ts) 估算进度，显式跳转直接跟随，心跳偏差超过 1.5 秒才尝试定位，两次纠偏至少间隔四秒。受限于官方可用倍速，无法做细粒度调速。暂停且尚未启动时用 `cueVideoById` 预载，避免 `seekTo` 隐式播放。成员临时暂停时保留暂停画面，点击播放恢复跟随。成员通过官方控件跳转或调速时按跟随状态纠正。设备不支持房主倍速时暂停并提示。

### 播放恢复入口

[恢复判断](../packages/client/src/features/player/playback/recovery.ts)先核对连接和入房回执，再检查当前影片的本机错误，最后提示授权或跟随。原页恢复时，只有连接明确超时或重新入房回执超时才提供手动重连。回执超时沿用原请求的撤销流程，保留本页和原身份，手动重试只提交一次新的入房请求。被移除、身份失效或场次结束仍按原流程离开。

原生播放器和 YouTube 各自按已有节奏纠偏。成员前台可播放时，连续两次自动定位后仍需第三次大幅纠偏，才在本机提供「重新跟随」。一次漂移、缓冲或主动暂停不会触发。新快照确认已跟上时撤下。此判断不读取服务端诊断，也不增加控制事件或上报类型。见[恢复单测](../packages/client/src/features/player/__tests__/PlaybackRecovery.test.tsx)及[双端回归](../e2e/specs/playback-recovery.spec.ts)。

## 在线选片和地址恢复

- 新增可直连的点播平台时，在[共享链接规则](../packages/shared/src/videoLinks.ts)中声明平台 ID、名称和精确域名，按视频 ID 与分集 ID 实现解析和标准地址生成。在服务端实现 [VideoResolver](../packages/server/src/sources/types.ts)，返回视频信息、分集及每集的取址函数，并加入[解析器表](../packages/server/src/sources/registry.ts)。TypeScript 检查每个平台都有解析器。前后端各自按共享规则校验链接。服务端解析器验证平台接口响应和 CDN 地址，分集取址函数同时用于首播与刷新。
- 房主在候场和换片面板共用 [SourcePicker](../packages/client/src/features/player/SourcePicker.tsx)。[useSourcePicker](../packages/client/src/features/player/useSourcePicker.ts) 处理非编辑区域的粘贴，房主变更或换片时清除草稿。房主在本机预览期间打开换片面板，同一次选片撤回前片、发布匹配的本地文件时保留草稿。服务端随媒体版本更新清除候选。面板保留仍有效的分集，普通链接重新识别，复用待播预览时在确认播放前重新识别。输入停顿 300 ms 后按共享规则识别，编辑或取消会丢弃过时回复。确认前成员看不到候选，原片继续播放。服务端 [sourceHandler](../packages/server/src/socket/handlers/sourceHandler.ts) 对每条连接按平台独立限制识别与确认次数，将候选绑定到本次入房成员，五分钟过期、离房或换片时释放，核对房主和影片版本后才提交。换成在线片会结束旧分享，释放本地预览、验证 Worker 和接收资源。切回本地文件沿用文件选择与验证流程。
- [EpisodePicker](../packages/client/src/features/player/EpisodePicker.tsx) 在选片卡和底部对话框之间切换，保留当前筛选词。筛选只缩小可见范围，确认时仍使用原目录中的集序和分 P 标识。倍速和管理页使用 [Choices](../packages/client/src/components/ui/Choices.tsx) 的浮层，与选集共用列表、焦点移动和选中标记。
- [聊天输入](../packages/client/src/features/chat/ChatPanel.tsx)与私下选片共用[分享提取和正文限长规则](../packages/shared/src/videoLinks.ts)。超长单链先完整解析再精简，避免截掉末尾的分 P 或视频 ID。草稿、仅发文字和历史回放都不查详情。[推荐卡](../packages/client/src/features/chat/Recommendation.tsx)在原消息展示结果，聊天封面默认在进入可见区域时加载，本机关闭后写入 `lp_chat_covers=no`，恢复时写入 `yes`。[房间页](../packages/client/src/pages/RoomPage.tsx)按选片草稿的消息 ID 分配唯一的选片入口。聊天选集由对应推荐卡挂载 SourcePicker，直接读取目录，沿用本机聊天封面偏好。只有独立选片才在播放器区域挂载。清除来源消息会关闭关联预览，独立打开的私有卡不受影响。
- [聊天服务](../packages/server/src/socket/handlers/chatHandler.ts)先确认消息，再异步更新原卡。用场次对象与历史中的消息对象核对结果归属。失败的重试目标仅存服务端，和原消息一起释放。[短链和推荐目录](../packages/server/src/sources/sharing.ts)按场次合并并发、限时限量复用成功结果。只有短链映射与私下选片共用。推荐复用平台校验，剥离取址函数和全目录后再广播，不占房主候选，也不计入换片诊断。详见[协议](COMMUNICATION_PROTOCOL.md#在线点播)。
- 聊天卡和待播共用[在线提交逻辑](../packages/client/src/features/player/onlineSelection.ts)。从实际视频 ID 重新识别，检查房主、连接、场次、媒体版本和目标分 P。来自聊天时还要核对来源消息仍在。取得有效候选才能提交，确认成功才移除已排队的单集。
- [待播列表](../packages/client/src/features/player/useUpNext.ts)只在当前场次的房主页面内存中保留。加入本地文件只保留文件引用和可选句柄，不更新上次打开记录，不发布或传输。在线项以平台、视频 ID 和所选分集 ID 判重。合集选其他集时使用该集的 BV。保留标题、封面和已知目录供本页预览，不保存候选 ID 或播放地址。重复粘贴时按 ID 查找可用目录。来自多集推荐的单集摘要不足以选集，打开选集时补查。最后一条对应视频移除后不再复用。[确认切换](../packages/client/src/features/player/UpNext.tsx)时核对权限和媒体版本，重新检查文件可读性或重新识别分集。单集选片成功或本地文件匹配房间后移除对应项，连播不消耗普通待播。播放结束只提示房主，未新增房间事件。
- [哔哩哔哩解析器](../packages/server/src/sources/bilibili.ts) 使用详情页或短链展开后的编号和分 P，由固定的 `view` 接口获得片名、分集、aid 和 CID。确认时才请求 `playurl`，只接受单段 MP4（含 `mp4720` 等带分辨率的格式标记）和受信 CDN 的 HTTPS 地址。房间持有本集解析函数，刷新无需反复获取分集。无账号凭据、视频代理、转码或定时续签。
- B 站有完整的 `ugc_season` 时按章节原序选集，否则只使用本条视频的 `pages`。[选集逻辑](../packages/server/src/sources/series.ts)从本次候选确定单集或连播范围。服务端把仍有后续的目录放在房间当前片源的内存中。房主离线、换片、停止或进入末集即释放。每次只解析目标集，按 BV 和 CID 复核。新片发布前再次检查房主、版本、片尾序号和目录。失败时保留当前影片。
- [连播提示](../packages/client/src/features/player/SeriesBanner.tsx)根据房主片尾快照请求推进。在后台或其他选片操作中等房主确认。换集保留房间倍速、设备静音和成员主动暂停的意愿，清除旧片字幕与暂停秒数。房主在零秒暂停快照上尝试播放，实际成功才同步开播。选择单集仍等房主手动开播。见[协议](COMMUNICATION_PROTOCOL.md#哔哩哔哩连播)。
- [YouTube 解析器](../packages/server/src/sources/youtube.ts) 仅在识别 YouTube 链接时读取服务端密钥，未配置则立即返回「暂不支持 YouTube 播放」，不发起外部请求。密钥无效或配额用尽也只向房主返回同一提示。配置后按规范化的视频 ID 查询 [videos.list](https://developers.google.com/youtube/data/reference/rest/v3/videos/list)。核对公开性、嵌入许可、直播状态、年龄标记、[儿童向标记](https://developers.google.com/youtube/data/guides/made_for_kids_status)和时长。每片只有一个分集 `main`。服务端只传视频身份和元数据，官方播放器自行处理媒体、广告和字幕。平台仍可能在某个地区或设备上拒绝播放。
- 原生播放器取得可解码的当前帧和有效正时长后报告就绪。首次加载事件不完整时，在定位完成、开始播放或时间更新时复查。浏览器推迟加载元数据时，跟随成员先响应开播，能定位后应用最新快照。有声播放被拦截时只尝试一次静音播放，仍被拒绝则等待成员点击授权。YouTube 进入播放且取得有效时长后才上报。就绪按 revision 隔离，媒体错误撤销就绪。房主移交优先选择当前版本已就绪的成员，保留影片和字幕时使用新 revision 并暂停。播放命令和成员追赶复用本地片的协议。仅原生播放器支持外部字幕。在线片不进入 WebRTC 分享。
- 原生在线片暂停时，跟随成员若尚未取得元数据且浏览器已停止请求（`NETWORK_IDLE`），控制器为当前影片主动调用一次 `load()`。正常下载和定位不受影响。3 秒后仍无首帧时，[播放器](../packages/client/src/features/player/VideoPlayer.tsx)提供「点击加载画面」。若当时仍在下载，等到第 15 秒再提示。手动加载复用本机地址，不调用 `play()`，不发送房间控制命令。重载清空媒体后重新应用最新快照，即使房主一直暂停且序号未变也能恢复位置。
- [StreamRecovery](../packages/client/src/features/player/playback/StreamRecovery.ts) 单独管理临时地址版本。复用播放器两秒一次的心跳，在本机检查播放进度和缓冲量。前台播放缺数据或房主首帧下载挂起，持续 15 秒没有进展才按网络错误处理。离线、未重新入房、已有首帧且暂停、片尾和仍在增长的缓冲不触发主动换址。服务端合并同一房间、同一 revision 和同一失败版本的刷新，已有更新版本时直接返回。只有失败端替换 `src`，其他端保留可用地址。取址最多 12 秒，新地址等待首帧另计 15 秒。换址期间屏蔽浏览器产生的暂停、跳转和倍速事件。首帧就绪后，跟随成员应用最新快照，临时暂停的成员恢复暂停画面，房主从等待位置恢复原播放意图。新地址再次出错后提供手动重试。例外是连播首帧前遇到连续的媒体网络或来源错误，延迟 1.5 秒多换一次。每集最多追加一次，离开该集释放定时器，实际解码首帧后恢复普通策略。签名 URL 不进入聊天记录、本地存储或诊断日志。

## 文件传输与资源生命周期

[transferInbox](../packages/client/src/features/transfer/transferInbox.ts) 在房间页面加载前保存本人的定向邀请，聊天卡不能单独授权。[TransferSession](../packages/client/src/features/transfer/TransferSession.ts) 只结算一次。[FileSender](../packages/client/src/features/transfer/FileSender.ts) 管理分片和窗口，[FileReceiver](../packages/client/src/features/transfer/FileReceiver.ts) 串行写入、验证并关闭写入器。提交到用户文件和房间确认分开，断线时等待在途提交判明本机保存结果。关闭写入器后若回读大小不符，保留用户文件并提示写入不完整。经确认交付后，[useFileHandler](../packages/client/src/features/player/useFileHandler.ts) 管理释放。仅房主换片也清理原接收资源，接任保留同一文件时继续持有。

房主每批邀请一至两位未匹配成员，可在上一批等待应答或传输时继续发起下一批，每个成员独立确认，服务端按接受顺序分配最多两个发送槽位后才建立 WebRTC。两端使用 STUN 发现候选地址，浏览器通过 ICE 尝试直连。项目没有 TURN 中继，影片不经过业务服务器。若代理、UDP 限制或 NAT 规则导致所有路径都不可用，可以换网络重试或各自打开同一文件。

[ICE 协商](../packages/client/src/features/transfer/IceNegotiation.ts)由发送端统一发起，单个对端候选被浏览器拒绝时仍尝试其余路径。首轮定时重启同时考虑本端收集状态和两端映射地址，给迟到的对端候选留出探测时间。单次分享共用两次重试和 45 秒建连期限。[直连管理](../packages/client/src/features/transfer/DirectConnection.ts)在首次建连的最后一次重试时，可以暂时保留上一条连接并另建一条。发送端选择先打开的通道，接收端确认后才开始传文件。只占一个发送槽位，每笔分享每端最多两个 PeerConnection，复用同一个接收目标。文件通道一旦选定，之后的恢复只在该通道上重启 ICE。[传输会话](../packages/client/src/features/transfer/TransferSession.ts)暂停新读取，保留原通道、已写入分片和校验进度。[服务端](../packages/server/src/state/transferState.ts)在房间连接断开后，为已交换描述的分享保留原发送槽位 5 秒。同一页面重新入房并确认身份后更新连接。旧通道关闭后无法复用进度，见[大文件断点续传提案](proposals/0005-transfer-resume.md)。

[传输诊断](../packages/client/src/features/transfer/transferDiagnostics.ts)在等待或失败时从本端连接和文件队列提取状态，区分协商、找路、通道、分片、写入与确认。分享服务仅在活动任务上累计两种描述的转发标志、重启轮次、双方非空候选消息数和各端最近一次转发独立映射候选的轮次，失败时连同日志编号返回。服务端分端保留[最近的 ICE 诊断](../packages/server/src/state/iceStatus.ts)，数据来自浏览器实际探测的候选对和服务错误码。收到对端主动探测和收到本端请求的应答分别统计。仅在直连相关失败时展示，缺少统计也能正常传输，诊断不决定传输结果。[计时与信息范围](COMMUNICATION_PROTOCOL.md#webrtc-文件) · [跨网排查](TESTING.md#单机检查与跨网排查)

- 文件分享上限 8 GiB。128 MiB 及以下在内存分片接收；更大文件优先以 OPFS 可写流和 Web Locks 暂存。无法建立该写入器时，在接收设备上试写 IndexedDB Blob，在新片到达且积累满 1 MiB 或距上次提交满一秒时提交，尾片强制提交，完成时用有序 Blob 引用构造 File。估计可用空间小于影片时，邀请会显示估算值并提供选择。实际写入结果决定能否接收。支持系统保存选择器时，成员还可以明确选择设备文件作为目标，绕过站点暂存配额；原文件的改动在完整 SHA-256 匹配并关闭写入器后提交，应用清理只作用于自己的临时文件。进入房间时回收此前异常退出的临时文件，其他标签页持有的文件受锁或数据库连接保护。
- 发送端同时限制 RTC 缓冲区及尚未被接收端确认的 4 MiB 窗口；接收端按已写入的字节报告进度并累积验证 SHA-256。收齐、完整性验证成功、服务端确认后才交付视频，不二次读取哈希。
- 接收文件属于当前页面的媒体资源。取消/失败释放接收资源，换片/离开释放已接收文件及 Blob URL（原生导出写入结束后才释放旧临时文件；不提供保存句柄的浏览器没有下载完成回执，大型临时文件保留到文档关闭，下次进入房间时清理）。需要永久保留时先使用「保存视频」导出。
- 每个连接的监听器、媒体事件、定时器、Worker 和传输资源均由其会话或组件生命周期管理。普通接收在校验通过后等待房间确认，8 秒提示，30 秒释放。断开、过期、换片后保留准确的本机结果，聊天历史不能重新触发交付。
- [传输卡](../packages/client/src/features/transfer/ShareCard.tsx)的「打开同一文件」复用成员本地选片和校验。仅当前影片版本的未匹配接收者，在没有活动邀请或传输时可用。不会凭历史记录自动读取磁盘或确认交付。

## 存储与界面

- 浏览器 localStorage 保存昵称（7 天）、最近访问房间、稳定客户端标识与各场次恢复凭据。存储受限时提示限制并保留本标签会话，旧标签不能清除较新凭据。
- 支持且获授权的本地文件句柄在 IndexedDB 按场次缓存 24 小时，无法判断场次的旧记录隔离保留。取消选片或授权保留上次的句柄。清除本场恢复凭据时尝试删除对应句柄。即使浏览器拒绝打开数据库或事务失败，退房仍会完成，句柄可能留在缓存中。换片后，旧选择的读取和缓存写入、清除错误不再弹出提示。普通文件输入没有持久句柄，刷新后需要重新选择。视频内容不写入句柄缓存。
- [RoomEntry](../packages/client/src/features/room/RoomEntry.tsx) 提供首页和邀请页表单，首页接受五位房间号或同源、同部署路径的邀请链接。邀请页由 `useRoomLogic` 展示恢复结果并提交手动操作。
- 桌面侧栏、平板双栏和手机标签共用一个房间面板。竖屏可在[面板](../packages/client/src/features/room/RoomPanel.tsx)上拉放大聊天，切换布局不重新创建聊天或播放器。媒体操作归属画面下方，分享须由房主确认接收名单，面板按当前有效人数乘以文件大小估算本批发送量。邀请、接受、拒绝、取消和完成状态都保存在同一张聊天卡片上。两端的圆环读取各自已写入或已确认的字节数，完整校验并得到房间确认后显示勾。当前影片上的分享标记可展开聊天并聚焦卡片。交互采用短时间 transform/opacity、具体属性过渡和原生对话框，并尊重减少动态效果偏好。

事件参数、授权和顺序见 [通信协议](COMMUNICATION_PROTOCOL.md)。验证和性能测量见 [测试](TESTING.md) 与 [性能规范](PERFORMANCE.md)。

## 场次记录与故障处理

- [管理鉴权](../packages/server/src/admin/router.ts)在同源 HTTP 接口独立校验会话，与观影 Socket 和房主权限分开。[登录保护](../packages/server/src/admin/login.ts)校验服务端环境注入的 scrypt 哈希，按来源地址限制失败次数和并发。会话与失败记录只存在进程内。配置与安全边界见[部署](DEPLOYMENT_GUIDE.md#管理入口与口令)。
- 邀请和回房链接中的 `session` 对应房间的 `instanceId`，也是诊断与历史记录的 `sessionId`。每个新场次由服务端生成 80 位随机标识。免密凭据仅放在 fragment。入房成功回执包含本人代号。记录使用与房间相同的成员顺序。

- [管理页](../packages/client/src/features/admin/AdminPage.tsx)只读取同源管理接口。[快照请求](../packages/client/src/features/admin/useAdminSnapshot.ts)在页面可见时约每 5 秒刷新，切换查询或隐藏页面时取消在途请求。活跃房间包含有人的房间和房主恢复期，在线人数与峰值只算完成入房确认的成员，待确认席位单列且仍计入容量和关房影响，每位接收者一个任务。需关注按活跃房间去重，缺报另列。空房等待回收时保留原场次。实时看板按需读取当前房间名和在线昵称。
- 共享包的主入口只转出管理类型。[管理模块](../packages/shared/src/admin.ts)的分页大小、异常筛选、片源阶段与关房原因由 `@local-party/shared/admin` 提供，浏览器在打开管理页时才加载。
- [历史查询](../packages/server/src/storage/history.ts)先选取本页场次再计算统计。选中场次的播放概况按全场计算，事件和分享分开分页。已结束场次的明细不再修改，操作已确认时页面只轮询列表、场次是否还在保留期内及关房结果。切页、切换场次或手动刷新才重新读取详情，过期或退出登录会清除当前详情。
- [片源统计](../packages/server/src/sessions/sourceQuality.ts)只摘取已放入房间的来源、数字分 P、时长、房主位置与倍速。正常播放时用快照估算位置，房主失联、反馈过期或播放异常时保留最后上报值。房主实测时长优先，平台时长标为估计值。最近选片尝试单独展示，识别或取址失败保留原片。当前无片时的选片失败才计入需关注。
- [选片处理](../packages/server/src/socket/handlers/sourceHandler.ts)先排除过期候选，再由[单次请求结果](../packages/server/src/sessions/sourceRequests.ts)生成回执、日志、实时状态和历史。哔哩哔哩和 YouTube 的实际请求均计入单场。近 10 分钟仅对哔哩哔哩按分钟汇总在进程内，服务重启清空。并发换址仅计一次，复用地址不计请求。受影响成员、首帧恢复与实际恢复同步播放分别以浏览器反馈为准，不能通过换址成功推断播放成功。统计不主动探测平台，不新增周期上报。看板折叠栏只突出当前需要手动重试、十分钟内同一场同一成员至少三次加载失败，或同一阶段至少三次请求失败且涉及至少两场。历史复用 SQLite 事件表，按全部事件汇总自动恢复、手动重试和从故障上报到首帧恢复的平均用时。
- [传输诊断](../packages/server/src/sessions/transferQuality.ts)按接收者校验进度，计算速率、停滞和缺报。排队、递补和最终结果由[分享状态机](../packages/server/src/state/transferState.ts)决定。诊断事件和任务交回场次统一保存，关房时与场次结束记录一起提交。
- [场次状态](../packages/server/src/sessions/screening.ts)用随机场次编号区分复用的房间号，按首次加入顺序分配成员代号。重连、改名、房主移交保留原代号。内存只保留最近 60 个关键事件用于看板。自动诊断只供观察，不驱动同步、权限、接收完成或队列。[播放诊断](../packages/server/src/sessions/playbackQuality.ts)统一判断共同开播和恢复跟随。房主必须仍在本场，当前版本的播放快照未满 8 秒且无故障，另有至少一名已确认成员报告正在实际跟随。反馈消失、换片或离房不能证明播放已恢复。在线片通过当前媒体版本的首帧就绪信号确认单端加载恢复。只有重连同一场次的同一影片版本时才沿用本端播放地址，同号新房使用新场次的地址。
- [应用入口](../packages/server/src/application.ts)启动时等待记录服务就绪，把[写入接口](../packages/server/src/sessions/records.ts)传入建房流程。测试显式选择内存记录器或真实临时库。观影状态层使用场次模块产生观察记录，管理 HTTP 层只负责授权、查询与发起操作。[房间生命周期](../packages/server/src/state/roomLifecycle.ts)统一执行房间结束和停服清理。
- [数据库](../packages/server/src/storage/database.ts)由单独的 Worker 独占，按结构版本初始化。只写场次、关键事件、匿名分享任务与关房操作。选片只记来源类别和顺序，请求与恢复只记阶段、固定分类和耗时。周期进度和速度留在内存。历史不含五位房号、姓名、IP、稳定身份、凭据、片名、平台 ID、链接、分 P、影片时长、文件名、文件哈希、精确播放位置、字幕、聊天、信令和原始错误。保留期与备份见[部署说明](DEPLOYMENT_GUIDE.md)。
- 每分钟至少更新一次有人在场的场次，最后一人离开时记录最后活动时间。正常停服先禁止新建，统一标记未结束场次和任务为服务中断，再关闭连接。意外退出后，下次启动把未结束场次标为中断，保留最后可靠时间，实际结束时间未知。只有意图的关房操作记为结果未确认，不重放。
- 建房先提交，失败则保留创建者原来的房间。关房先核对成员和任务，写入操作意图，落盘后再核对。通过后一次性取消回收、移交和所有分享，禁止递补。通知成员退出后，将任务结果、场次结束与操作结果作为一个事务提交。写入最终结果失败时仅补写，后台显示待确认。
- [写入队列](../packages/server/src/storage/journal.ts)在提交时编号，等待在途回执后按提交顺序补写。故障时[缓冲区](../packages/server/src/storage/backlog.ts)保留最多 1024 批，优先保留关房结果和场次终态，其次保留任务终态，标注记录缺口。每 3 秒尝试验证写入，每次事务最多补交 32 批，已提交的批次不再重发。停服先等建房与关房请求收尾，和定时恢复共用同一个补写过程，最后关闭 Worker。故障期间既有房间可加入、重连和观影，暂停建房与强制关房。根本无法启动数据库时服务退出，不自动新建替代库。连续故障超过队列容量或进程退出可能丢失未保存的事件。

## 构建与诊断

本地开发和 Compose 共用[仓库根目录的配置模板](../.env.example)。`pnpm dev` 的后端主进程用 Node.js 加载仓库根目录的可选 `.env`，独立运行 `app.cjs` 时读取工作目录。已注入的环境变量优先。Compose 只向容器传入声明的服务端变量，SQLite 使用挂载目录。详见[宿主机配置](DEPLOYMENT_GUIDE.md#宿主机配置)。

业务确认使用判别联合 `Reply`，错误包含类型化 code 和面向用户的 detail（error）；页面通过 code 决定恢复路径。构建元数据包含完整提交哈希、构建时间和 dirty 标识，可在控制台调用 `getAppVersion()`。控制台和该函数的 `buildTime` 都使用东八区时间，保留毫秒和 `+08:00` 偏移量，不随构建机或浏览器的时区变化。

[服务端日志](../packages/server/src/logger.ts)集中定义事件、级别、中文说明和允许输出的字段。类型检查和 JSON 序列化使用同一份字段清单。调用方从已验证的操作或已生效的状态变化中挑选字段，失败只记录错误码、阶段和安全的分类信息。房间与分享按对象生成独立随机日志引用，新场次和任务保存对应引用，授权管理员可复制检索。成员沿用房内加入顺序。多个设备共用的换址请求只记录一次平台结果。禁止透传 Socket 参数、异常原文、凭据、原始标识或媒体信息。[配置与排查](DEPLOYMENT_GUIDE.md#服务端日志) · [回归测试](../packages/server/src/__tests__/unit/logger.test.ts)

服务端先由 TypeScript 检查生产代码，再由 [esbuild](../packages/server/build.mjs) 从 `src/app.ts` 将业务代码、shared 和第三方运行依赖打成 `dist/app.cjs`。lint 同时类型检查单元测试。[生产镜像](../Dockerfile)只复制这个文件和 Vite 的静态产物。一个 Node 进程负责 `/local-party/` 页面、房间深链接和 `/socket.io/`，前端自带 Socket.IO 客户端。入口 HTML 每次重新验证，带哈希的 assets 缓存一年。开发环境由 Vite 提供页面并代理 Socket 和管理请求。生产环境用同一份 `app.cjs` 启动 Node 内置 SQLite Worker，独占挂载目录中的数据库。

[Vite](../packages/client/vite.config.ts) 将同一个 `buildTime` 写入入口脚本和 `dist/build-time.txt`。同一提交重新构建时，脚本中的构建时间和资源文件名也可能变化。[服务端](../packages/server/src/application.ts) 启动时从实际托管的目录读取一次，随 [Socket 连接](COMMUNICATION_PROTOCOL.md#页面版本)告知页面。发现版本不一致时提示用户自行刷新，选择「稍后提醒」后本次连接内不再提示。管理页独立使用 HTTP，不为检查版本建立观影连接。房间页、管理页或 YouTube 播放器分包加载失败时，[错误页](../packages/client/src/components/ui/ErrorBoundary.tsx) 提供整页刷新入口。只有已确认版本不一致时才提示网站已更新。

## 视觉主题

[放映室设计规范](../DESIGN.md)定义暖白日场、炭黑夜场、候场静帧和播放界面的操作归属。日场与夜场共享语义变量（页面、面板、提升表面、文本、强调、状态和焦点），局部交互原语由 `CinemaUI` 提供。主题选择保存于设备的 `lp_theme`，自动模式响应系统变化。候场背景通过 `sessionStorage` 的 `lp_lobby_scene` 跟随当前标签，存储不可用时仍能在内存中切换。视频舞台始终使用暗色，切换主题不重挂载播放器、聊天或传输。多人分享面板按成员匹配情况选择一至两位接收者。

容器只接受回环连接查询 `/health` 和调用维护排空接口。部署默认可以替换有活动房间的容器，替换会结束当前会话。指定 `ALLOW_ACTIVE_ROOMS=0` 时先排空，暂停建房并确认空闲后再切换。页面或服务健康检查失败时尝试恢复上一个单容器标签。详见[部署说明](DEPLOYMENT_GUIDE.md)。
