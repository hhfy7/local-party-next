# 2026-12-12 测试明细

[返回项目深度调研](README.md) · [客户端 141 项](#客户端单元测试) · [服务端 104 项](#服务端单元测试) · [常规浏览器 52 项](#常规浏览器测试) · [P2P 15 项](#p2p-浏览器测试) · [大文件专项 2 项](#大文件专项)

**基线**　[master 88cf395](https://github.com/hhfy7/local-party-next/commit/88cf395d944d7dbd42dd320cdf1123c272b31419)。下列每行对应一项通过的测试。单元测试取自本次归档时的 Vitest JSON 报告，浏览器测试取自同一提交的 Playwright 运行记录。参数化测试共用声明行。测试名中的地址是测试输入。

**复测**　在仓库根目录按锁文件安装，浏览器测试先运行 `pnpm test:install`。每组附有一行命令。按行只跑一个声明，例如 `pnpm --filter @local-party/client exec vitest run src/features/player/youtube/YouTubePlayback.test.ts:290` 或 `pnpm test e2e/specs/multiplayer.spec.ts:98`。指定参数化用例的声明行会选中该行的多组数据。

**范围**　下列 312 项来自常规验证，另列两项大文件专项。覆盖率、组合压力、人工注入条件和待补回归见[验收清单](README.md#优先问题与待补回归)。

## 客户端单元测试

### SourcePicker

[SourcePicker.test.tsx](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/__tests__/SourcePicker.test.tsx) · 1 项通过

`pnpm --filter @local-party/client exec vitest run src/features/player/__tests__/SourcePicker.test.tsx`

- [L23](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/__tests__/SourcePicker.test.tsx#L23) 输入仅发出最后一条识别请求，迟到的 YouTube 错误不会覆盖哔哩哔哩预览

### timeline

[timeline.test.tsx](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/__tests__/timeline.test.tsx) · 2 项通过

`pnpm --filter @local-party/client exec vitest run src/features/player/__tests__/timeline.test.tsx`

- [L32](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/__tests__/timeline.test.tsx#L32) 同时按住两个方向键，反向微调后在最后一次抬键时提交
- [L44](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/__tests__/timeline.test.tsx#L44) 失焦取消，丢失的抬键和后续重复事件不会提交；新手势可跳到边界

### useFileHandler

[useFileHandler.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/__tests__/useFileHandler.test.ts) · 4 项通过

`pnpm --filter @local-party/client exec vitest run src/features/player/__tests__/useFileHandler.test.ts`

- [L14](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/__tests__/useFileHandler.test.ts#L14) 取消更换会保留收到的视频，实际换片后导出状态才改变，并释放旧地址
- [L41](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/__tests__/useFileHandler.test.ts#L41) 哈希未完成时立即显示预览，换片取消旧验证结果
- [L75](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/__tests__/useFileHandler.test.ts#L75) 更换影片不提前释放正在导出的临时文件
- [L115](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/__tests__/useFileHandler.test.ts#L115) 仅实际换片与取消验证改变媒体意图版本

### PlaybackController

[PlaybackController.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts) · 28 项通过

`pnpm --filter @local-party/client exec vitest run src/features/player/playback/PlaybackController.test.ts`

- [L125](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L125) 播放快照和媒体控制 成员加载匹配视频并跟随离散命令，不向房间发送播放控制
- [L138](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L138) 播放快照和媒体控制 不同媒体不跟随，换片暂停旧视频
- [L155](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L155) 播放快照和媒体控制 主动暂停时心跳不强制播放，手动同步恢复播放
- [L168](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L168) 播放快照和媒体控制 旧的原生播放请求被房主暂停中止，不阻塞随后的播放
- [L190](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L190) 播放快照和媒体控制 暂时中止播放可以在下一次快照恢复，真正的策略拒绝提示追赶
- [L208](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L208) 播放快照和媒体控制 连续快照先于浏览器事件到达时，分别消费每个远程播放和暂停事件
- [L230](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L230) 播放快照和媒体控制 小漂移用速率修正，大漂移才跳转
- [L241](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L241) 播放快照和媒体控制 1.75 倍速跟随后基准不被漂移修正覆盖
- [L250](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L250) 播放快照和媒体控制 离散跳转立即发布当前媒体版本；拖拽产生的 pause 不先广播
- [L271](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L271) 播放快照和媒体控制 房主连接改变后重新发布已挂载视频的实际进度
- [L291](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L291) 播放快照和媒体控制 成员主动脱离后重连，保留个人倍速与进度
- [L310](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L310) 播放快照和媒体控制 接任房主时等待新媒体版本再发布本地播放状态
- [L334](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L334) 播放快照和媒体控制 卸载取消所有计时器及订阅，不再发送命令
- [L347](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L347) 纯同步策略 使用单调时钟、延迟估算及长度边界
- [L358](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L358) 纯同步策略 微小误差不调整播放速度
- [L365](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L365) 松手立即发布一次目标，短暂解码不会暂停其他成员
- [L394](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L394) 目标持续缺帧时确实通知等待，暂停与恢复在解码期间也能同步
- [L422](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L422) 成员正在解码目标时心跳不重新定位，下一条离散跳转仍立即生效
- [L437](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L437) 在线影片换址 同一次播放收到全新的快照对象，继续跟随并接受在途换址结果
- [L476](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L476) 在线影片换址 新版本重放原片 后忽略旧播放器的所有迟到事件
- [L476](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L476) 在线影片换址 改平台 后忽略旧播放器的所有迟到事件
- [L476](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L476) 在线影片换址 改视频 后忽略旧播放器的所有迟到事件
- [L476](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L476) 在线影片换址 改分集 后忽略旧播放器的所有迟到事件
- [L502](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L502) 在线影片换址 首帧才报告就绪，换址期间隔离原生事件，成员按最近一次命令定位
- [L539](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L539) 在线影片换址 房主故障先等待，加载后恢复跳转目标、播放意图和倍速
- [L579](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L579) 在线影片换址 已脱离成员保留个人位置与速度，追赶后再按房间快照播放
- [L604](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L604) 在线影片换址 播放地址失效导致的 play 拒绝不会被当成自动播放权限错误
- [L613](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/playback/PlaybackController.test.ts#L613) 在线影片换址 换片后丢弃旧请求，不覆盖新播放器

### YouTubePlayback

[YouTubePlayback.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/youtube/YouTubePlayback.test.ts) · 8 项通过

`pnpm --filter @local-party/client exec vitest run src/features/player/youtube/YouTubePlayback.test.ts`

- [L144](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/youtube/YouTubePlayback.test.ts#L144) YouTube 房间控制 房主只在可播放后就绪，通过采样捕获没有事件的暂停跳转和播放中跳转
- [L179](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/youtube/YouTubePlayback.test.ts#L179) YouTube 房间控制 长时间缓冲仅通知一次，恢复时发布实际进度，失效的播放器不能控制新片
- [L199](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/youtube/YouTubePlayback.test.ts#L199) YouTube 房间控制 未授权时不自动播放，成员按最新快照追赶，不将远程指令回传
- [L224](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/youtube/YouTubePlayback.test.ts#L224) YouTube 房间控制 未启动时暂停定位只预载，自动播放被拒后等待成员再次点击
- [L249](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/youtube/YouTubePlayback.test.ts#L249) YouTube 房间控制 相邻快照以最新一次为准，播放请求还未完成时也可以暂停
- [L261](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/youtube/YouTubePlayback.test.ts#L261) YouTube 房间控制 已跟随成员自行暂停只影响本机，重连后保留本地观看
- [L277](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/youtube/YouTubePlayback.test.ts#L277) YouTube 房间控制 重新进入的房主从保存的位置预载，不允许相关视频接管房间
- [L290](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/player/youtube/YouTubePlayback.test.ts#L290) YouTube 房间控制 成员缓冲时不重复跳转，恢复后追赶最新心跳，结束略早也可跟随重播

### RoomInviteButton

[RoomInviteButton.test.tsx](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/__tests__/RoomInviteButton.test.tsx) · 4 项通过

`pnpm --filter @local-party/client exec vitest run src/features/room/__tests__/RoomInviteButton.test.tsx`

- [L40](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/__tests__/RoomInviteButton.test.tsx#L40) 保留部署路径，并用服务端返回的邀请凭据替换旧链接
- [L54](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/__tests__/RoomInviteButton.test.tsx#L54) 剪贴板 unavailable 时显示真实链接供用户复制
- [L54](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/__tests__/RoomInviteButton.test.tsx#L54) 剪贴板 denied 时显示真实链接供用户复制
- [L72](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/__tests__/RoomInviteButton.test.tsx#L72) 服务端拒绝时显示错误

### roomRequests

[roomRequests.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/__tests__/roomRequests.test.ts) · 1 项通过

`pnpm --filter @local-party/client exec vitest run src/features/room/__tests__/roomRequests.test.ts`

- [L12](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/__tests__/roomRequests.test.ts#L12) 房间请求生命周期 路由离开后收到创建确认，释放未继续使用的房间

### useRoomLogic

[useRoomLogic.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/__tests__/useRoomLogic.test.ts) · 1 项通过

`pnpm --filter @local-party/client exec vitest run src/features/room/__tests__/useRoomLogic.test.ts`

- [L15](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/room/__tests__/useRoomLogic.test.ts#L15) 连接变更时使用房间恢复凭据重入，每个新连接尝试一次

### subtitle

[subtitle.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts) · 21 项通过

`pnpm --filter @local-party/client exec vitest run src/features/subtitle/__tests__/subtitle.test.ts`

- [L15](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L15) srtToVtt 基本转换测试 应在转换后添加 WEBVTT 头
- [L22](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L22) srtToVtt 基本转换测试 应保留原始字幕内容
- [L29](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L29) srtToVtt 基本转换测试 空输入应只返回 WEBVTT 头
- [L35](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L35) srtToVtt 基本转换测试 只有换行符的输入应正确处理
- [L46](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L46) srtToVtt 时间戳格式转换测试 应将 SRT 时间戳转换为 VTT 格式
- [L53](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L53) srtToVtt 时间戳格式转换测试 应将毫秒分隔符从逗号改为点
- [L61](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L61) srtToVtt 时间戳格式转换测试 应处理多行时间戳
- [L75](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L75) srtToVtt 时间戳格式转换测试 应处理长视频时间戳（小时级别）
- [L87](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L87) srtToVtt 换行符处理测试 应将 CRLF 转换为 LF
- [L95](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L95) srtToVtt 换行符处理测试 应保留正常的 LF 换行符
- [L108](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L108) srtToVtt VTT 格式合规性测试 输出应包含正确的 VTT 头格式
- [L121](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L121) srtToVtt VTT 格式合规性测试 应正确处理带 HTML 标签的字幕
- [L130](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L130) srtToVtt VTT 格式合规性测试 应处理多语言字幕
- [L148](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L148) srtToVtt 边界情况测试 应处理只有一个字幕块的输入
- [L156](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L156) srtToVtt 边界情况测试 应处理很长的时间戳间隔
- [L163](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L163) srtToVtt 边界情况测试 应处理特殊字符
- [L170](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L170) srtToVtt 边界情况测试 应处理连续的时间戳
- [L184](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L184) srtToVtt 边界情况测试 应处理没有序号的字幕块
- [L191](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L191) srtToVtt 边界情况测试 应处理包含数字序号的时间戳
- [L202](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L202) assToVtt 读取字段顺序、样式对齐、小时、百分秒和含逗号的双语对白
- [L213](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/subtitle/__tests__/subtitle.test.ts#L213) assToVtt 跳过注释、无效时段和矢量绘图，并保留同一行内的对白

### FileReceiver

[FileReceiver.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/FileReceiver.test.ts) · 2 项通过

`pnpm --filter @local-party/client exec vitest run src/features/transfer/__tests__/FileReceiver.test.ts`

- [L6](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/FileReceiver.test.ts#L6) FileReceiver 按实际字节校验完整视频并交付已验证身份
- [L24](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/FileReceiver.test.ts#L24) FileReceiver 拒绝超出约定大小或校验结果不符的文件

### FileSender

[FileSender.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/FileSender.test.ts) · 7 项通过

`pnpm --filter @local-party/client exec vitest run src/features/transfer/__tests__/FileSender.test.ts`

- [L22](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/FileSender.test.ts#L22) FileSender 按协商上限分片，最后一片发送后才全部入队
- [L31](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/FileSender.test.ts#L31) FileSender 积压时停读，浏览器通知后继续
- [L40](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/FileSender.test.ts#L40) FileSender 取消后不再继续，发送异常也不会报告进度
- [L53](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/FileSender.test.ts#L53) FileSender 发送量受接收确认窗口限制，收到写入确认后才继续
- [L72](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/FileSender.test.ts#L72) 在协商支持时用 256 KiB 减少读取和写入任务，同时保持接收窗口
- [L86](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/FileSender.test.ts#L86) 协商值缺失时从 16 KiB 开始
- [L95](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/FileSender.test.ts#L95) 通道拒绝长度时从相同偏移缩小重读，最后一字节只发一次

### ShareCard

[ShareCard.test.tsx](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/ShareCard.test.tsx) · 3 项通过

`pnpm --filter @local-party/client exec vitest run src/features/transfer/__tests__/ShareCard.test.tsx`

- [L63](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/ShareCard.test.tsx#L63) 显示实际接收字节，只有确认完成后百分比才变为勾
- [L73](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/ShareCard.test.tsx#L73) 收齐字节尚待确认时保持 99%
- [L77](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/ShareCard.test.tsx#L77) 旁观成员可以查看分享，但只有双方拥有传输操作和字节进度

### TransferSession

[TransferSession.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/TransferSession.test.ts) · 7 项通过

`pnpm --filter @local-party/client exec vitest run src/features/transfer/__tests__/TransferSession.test.ts`

- [L83](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/TransferSession.test.ts#L83) TransferSession 接受后建连，先到的 ICE 等 SDP 就绪再应用一次
- [L107](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/TransferSession.test.ts#L107) TransferSession 取消会使未完成的 offer 作废
- [L121](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/TransferSession.test.ts#L121) TransferSession 本地已发完时等待对方确认，关闭通道也不能预先宣布成功
- [L140](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/TransferSession.test.ts#L140) TransferSession 本地全部入队后，按成员的接收进度续期，接收停滞 60 秒才超时
- [L166](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/TransferSession.test.ts#L166) TransferSession 接收满额后只确认一次，并传出文件给播放器
- [L190](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/TransferSession.test.ts#L190) TransferSession 接收不足时中断，不能交给播放器
- [L211](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/features/transfer/__tests__/TransferSession.test.ts#L211) 结束请求无服务端确认也在有限时间内释放会话

### useAppStore

[useAppStore.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/stores/__tests__/useAppStore.test.ts) · 7 项通过

`pnpm --filter @local-party/client exec vitest run src/stores/__tests__/useAppStore.test.ts`

- [L49](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/stores/__tests__/useAppStore.test.ts#L49) 房间 Socket 状态 保存本人的恢复凭据与房间成员
- [L64](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/stores/__tests__/useAppStore.test.ts#L64) 房间 Socket 状态 收到本人的昵称变更时同时更新成员、身份卡和重连使用的昵称
- [L72](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/stores/__tests__/useAppStore.test.ts#L72) 房间 Socket 状态 仅接受当前媒体版本且序号更新的播放快照
- [L101](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/stores/__tests__/useAppStore.test.ts#L101) 房间 Socket 状态 字幕和重连快照只保留本次播放的地址，其他元数据仍能更新
- [L136](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/stores/__tests__/useAppStore.test.ts#L136) 房间 Socket 状态 消息仅保存最近 100 条，身份字段不依赖连接
- [L150](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/stores/__tests__/useAppStore.test.ts#L150) 房间 Socket 状态 分享在滚动或清空历史后仍可接受，结果在原位更新并可清除
- [L172](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/stores/__tests__/useAppStore.test.ts#L172) 房间 Socket 状态 普通断线保留当前房间，主动离房后清空状态

### fileHelpers

[fileHelpers.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts) · 28 项通过

`pnpm --filter @local-party/client exec vitest run src/utils/__tests__/fileHelpers.test.ts`

- [L14](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L14) formatFileSize 边界值测试 0 字节应返回 "0 B"
- [L18](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L18) formatFileSize 边界值测试 最小非零值 1 字节
- [L22](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L22) formatFileSize 边界值测试 最大整数安全值
- [L33](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L33) formatFileSize 字节单位转换测试 字节边界值（1023字节）
- [L37](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L37) formatFileSize 字节单位转换测试 字节边界值（1024字节 = 1KB）
- [L41](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L41) formatFileSize 字节单位转换测试 小于1KB的值应显示为字节
- [L51](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L51) formatFileSize KB 单位转换测试 1 KB 正确显示
- [L55](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L55) formatFileSize KB 单位转换测试 1.5 KB 正确显示（保留一位小数）
- [L59](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L59) formatFileSize KB 单位转换测试 2 KB 正确显示
- [L63](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L63) formatFileSize KB 单位转换测试 小于1MB的KB值
- [L72](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L72) formatFileSize MB 单位转换测试 1 MB 正确显示
- [L76](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L76) formatFileSize MB 单位转换测试 1.5 MB 正确显示
- [L80](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L80) formatFileSize MB 单位转换测试 2 MB 正确显示
- [L84](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L84) formatFileSize MB 单位转换测试 小于1GB的MB值
- [L93](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L93) formatFileSize GB 单位转换测试 1 GB 正确显示
- [L97](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L97) formatFileSize GB 单位转换测试 2.5 GB 正确显示
- [L101](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L101) formatFileSize GB 单位转换测试 10 GB 正确显示（大数值）
- [L105](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L105) formatFileSize GB 单位转换测试 小于1TB的GB值
- [L114](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L114) formatFileSize TB 单位转换测试 1 TB 正确显示
- [L118](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L118) formatFileSize TB 单位转换测试 2 TB 正确显示
- [L127](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L127) formatFileSize 精度测试 应保留一位小数
- [L136](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L136) formatFileSize 精度测试 整数应不显示小数点
- [L147](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L147) formatFileSize 边界情况测试 应正确处理 999 字节
- [L151](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L151) formatFileSize 边界情况测试 应正确处理 1025 字节
- [L155](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L155) formatFileSize 边界情况测试 应正确处理 1.9 MB
- [L159](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L159) formatFileSize 边界情况测试 应正确处理 999 MB
- [L163](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L163) formatFileSize 边界情况测试 应正确处理 0.5 GB
- [L169](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/fileHelpers.test.ts#L169) 收到的视频缺少 MIME 类型时仍可通过文件选择器保存

### storage

[storage.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts) · 17 项通过

`pnpm --filter @local-party/client exec vitest run src/utils/__tests__/storage.test.ts`

- [L35](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L35) storage - Nickname saveNickname 应将昵称数据保存到 localStorage
- [L45](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L45) storage - Nickname saveNickname 应设置 7 天过期时间
- [L62](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L62) storage - Nickname getNickname 应返回存储的昵称
- [L68](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L68) storage - Nickname getNickname 无存储数据时返回 null
- [L74](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L74) storage - Nickname getNickname 数据过期时应清除并返回 null
- [L85](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L85) storage - Nickname getNickname JSON 解析失败时应返回 null
- [L105](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L105) storage - Last Room saveLastRoom 应保存房间 ID
- [L111](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L111) storage - Last Room saveLastRoom 应覆盖之前保存的房间 ID
- [L123](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L123) storage - Last Room getLastRoom 应返回存储的房间 ID
- [L129](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L129) storage - Last Room getLastRoom 无数据时返回 null
- [L138](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L138) storage - Last Room clearLastRoom 应清除存储的房间 ID
- [L160](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L160) storage - Client ID getClientId 应返回已存储的 client ID
- [L167](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L167) storage - Client ID getClientId 在局域网 HTTP 下也能生成新的客户端 ID
- [L175](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L175) storage - Client ID getClientId 每次调用应返回相同的 ID
- [L189](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L189) storage - Video Handle (IndexedDB) saveVideoHandle 函数应在浏览器环境中定义
- [L200](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L200) storage - Video Handle (IndexedDB) getVideoHandle 函数应在浏览器环境中定义
- [L209](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/client/src/utils/__tests__/storage.test.ts#L209) storage - Video Handle (IndexedDB) clearVideoHandle 函数应在浏览器环境中定义

## 服务端单元测试

### authHandler

[authHandler.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts) · 38 项通过

`pnpm --filter @local-party/server exec vitest run src/__tests__/unit/authHandler.test.ts`

- [L51](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L51) 认证处理器 创建房间 应该成功创建无密码房间
- [L100](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L100) 认证处理器 创建房间 应该成功创建带有效4位数字密码的房间
- [L127](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L127) 认证处理器 创建房间 应该拒绝无效密码格式（不是4位数字）
- [L155](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L155) 认证处理器 创建房间 应该拒绝包含字母的密码
- [L183](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L183) 认证处理器 创建房间 应该截断用户名到最大长度12
- [L206](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L206) 认证处理器 创建房间 应该截断房间名到30个字符
- [L233](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L233) 认证处理器 加入房间 应该拒绝不存在的房间
- [L260](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L260) 认证处理器 加入房间 应该拒绝房间已满（7人上限）
- [L308](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L308) 认证处理器 加入房间 应该使用正确密码成功加入
- [L357](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L357) 认证处理器 加入房间 应该拒绝错误密码
- [L402](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L402) 认证处理器 加入房间 应该无密码时成功加入公开房间
- [L443](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L443) 认证处理器 加入房间 应该使用有效令牌成功加入
- [L493](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L493) 认证处理器 加入房间 免密邀请在三分钟到期时返回可改用密码的错误
- [L521](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L521) 认证处理器 加入房间 应该拒绝在黑名单中的 clientId
- [L563](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L563) 认证处理器 加入房间 持有恢复凭据的新标签页只替换自己，保留另一位成员
- [L645](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L645) 认证处理器 加入房间 应该在保护期内通过 clientId 恢复房主身份
- [L702](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L702) 认证处理器 加入房间 同一连接创建另一个房间时先离开旧房间
- [L725](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L725) 认证处理器 加入房间 保护期留一个房主席位，五秒内未归则把房主交给后来加入的成员
- [L760](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L760) 认证处理器 加入房间 密码房恢复需要本人的房间凭据，缺失凭据不替换已有成员
- [L797](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L797) 认证处理器 加入房间 相同昵称的新用户在保护期内无法取得房主身份
- [L849](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L849) 认证处理器 加入房间 应该添加用户到房间并向其他人广播 user_joined
- [L916](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L916) 认证处理器 校验昵称并只更新当前成员，向整个房间广播结果
- [L969](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L969) 认证处理器 生成邀请令牌 应该拒绝不在房间中的用户
- [L1006](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1006) 认证处理器 生成邀请令牌 无密码房间直接生成普通链接
- [L1043](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1043) 认证处理器 生成邀请令牌 应该成功生成令牌
- [L1086](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1086) 认证处理器 踢出用户 应该拒绝不存在的房间
- [L1106](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1106) 认证处理器 踢出用户 应该拒绝非房主用户
- [L1154](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1154) 认证处理器 踢出用户 应该拒绝不存在的目标用户
- [L1196](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1196) 认证处理器 踢出用户 应该拒绝踢自己
- [L1238](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1238) 认证处理器 踢出用户 应该成功踢出用户并断开 socket
- [L1309](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1309) 认证处理器 断开连接 用户不在任何房间时应不执行任何操作
- [L1324](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1324) 认证处理器 断开连接 应该从房间移除用户并通知其他人
- [L1365](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1365) 认证处理器 断开连接 应该安排非房主离开时的房间清理
- [L1399](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1399) 认证处理器 断开连接 房主断开连接时应启动保护计时器
- [L1438](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1438) 认证处理器 断开连接 应该在保护计时器到期时转移房主给其他用户
- [L1490](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1490) 认证处理器 断开连接 原始房主在计时器到期前重连时不应转移房主
- [L1556](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1556) 认证处理器 断开连接 应该删除房主离开且无其他用户的房间
- [L1608](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/authHandler.test.ts#L1608) 排空维护拒绝创建新房间且保留已存在的成员

### media

[media.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/media.test.ts) · 8 项通过

`pnpm --filter @local-party/server exec vitest run src/__tests__/unit/media.test.ts`

- [L15](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/media.test.ts#L15) 房间领域状态 换片增加版本，清除字幕，旧版本的播放命令不能改变新片
- [L60](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/media.test.ts#L60) 房间领域状态 播放快照按单调时钟前进，但不超出视频长度
- [L74](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/media.test.ts#L74) 房间领域状态 消息统一限制 100 条且 ID 唯一
- [L92](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/media.test.ts#L92) 房间领域状态 房间索引随成员加入、断开和清理更新
- [L106](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/media.test.ts#L106) 按基础倍速 1 外推且缓冲不外推
- [L106](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/media.test.ts#L106) 按基础倍速 1.25 外推且缓冲不外推
- [L106](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/media.test.ts#L106) 按基础倍速 1.75 外推且缓冲不外推
- [L106](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/media.test.ts#L106) 按基础倍速 2 外推且缓冲不外推

### p2pHandler

[p2pHandler.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/p2pHandler.test.ts) · 4 项通过

`pnpm --filter @local-party/server exec vitest run src/__tests__/unit/p2pHandler.test.ts`

- [L87](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/p2pHandler.test.ts#L87) 两人房间的文件分享 一条分享记录从邀请更新至确认完成，发送者无法提前标记成功
- [L122](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/p2pHandler.test.ts#L122) 两人房间的文件分享 拒绝、取消或离房会释放会话，迟到的旧事件不会结束下一笔传输
- [L164](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/p2pHandler.test.ts#L164) 单次最多邀请两位，整批校验后才建卡；之后可继续分享
- [L195](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/p2pHandler.test.ts#L195) 同时接受三个分享时，仅两笔占用发送槽，释放后按队列继续

### sourceHandler

[sourceHandler.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts) · 52 项通过

`pnpm --filter @local-party/server exec vitest run src/__tests__/unit/sourceHandler.test.ts`

- [L117](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L117) 哔哩哔哩输入边界 预览封面只使用可信 HTTPS 图片，忽略不可用地址 `http://i0.hdslb.com/archive/cover.jpg`
- [L117](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L117) 哔哩哔哩输入边界 预览封面只使用可信 HTTPS 图片，忽略不可用地址 `https://i1.hdslb.com/a.jpg`
- [L117](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L117) 哔哩哔哩输入边界 预览封面只使用可信 HTTPS 图片，忽略不可用地址 `https://i0.hdslb.com.example.org/a.jpg`
- [L117](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L117) 哔哩哔哩输入边界 预览封面只使用可信 HTTPS 图片，忽略不可用地址 `https://user@i0.hdslb.com/a.jpg`
- [L117](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L117) 哔哩哔哩输入边界 预览封面只使用可信 HTTPS 图片，忽略不可用地址 `https://i0.hdslb.com:8080/a.jpg`
- [L117](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L117) 哔哩哔哩输入边界 预览封面只使用可信 HTTPS 图片，忽略不可用地址 data:text/plain,bad
- [L139](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L139) 哔哩哔哩输入边界 从 `https://www.bilibili.com/video/BV1PnnK61E6r/?spm_id_from=333.1007.0.0&vd_source=example` 识别同一影片
- [L139](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L139) 哔哩哔哩输入边界 从 `https://www.bilibili.com/video/BV1PnnK61E6r/` 识别同一影片
- [L139](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L139) 哔哩哔哩输入边界 从 `https://www.bilibili.com/video/BV1PnnK61E6r` 识别同一影片
- [L149](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L149) 哔哩哔哩输入边界 客户端与服务端共用链接规则，保留第一个分 P，清除分享参数和片段
- [L173](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L173) 哔哩哔哩输入边界 拒绝 BV1PnnK61E6r，不访问平台
- [L173](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L173) 哔哩哔哩输入边界 拒绝 `https://www.bilibili.com/video/BV123`，不访问平台
- [L173](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L173) 哔哩哔哩输入边界 拒绝 `https://b23.tv/abc`，不访问平台
- [L173](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L173) 哔哩哔哩输入边界 拒绝 `https://bilibili.com.evil.org/video/BV1PnnK61E6r`，不访问平台
- [L173](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L173) 哔哩哔哩输入边界 拒绝 `https://evil.org@www.bilibili.com/video/BV1PnnK61E6r`，不访问平台
- [L173](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L173) 哔哩哔哩输入边界 拒绝 `https://www.bilibili.com/video/BV1PnnK61E6r?p=-2`，不访问平台
- [L173](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L173) 哔哩哔哩输入边界 拒绝 file:///video/BV1PnnK61E6r，不访问平台
- [L173](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L173) 哔哩哔哩输入边界 拒绝 `https://bilibili.com/video/BV1PnnK61E6r?p=1.5`，不访问平台
- [L173](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L173) 哔哩哔哩输入边界 拒绝 `https://www.bilibili.com:8080/video/BV1PnnK61E6r`，不访问平台
- [L173](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L173) 哔哩哔哩输入边界 拒绝 `https://www.bilibili.com/video/BV1PnnK61E6r?p=`，不访问平台
- [L180](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L180) 哔哩哔哩输入边界 不信任绕过客户端提交的非字符串和超长输入
- [L192](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L192) 在线选片权限与版本 识别和解析失败不打断原片，候选只给当前房主并在五分钟后过期
- [L225](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L225) 在线选片权限与版本 接受平台返回的单段 mp4720 视频
- [L233](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L233) 在线选片权限与版本 仅向固定接口请求选定分 P，拒绝迟到的文件和就绪事件，禁止在线片文件传输
- [L269](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L269) 在线选片权限与版本 仅在成功提交在线影片后结束旧文件的分享邀请
- [L282](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L282) 在线选片权限与版本 换片和权限变化使还在解析的请求失效
- [L289](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L289) 在线选片权限与版本 同一故障共用一次刷新，旧地址复用最新结果，过期请求不会回写新片
- [L332](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L332) YouTube 官方播放器 仅保留单个视频 ID `https://www.youtube.com/watch?v=M7lc1UVf-VE&t=3&list=abc#hello`
- [L332](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L332) YouTube 官方播放器 仅保留单个视频 ID `https://m.youtube.com/watch?v=M7lc1UVf-VE`
- [L332](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L332) YouTube 官方播放器 仅保留单个视频 ID `https://youtu.be/M7lc1UVf-VE?si=secret`
- [L332](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L332) YouTube 官方播放器 仅保留单个视频 ID `https://youtube.com/shorts/M7lc1UVf-VE`
- [L332](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L332) YouTube 官方播放器 仅保留单个视频 ID `https://www.youtube.com/embed/M7lc1UVf-VE`
- [L337](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L337) YouTube 官方播放器 拒绝域名仿冒、播放列表、无效编号和缺少的配置，不访问平台
- [L370](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L370) YouTube 官方播放器 平台元数据不满足播放条件时保留原片 {"id":"wrong"}
- [L370](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L370) YouTube 官方播放器 平台元数据不满足播放条件时保留原片 {"status":{"privacyStatus":"private","embeddable":true,"madeForKids":false}}
- [L370](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L370) YouTube 官方播放器 平台元数据不满足播放条件时保留原片 {"status":{"privacyStatus":"public","embeddable":false,"madeForKids":false}}
- [L370](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L370) YouTube 官方播放器 平台元数据不满足播放条件时保留原片 {"status":{"privacyStatus":"public","embeddable":true,"madeForKids":true}}
- [L370](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L370) YouTube 官方播放器 平台元数据不满足播放条件时保留原片 {"status":{"privacyStatus":"public","embeddable":true}}
- [L370](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L370) YouTube 官方播放器 平台元数据不满足播放条件时保留原片 {"snippet":{"title":"点播","liveBroadcastContent":"live"}}
- [L370](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L370) YouTube 官方播放器 平台元数据不满足播放条件时保留原片 {"snippet":{"title":"点播","liveBroadcastContent":"upcoming"}}
- [L370](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L370) YouTube 官方播放器 平台元数据不满足播放条件时保留原片 {"contentDetails":{"duration":"PT0S"}}
- [L370](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L370) YouTube 官方播放器 平台元数据不满足播放条件时保留原片 {"contentDetails":{"duration":"P1DT1H2M3S","contentRating":{"ytRating":"ytAgeRestricted"}}}
- [L381](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L381) YouTube 官方播放器 密钥或配额异常 400 时只提示房主，当前 B 站影片和进度保留
- [L381](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L381) YouTube 官方播放器 密钥或配额异常 401 时只提示房主，当前 B 站影片和进度保留
- [L381](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L381) YouTube 官方播放器 密钥或配额异常 403 时只提示房主，当前 B 站影片和进度保留
- [L381](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L381) YouTube 官方播放器 密钥或配额异常 429 时只提示房主，当前 B 站影片和进度保留
- [L409](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L409) YouTube 官方播放器 缺密钥时不访问 Google，反复识别不会挤占 B 站限额
- [L430](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L430) YouTube 官方播放器 仅预览对应 YouTube 影片的可信封面 `https://i.ytimg.com/vi/M7lc1UVf-VE/mqdefault.jpg`
- [L430](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L430) YouTube 官方播放器 仅预览对应 YouTube 影片的可信封面 `https://i.ytimg.com.evil.org/vi/M7lc1UVf-VE/a`
- [L430](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L430) YouTube 官方播放器 仅预览对应 YouTube 影片的可信封面 `https://i.ytimg.com/vi/anotherId/a`
- [L430](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L430) YouTube 官方播放器 仅预览对应 YouTube 影片的可信封面 `http://i.ytimg.com/vi/M7lc1UVf-VE/a`
- [L452](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/sourceHandler.test.ts#L452) YouTube 官方播放器 只由服务端查询元数据，不发布密钥、视频流或外部字幕，仍由房主控制

### syncHandler

[syncHandler.test.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/syncHandler.test.ts) · 2 项通过

`pnpm --filter @local-party/server exec vitest run src/__tests__/unit/syncHandler.test.ts`

- [L17](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/syncHandler.test.ts#L17) 媒体协议服务端权限 仅房主发布房间媒体与播放，成员仅更新自己的文件信息
- [L69](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/packages/server/src/__tests__/unit/syncHandler.test.ts#L69) 聊天确认 ID 在历史滚出后仍然去重

## 常规浏览器测试

### auth-security

[auth-security.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/auth-security.spec.ts) · 9 项通过

`pnpm test e2e/specs/auth-security.spec.ts --workers=1`

- [L8](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/auth-security.spec.ts#L8) Authentication & Security › TC-01: 强制 4 位数字密码
- [L27](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/auth-security.spec.ts#L27) Authentication & Security › TC-02: 密码可见性切换
- [L65](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/auth-security.spec.ts#L65) Authentication & Security › 访客可从首页输入小写房间号加入
- [L86](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/auth-security.spec.ts#L86) Authentication & Security › 从创建切到加入保留昵称，只接受本站邀请，失效时可补密码
- [L118](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/auth-security.spec.ts#L118) Authentication & Security › 免密邀请失效后可保留昵称并在原页面输入密码
- [L147](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/auth-security.spec.ts#L147) Authentication & Security › TC-03: 有密码房间的加入流程
- [L185](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/auth-security.spec.ts#L185) Authentication & Security › TC-04: Token 免密加入
- [L235](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/auth-security.spec.ts#L235) Authentication & Security › TC-06: 房主无感重连 (Session Persistence)
- [L272](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/auth-security.spec.ts#L272) Authentication & Security › TC-08: 自动顶号机制 (Session Replacement)

### cinema

[cinema.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/cinema.spec.ts) · 7 项通过

`pnpm test e2e/specs/cinema.spec.ts --workers=1`

- [L20](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/cinema.spec.ts#L20) 主题和沉浸切换不重建视频或丢失输入（no-preference）
- [L20](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/cinema.spec.ts#L20) 主题和沉浸切换不重建视频或丢失输入（reduce）
- [L76](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/cinema.spec.ts#L76) 日场夜场文字与交互语义色通过 AA 对比度
- [L124](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/cinema.spec.ts#L124) 中文输入法组合时 Enter 不提交，完成输入后只发送一次
- [L159](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/cinema.spec.ts#L159) 首页切换候场画面，选择随本标签进入放映室，选片后交还舞台
- [L185](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/cinema.spec.ts#L185) 竖屏平板在画面下并排显示成员和聊天，横屏恢复侧栏并保留播放与草稿
- [L225](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/cinema.spec.ts#L225) 编辑昵称时改变布局，草稿与保存操作仍可用

### kick-ban

[kick-ban.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/kick-ban.spec.ts) · 3 项通过

`pnpm test e2e/specs/kick-ban.spec.ts --workers=1`

- [L9](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/kick-ban.spec.ts#L9) 桌面：房主能正常触达移除操作，确认后成员离开
- [L9](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/kick-ban.spec.ts#L9) 手机：房主能正常触达移除操作，确认后成员离开
- [L9](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/kick-ban.spec.ts#L9) 平板：房主能正常触达移除操作，确认后成员离开

### lifecycle

[lifecycle.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/lifecycle.spec.ts) · 2 项通过

`pnpm test e2e/specs/lifecycle.spec.ts --workers=1`

- [L11](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/lifecycle.spec.ts#L11) 房主播放中跳转，成员随后打开同一文件并跟随播放、暂停
- [L91](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/lifecycle.spec.ts#L91) 密码房的房主在 WebSocket 短断后保留文件，重入后可以再次控制成员播放

### multiplayer

[multiplayer.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/multiplayer.spec.ts) · 2 项通过

`pnpm test e2e/specs/multiplayer.spec.ts --workers=1`

- [L9](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/multiplayer.spec.ts#L9) 含房主七人，第八位满房，房主离开时优先移交给已匹配的成员并保留影片
- [L98](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/multiplayer.spec.ts#L98) 1.75倍速稳定跟随十秒、无周期性硬 seek，主动本地观看不受房主控制

### online-video

[online-video.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/online-video.spec.ts) · 10 项通过

`pnpm test e2e/specs/online-video.spec.ts --workers=1`

- [L18](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/online-video.spec.ts#L18) 直接粘贴自动识别，聊天和选片互不干扰，预览可再次粘贴或取消
- [L81](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/online-video.spec.ts#L81) 只接受完整视频链接，分享参数在发往房间前移除
- [L110](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/online-video.spec.ts#L110) 在线选片、分 P、同步、换片取消、字幕、移交与切回本地
- [L177](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/online-video.spec.ts#L177) 只有出错端刷新一次，失败可手动重试并恢复最新房间进度
- [L224](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/online-video.spec.ts#L224) 手机候场与换片共用选片流程，真实换片清空字幕并回零
- [L251](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/online-video.spec.ts#L251) 双端首播失败只换一次地址，已脱离成员在确认换分 P 后回到房间
- [L320](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/online-video.spec.ts#L320) YouTube 密钥无效或额度耗尽时只提示房主，哔哩哔哩继续同步并可再次选片
- [L376](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/online-video.spec.ts#L376) YouTube 同屏播放、前后跳转、成员追赶、暂停换片和移交
- [L445](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/online-video.spec.ts#L445) YouTube 移动端加载失败可重试，切换哔哩哔哩后清除嵌入播放器
- [L469](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/online-video.spec.ts#L469) YouTube 脚本按需加载，网络错误可重试，晚加入成员能从当前进度追赶

### performance

[performance.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/performance.spec.ts) · 2 项通过

`pnpm test e2e/specs/performance.spec.ts --workers=1`

- [L4](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/performance.spec.ts#L4) 百条聊天记录下输入不重新计算历史消息，移动桌面共用一个列表
- [L45](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/performance.spec.ts#L45) 本地视频先显示，后台身份验证完成前不能分享

### room-interaction

[room-interaction.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/room-interaction.spec.ts) · 6 项通过

`pnpm test e2e/specs/room-interaction.spec.ts --workers=1`

- [L10](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/room-interaction.spec.ts#L10) 拖入本地视频直接打开，再次拖入须确认，取消会保留原片
- [L36](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/room-interaction.spec.ts#L36) 房间名称、昵称修改和刷新在两端一致
- [L75](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/room-interaction.spec.ts#L75) 短屏成员可加入，手机可改昵称且聊天草稿保留
- [L124](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/room-interaction.spec.ts#L124) 手机房主能通过字幕按钮选择文件并同步给成员
- [L159](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/room-interaction.spec.ts#L159) 按空格激活邀请按钮，同时保留播放器快捷键
- [L184](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/room-interaction.spec.ts#L184) 单实例聊天在切换布局和刷新后保持消息归属

### subtitle-browser

[subtitle.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/subtitle.spec.ts) · 3 项通过

`pnpm test e2e/specs/subtitle.spec.ts --workers=1`

- [L5](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/subtitle.spec.ts#L5) Subtitle Sync › Host should be able to upload subtitle and sync to Guest
- [L98](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/subtitle.spec.ts#L98) 首页晚加入取得既有字幕，房主换片自动清除旧字幕
- [L168](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/subtitle.spec.ts#L168) ASS 双语对白在晚加入成员的当前帧显示，个人开关独立，失败保留旧轨

### video-controls

[video-controls.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/video-controls.spec.ts) · 5 项通过

`pnpm test e2e/specs/video-controls.spec.ts --workers=1`

- [L24](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/video-controls.spec.ts#L24) Video Playback Controls › 房主拖动只在松手跳转一次，两端保持原有的播放态
- [L114](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/video-controls.spec.ts#L114) Video Playback Controls › 单击播放，双击中央和右下角共用全屏，两侧和按钮跳过十秒
- [L159](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/video-controls.spec.ts#L159) Video Playback Controls › 画面和时间轴长按方向键时只预览，抬键只同步一次，Esc 放弃
- [L220](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/video-controls.spec.ts#L220) Video Playback Controls › 方向键触发准确的正反 5 秒跳转和服务端聊天反馈
- [L251](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/video-controls.spec.ts#L251) 触屏中央双点切换全屏且保持暂停

### mobile-layout

[mobile-layout.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/mobile-layout.spec.ts) · 1 项通过

`pnpm test e2e/specs/mobile-layout.spec.ts --workers=1`

- [L6](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/mobile-layout.spec.ts#L6) 手机在聊天与成员之间切换，草稿保留且可修改昵称

### mobile-safe-area

[mobile-safe-area.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/mobile-safe-area.spec.ts) · 2 项通过

`pnpm test e2e/specs/mobile-safe-area.spec.ts --workers=1`

- [L6](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/mobile-safe-area.spec.ts#L6) 缩短手机视口后，输入框仍在可操作的安全区域
- [L27](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/mobile-safe-area.spec.ts#L27) 连续发送消息后最新消息和输入框仍可见

## P2P 浏览器测试

### p2p

[p2p.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts) · 11 项通过

`pnpm test e2e/specs/p2p.spec.ts --workers=1`

- [L44](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L44) P2P 房主向成员分享视频 › 桌面布局：从邀请到字节一致的文件，再同步播放
- [L44](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L44) P2P 房主向成员分享视频 › 手机布局：从邀请到字节一致的文件，再同步播放
- [L123](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L123) P2P 房主向成员分享视频 › 拒绝、取消和重试独立留在聊天，标记可打开卡片并保持播放位置
- [L179](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L179) P2P 128MiB 文件完整校验及存储边界，换片后释放
- [L179](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L179) P2P 129MiB 文件完整校验及存储边界，换片后释放
- [L179](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L179) P2P 130MiB 文件完整校验及存储边界，换片后释放
- [L179](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L179) P2P 132MiB 文件完整校验及存储边界，换片后释放
- [L179](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L179) P2P 256MiB 文件完整校验及存储边界，换片后释放
- [L179](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L179) P2P 516MiB 文件完整校验及存储边界，换片后释放
- [L396](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L396) P2P 五人分两批分享，独立拒绝、排队、聊天及主题切换
- [L482](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L482) P2P 接收过程中主动换片使旧传输结果失效

### transfer-limits

[transfer-limits.spec.ts](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/transfer-limits.spec.ts) · 4 项通过

`pnpm test e2e/specs/transfer-limits.spec.ts --workers=1`

- [L4](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/transfer-limits.spec.ts#L4) P2P 协商 16384 B 时边界文件逐字节一致
- [L4](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/transfer-limits.spec.ts#L4) P2P 协商 65536 B 时边界文件逐字节一致
- [L83](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/transfer-limits.spec.ts#L83) P2P 本地暂存回收保留其他标签页的活文件，关闭标签后释放
- [L121](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/transfer-limits.spec.ts#L121) P2P 选择保存位置后，校验失败保留目标文件原内容

## 大文件专项

两项均通过。接收端使用 Chromium 常规临时配置，4096 MiB 档的实际文件为 4 GiB 加 1 字节。复测前预留至少 10 GiB 本地空间。

`P2P_LARGE=1 pnpm test --grep "P2P (1024|4096)MiB" --workers=1`

- [L179](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L179) P2P 1024MiB 文件完整校验及存储边界，换片后释放
- [L179](https://github.com/hhfy7/local-party-next/blob/88cf395d944d7dbd42dd320cdf1123c272b31419/e2e/specs/p2p.spec.ts#L179) P2P 4096MiB 文件完整校验及存储边界，换片后释放
