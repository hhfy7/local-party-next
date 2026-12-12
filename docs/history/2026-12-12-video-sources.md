# 选片与多视频源同屏的决定

**2026-12-12 · 讨论回顾**　[问题与讨论历史](README.md) · [调研目录](../../research/README.md) · [YouTube 提案 0003](../proposals/0003-youtube-sync.md)

依据当天的用户讨论、两版交互稿、双端实测和 Git 提交补记。这里记录拍板时的条件，现行操作见[放映室设计](../../DESIGN.md)。

## 对已有用户有什么变化？

以合并 YouTube 前的 `master`（`1747c48`）为基准，本地选文件、哔哩哔哩粘贴链接和选分 P 的步骤都保留。粘贴框的说明增加了 YouTube。房主无需预选平台、填写密钥或提供 Cookie。只有选 YouTube 时才会遇到该平台的可用性提示或官方播放器。

| 使用场景                   | 当时确认的行为                                                                   | 决定依据                                                                                                                                                                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 房主粘贴链接               | 自动识别，候选仅房主可见。确认后全员加载。聊天框粘贴仍是草稿。                   | 省去手动识别，同时避免误粘贴中断当前放映。[选片回归](../../e2e/specs/online-video.spec.ts)                                                                                                                                                       |
| 哔哩哔哩播放时试贴 YouTube | 未配置、密钥无效或配额耗尽只提示房主。原片、字幕和成员进度保留，仍可立即换分 P。 | 平台故障不应阻止其他来源选片。按来源分别限流，迟到的错误不能覆盖新预览。[服务端测试](../../packages/server/src/__tests__/unit/sourceHandler.test.ts) · [过时回复测试](../../packages/client/src/features/player/__tests__/SourcePicker.test.tsx) |
| 房主前后跳转               | 跟随成员同步定位，自己操作的成员可稍后追赶。                                     | 用户明确把“能来回跳转”作为接入条件。外层房间需要能读进度、控制播放和定位。[平台对照](../../research/multi-video-sources/youtube-douyin/README.md)                                                                                                |

上表的追赶规则已取代。项目所有者确认保留临时暂停，取消成员独立观看。房主跳转只更新暂停画面，避免暂停期间突然出声。成员点播放后按当前房间进度恢复跟随。见[当前架构](../CURRENT_ARCHITECTURE.md#房间身份与媒体)。

## 哪些早期设想改了？

1. **输入内容。** [初稿](../../research/frontend.md)和[第一版原型](../../research/source-picker.html)尝试支持链接或裸 BV 号。[第二版选片稿](../../research/multi-video-sources/source-picker.md)与[交互稿](../../research/multi-video-sources/source-picker.html)收敛为完整链接。正式入口从域名识别平台，去掉分享参数，按平台保留分 P 或视频 ID。裸 BV 号属于旧方案。[共享链接规则](../../packages/shared/src/videoLinks.ts)
2. **识别时机。** 两版离线稿都演示按钮或回车识别。[房间交互改版 `d1d5754`](https://github.com/hhfy7/local-party-next/commit/d1d575489acec51a6b57a0b2b96eacb87192d4b5)改为输入停顿后自动识别，保留确认步骤和封面预览。这项改动在 YouTube 合并前就已进入主分支。
3. **播放方式。** [哔哩哔哩接入 `72297f1`](https://github.com/hhfy7/local-party-next/commit/72297f1e80a546d5011effb0b679229ac4a3eef0)复用本地原生播放器。[会话重构 `14c9208`](https://github.com/hhfy7/local-party-next/commit/14c9208011df0ca6bdf8b921411f71f78a12f0cc)把临时地址和播放会话分开。YouTube 接入时保留房间快照和权限，另用官方播放器处理取流、广告和字幕。

## 实测怎样影响决定？

- **哔哩哔哩只给故障端换址。** [同一地址的双端对照](../../research/multi-video-sources/bilibili/logs/retained.jsonl)出现一端 206、另一端 403。全房换址会打断正常播放的一端。[新地址恢复](../../research/multi-video-sources/bilibili/logs/new-run.jsonl)和[再次失败](../../research/multi-video-sources/bilibili/logs/simulate.jsonl)两种结果都出现过，因此自动换址一次后提供手动重试。星靛对照仅覆盖可观察的前端行为，[证据边界](../../research/multi-video-sources/bilibili/README.md)中没有对其后台作推断。
- **YouTube 采用官方 API，密钥可选。** 公开元数据用于判断是否可以放入房间，观众登录 Cookie 不能替代项目凭据。未配置密钥时直接提示房主。[提案 0003](../proposals/0003-youtube-sync.md)保留了鉴权讨论、实现和合并提交。真实 YouTube 双端同步仍按[验收步骤](../TESTING.md#youtube-点播)复测。
- **抖音暂缓。** [两个样本的记录](../../research/multi-video-sources/youtube-douyin/logs/2026-12-12.jsonl)显示视频能在官方嵌入页内播放。测试工具能观察框内状态，普通房间页面没有获得可用的播放进度和控制接口。若以后有官方能力或获授权的可定位资源，再验证跨端播放、暂停、跳转和追赶。
