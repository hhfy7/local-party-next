# 在线选片和地址恢复

[架构地图](../CURRENT_ARCHITECTURE.md) · [点播协议](../COMMUNICATION_PROTOCOL.md#在线点播) · [平台取舍](../decisions/README.md#在线片源) · [实测与验收](../testing/online.md)

## 链接和选集

- 新增可直连的点播平台时，在[共享链接规则](../../packages/shared/src/videoLinks.ts)中声明平台 ID、名称和精确域名，按视频 ID 与分集 ID 实现解析和标准地址生成。在服务端实现 [VideoResolver](../../packages/server/src/sources/types.ts)，返回视频信息、分集及每集的取址函数，并加入[解析器表](../../packages/server/src/sources/registry.ts)。TypeScript 检查每个平台都有解析器。前后端各自按共享规则校验链接。服务端解析器验证平台接口响应和 CDN 地址，分集取址函数同时用于首播与刷新。
- 房主在候场和换片面板共用 [SourcePicker](../../packages/client/src/features/player/SourcePicker.tsx)。[useSourcePicker](../../packages/client/src/features/player/useSourcePicker.ts) 处理非编辑区域的粘贴，重新入房、房主变更或换片时清除草稿与旧确认。即使连接和影片版本都没变，新的入房请求也会使旧操作失效。房主在本地首片等待房间确认时可起草下一部，暂不能提交。收到本次首片发布的广播时保留草稿。服务端随媒体版本更新清除候选。普通链接重新识别，复用待播预览时在确认播放前重新识别。输入停顿 300 ms 后按共享规则识别，编辑或取消会丢弃过时回复。确认前成员看不到候选，原片继续播放。服务端 [sourceHandler](../../packages/server/src/socket/handlers/sourceHandler.ts) 对每条连接按平台独立限制识别与确认次数，将候选绑定到本次入房成员，五分钟过期、离房或换片时释放，核对房主和影片版本后才提交。换成在线片会结束旧分享，释放本地预览、验证 Worker 和接收资源。切回本地文件沿用[候选验证和发布流程](room.md#本地发布与恢复)。
- [选集匹配](../../packages/client/src/features/player/episodeSelection.ts)按 BV 和 CID 在最新合集定位房主点选的集。未点选时以链接为准，主动换链接才清除选择。单集调序后使用新位置提交，原集已移除或替换时提示重选。确认待播连播时还要核对从起点到末集的顺序和范围，目录有变化时先展示新目录，等房主重新确认。见[选片回归](../../packages/client/src/features/player/__tests__/SourcePicker.test.tsx)。
- [EpisodePicker](../../packages/client/src/features/player/EpisodePicker.tsx) 在选片卡和底部对话框之间切换，保留当前筛选词。筛选只缩小可见范围，确认时仍使用原目录中的集序和分 P 标识。倍速和管理页使用 [Choices](../../packages/client/src/components/ui/Choices.tsx) 的浮层，与选集共用列表、焦点移动和选中标记。

## 推荐和待播

- [聊天输入](../../packages/client/src/features/chat/ChatPanel.tsx)与私下选片共用[分享提取和正文限长规则](../../packages/shared/src/videoLinks.ts)。超长单链先完整解析再精简，避免截掉末尾的分 P 或视频 ID。草稿、仅发文字和历史回放都不查详情。[推荐卡](../../packages/client/src/features/chat/Recommendation.tsx)在原消息展示结果，聊天封面默认在进入可见区域时加载，本机关闭后写入 `lp_chat_covers=no`，恢复时写入 `yes`。[房间页](../../packages/client/src/pages/RoomPage.tsx)按选片草稿的消息 ID 分配唯一的选片入口。聊天选集由对应推荐卡挂载 SourcePicker，直接读取目录，沿用本机聊天封面偏好。只有独立选片才在播放器区域挂载。清除来源消息会关闭关联预览，独立打开的私有卡不受影响。
- [聊天服务](../../packages/server/src/socket/handlers/chatHandler.ts)先确认消息，再异步更新原卡。用场次对象与历史中的消息对象核对结果归属。失败的重试目标仅存服务端，和原消息一起释放。[短链和推荐目录](../../packages/server/src/sources/sharing.ts)按场次合并并发、限时限量复用成功结果。只有短链映射与私下选片共用。推荐复用平台校验，剥离取址函数和全目录后再广播，不占房主候选，也不计入换片诊断。详见[协议](../COMMUNICATION_PROTOCOL.md#在线点播)。
- 聊天卡和待播共用[在线提交逻辑](../../packages/client/src/features/player/onlineSelection.ts)。从实际视频 ID 重新识别，检查房主、连接、场次、媒体版本和目标分 P。来自聊天时还要核对来源消息仍在。取得有效候选才能提交，确认成功才移除已排队的单集。
- [待播列表](../../packages/client/src/features/player/useUpNext.ts)只在当前场次的房主页面内存中保留。本人仍是房主时重连保留条目。每次交出房主都清空，即使在同一次渲染前又拿回房主。加入本地文件只保留文件引用和可选句柄，不更新上次打开记录，不发布或传输。在线项以平台、视频 ID 和所选分集 ID 判重。合集选其他集时使用该集的 BV。保留标题、封面和已知目录供本页预览，不保存候选 ID 或播放地址。重复粘贴时按 ID 查找可用目录。来自多集推荐的单集摘要不足以选集，打开选集时补查。最后一条对应视频移除后不再复用。[确认切换](../../packages/client/src/features/player/UpNext.tsx)时核对权限和媒体版本，重新检查文件可读性或重新识别分集。单集选片成功或本地文件匹配房间后移除对应项，连播不消耗普通待播。播放结束只提示房主，未新增房间事件。

[封面过渡](../../packages/client/src/features/chat/coverTransition.ts)以影片正式发布为起点。房主用当前提交的卡片，成员只检查同一平台、视频与分集在本机历史中的唯一匹配。重复推荐可以同时显示本场已选，不能据此认定推荐人。只绘制当前可见且已加载的封面，跳过全屏、后台、减少动效、同片恢复及连续切集。用户继续操作或媒体版本改变时撤掉临时画面。待播置顶和移除按本机稳定条目标识移动焦点，顺序不进入消息或媒体协议。

## 哔哩哔哩与连播

- [哔哩哔哩解析器](../../packages/server/src/sources/bilibili.ts) 使用详情页或短链展开后的编号和分 P，由固定的 `view` 接口获得片名、分集、aid 和 CID。确认时才请求 `playurl`，只接受单段 MP4（含 `mp4720` 等带分辨率的格式标记）和受信 CDN 的 HTTPS 地址。房间持有本集解析函数，刷新无需反复获取分集。无账号凭据、视频代理、转码或定时续签。
- B 站有完整的 `ugc_season` 时按章节原序选集，否则只使用本条视频的 `pages`。[选集逻辑](../../packages/server/src/sources/series.ts)从本次候选确定单集或连播范围。服务端把仍有后续的目录放在房间当前片源的内存中。房主离线、换片、停止或进入末集即释放。每次只解析目标集，按 BV 和 CID 复核。新片发布前再次检查房主、版本、片尾序号和目录。失败时保留当前影片。
- [连播提示](../../packages/client/src/features/player/SeriesBanner.tsx)根据房主片尾快照请求推进。在后台或其他选片操作中等房主确认。换集保留房间倍速、设备静音和成员主动暂停的意愿，清除旧片字幕与暂停秒数。房主在零秒暂停快照上尝试播放，实际成功才同步开播。选择单集仍等房主手动开播。见[协议](../COMMUNICATION_PROTOCOL.md#哔哩哔哩连播)。

跳到片尾时，心跳或恢复快照可能先报结束，随后原生结束事件把同一时刻的序号推进一位。若自动推进因旧序号收到 `invalid_media`，房主端复核场次、入房请求、连接、房主、影片版本和结束位置。只有这些条件均未变化且紧邻的新快照确为 `ended` 时，才用新序号再提交一次。停止、离线、换片或已有其他操作时不可绕过原有检查。其他失败留给房主处理。见[片尾回归](../../packages/client/src/features/player/__tests__/SeriesBanner.test.tsx)。

## YouTube

- [YouTube 解析器](../../packages/server/src/sources/youtube.ts) 仅在识别 YouTube 链接时读取服务端密钥，未配置则立即返回「暂不支持 YouTube 播放」，不发起外部请求。密钥无效或配额用尽也只向房主返回同一提示。配置后按规范化的视频 ID 查询 [videos.list](https://developers.google.com/youtube/data/reference/rest/v3/videos/list)。核对公开性、嵌入许可、直播状态、年龄标记、[儿童向标记](https://developers.google.com/youtube/data/guides/made_for_kids_status)和时长。每片只有一个分集 `main`。服务端只传视频身份和元数据，官方播放器自行处理媒体、广告和字幕。平台仍可能在某个地区或设备上拒绝播放。

## 首帧与地址恢复

- 原生播放器取得可解码的当前帧和有效正时长后报告就绪。首次加载事件不完整时，在定位完成、开始播放或时间更新时复查。浏览器推迟加载元数据时，跟随成员先响应开播，能定位后应用最新快照。有声播放被拦截时只尝试一次静音播放，仍被拒绝则等待成员点击授权。YouTube 进入播放且取得有效时长后才上报。就绪按 revision 隔离，媒体错误撤销就绪。房主移交优先选择当前版本已就绪的成员，保留影片和字幕时使用新 revision 并暂停。播放命令和成员追赶复用本地片的协议。仅原生播放器支持外部字幕。在线片不进入 WebRTC 分享。
- 原生在线片暂停时，跟随成员若尚未取得元数据且浏览器已停止请求（`NETWORK_IDLE`），控制器为当前影片主动调用一次 `load()`。正常下载和定位不受影响。3 秒后仍无首帧时，[播放器](../../packages/client/src/features/player/VideoPlayer.tsx)提供「点击加载画面」。若当时仍在下载，等到第 15 秒再提示。手动加载复用本机地址，不调用 `play()`，不发送房间控制命令。重载清空媒体后重新应用最新快照，即使房主一直暂停且序号未变也能恢复位置。
- [StreamRecovery](../../packages/client/src/features/player/playback/StreamRecovery.ts) 单独管理临时地址版本。复用播放器两秒一次的心跳，在本机检查播放进度和缓冲量。前台播放缺数据或房主首帧下载挂起，持续 15 秒没有进展才按网络错误处理。离线、未重新入房、已有首帧且暂停、片尾和仍在增长的缓冲不触发主动换址。服务端合并同一房间、同一 revision 和同一失败版本的刷新，已有更新版本时直接返回。只有失败端替换 `src`，其他端保留可用地址。取址最多 12 秒，新地址等待首帧另计 15 秒。换址期间屏蔽浏览器产生的暂停、跳转和倍速事件。首帧就绪后，跟随成员应用最新快照，临时暂停的成员恢复暂停画面，房主从等待位置恢复原播放意图。新地址再次出错后提供手动重试。例外是连播首帧前遇到连续的媒体网络或来源错误，延迟 1.5 秒多换一次。每集最多追加一次，离开该集释放定时器，实际解码首帧后恢复普通策略。签名 URL 不进入聊天记录、本地存储或诊断日志。

## 公开点播直链

[共享规则](../../packages/shared/src/videoLinks.ts)同时用于输入、推荐和服务端复检。只接受公开 HTTPS 域名，扩展名按路径识别。拒绝非标准端口、IP、本地域名、用户凭据、锚点、常见路径签名和未列入允许清单的查询参数。聊天单独检查带凭据的链接，识别失败也不能退回普通文字。[服务端](../../packages/server/src/sources/publicVideo.ts)按文件名构造单片候选，无媒体外连、云厂商接口或专用目录缓存。

[确认选片](../../packages/client/src/features/player/onlineSelection.ts)仍使用房主身份、房间版本和候选有效期。确认后，隐藏的静音播放器须解码首帧、取得有限正时长，并在 65% 处完成跳转。检查总预算 25 秒。换片、交接或取消使旧结果失效。成功才通过原发布路径更新全房状态。普通链接不会自动开始播放。

[公开请求](../../packages/client/src/features/player/publicRequest.ts)省略凭据和来源页，拒绝重定向与同源业务接口。通用域名需要浏览器支持把目标地址空间限制为公网。DNS 由服务方控制的 OSS、COS、GitHub Pages、CloudFront 等标准端点可按严格的主机名规则识别，仍须允许匿名跨域请求。自有域名和别名仍按通用域名处理。如果代理隐藏实际地址，浏览器可能因无法确认公网目标而拒绝请求。[播放入口](../../packages/client/src/features/player/externalPlayback.ts)统一管理探测和正式播放，解绑时终止请求、释放本地对象 URL 并销毁 HLS 实例。完整的小文件用本地 Blob，大文件由[浏览器内的 Worker](../../packages/client/public/public-media-worker.js)处理 Range 和响应校验，本地路径只含临时票据。业务服务器不接收媒体数据。

[HLS 适配器](../../packages/client/src/features/player/hlsPlayback.ts)按需加载 hls.js。每层清单和请求地址都要检查。主清单、媒体清单、独立音轨、初始化片段和媒体分片须同源，媒体清单须含结束标记。拒绝密钥、动态跳转和变量替换。缺少 Media Source 能力时提示浏览器限制，避免交给无法逐请求检查的系统播放器。HLS 元数据轨和房间字幕轨分开处理。多码率点播以最低档起播。隐藏试播播放器没有显示尺寸，试播期间限制在最低档，避免把本地分片的读取速度当成网络带宽。正式播放器首片之后按网速和显示尺寸自适应。

## 版本核对与恢复

[内容核对](../../packages/client/src/features/player/directContentId.ts)每端对 MP4 限时 4 秒，对需先读清单的 HLS 限时 6 秒，均计入原先的 25 秒确认预算。最多核对 32 个不同资源。同一时间最多 6 个请求，完成一个即取下一个。按清单顺序登记地址，网络返回顺序不影响摘要。读取完整文件时计算 SHA-256。使用强 ETag 时，播放所需的每次响应都必须返回相同的强 ETag。这依赖源站正确维护版本标识。

- MP4 默认最多读取 4 MiB。更大的文件优先采用强 ETag。如果浏览器读不到强 ETag，只有明确给出文件长度且不超过 32 MiB 时才扩大读取预算。必须按声明长度收齐文件，试播和正式播放复用这份内容。未标长度、超过上限或未及时读完时不会把部分字节当成原版证明。
- HLS 读取完整主清单和全部关联清单，检查所有 URL，并将清单与初始化文件纳入摘要。对重复地址去重，资源总数不超过 32 时检查所有媒体文件，共用 4 MiB 读取预算。入口清单公开强 ETag 且本次需核对的媒体文件超过 6 个时，先对媒体文件请求单字节 Range。只采用响应的强 ETag，绝不拿这个字节代表整段。206 未给出强 ETag 或收到 416 时回到完整请求。
- 超过 32 个资源时，对有结束标记和分片时长的点播清单抽样，清单与抽样文件共用 8 MiB 预算。允许省略类型标签，标明 EVENT 的清单不走抽样。最低带宽的视频档和独立音轨各取首个、按去重地址顺序约 65% 处、最后一个媒体文件。等长分片通常可直接复用试播时的两个位置。抽样后仍超限则无法生成标识。
- 试播和本次正式播放复用已核对的字节。播放器仅能访问清单中已检查过的地址。未抽取的分片按需从源站匿名加载。若清单及样本不变，单独替换未抽取的分片可能漏检。建议换片时更换清单及分片路径。

每次发布有独立的 `publicationId`，摘要 `contentId` 可缺省。房主只在本次确认中复用已核对内容。成员有摘要时在解码前自行比对，临时失败走本机恢复。没有版本标识仍允许已在场的成员一起开始，无法保证源站在首播期间没有换片。后来打开的播放器须等房主重新确认。[房间快照](../../packages/server/src/state/media.ts)与[前端保留逻辑](../../packages/client/src/stores/useAppStore.ts)区分同片移交和同址重新发布，避免把旧画面计为新片就绪。

[正式播放](../../packages/client/src/features/player/playback/PlaybackController.ts)时，HLS 独立音轨和视频轨道可能先后更新时长。只有与试播时长相差超过 1 秒才暂缓上报就绪。时长收敛立即继续，最多等 1.5 秒，重复的就绪事件不延长期限。仍不一致时按版本不符处理。分片或文件证据不符仍直接拒绝。

[本机恢复](../../packages/client/src/features/player/playback/StreamRecovery.ts)不会刷新全房 URL。一般加载故障先自动尝试一次。保留版本证据时，仍失败可手动重试。若已收到源站的拒绝访问或文件缺失响应，直接显示具体原因，仅有版本证据时允许本机重试。版本不符、无法核实、浏览器能力不足或无法解码时，显示对应原因。仅房主失败冻结房间时钟。重启快照不保存直链及其内容证据，原房可重新选片。
