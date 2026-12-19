# 哔哩哔哩直连与播放地址刷新复测

[多视频源调研](../README.md) · [选片提案](../source-picker-v2.md) · [复测脚本](scripts/) · [原始记录](logs/)

> 本文记录接入前的实验。后续见[选片与换址决定](../../../history/2026-12-12-video-sources.md)和[真实房间验收](../../../testing/online.md#哔哩哔哩点播)。

2026-12-12 UTC，BV1B7411m7LV 第 1 P，aid 98647868，CID 168325345。调研材料和应用分开存放。这里只测试自有 HTML video 直连，未接入产品。

## 星靛同屏对照 · 从粘贴到出画

本次原站行为证据分三类，分别是用户已观察到的普通房间播放、公开前端代码、在本地模拟后端下复现的错误路径。未获得星靛生产后端源码或服务日志。

| 环节       | 现有证据                                                                                                                                                                                           | 不能由此确认                                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 房主粘贴   | [sync.js](https://niknight.cn/static/js/sync.js?v=2024110) 第 2821、2947–3014 行提取 URL，普通模式向配置的后端 POST /resolve，传 url、room、userId，成功读取 real_url 和 version                   | 该入口提取 HTTP(S) 链接，未验证其他输入形式 |
| 房间分发   | 成员接收 source_ready 或 source_snapshot 中的 video_data。常规 B 站详情页不在个人重解析名单。用户已观察到两端用同一条 CDN 链接                                                                     | 后台的具体播放接口、凭据、解析次数、缓存和续签策略  |
| 出画与同步 | [player.js](https://niknight.cn/static/js/player.js?v=20241203) 第 132–145 行将普通 URL 赋给 video.src 并尝试播放。房主广播 state 的时间、播放状态、缓冲和倍速，成员按状态跟随。浏览器自行拉取媒体 | 其他视频、网络和客户端是否都能直接播放              |

### 同一个 CID 为什么有不同文件

[NilBridge 的解析器](https://github.com/NilBridge/bilibiliParser/blob/3f513a08473109fa4bb4ab144ff170119a7defce/src/parser.js#L32-L34) 与 [历史样例](https://github.com/NilBridge/bilibiliParser/blob/3f513a08473109fa4bb4ab144ff170119a7defce/src/app.js#L12-L40) 展示的是 durl 数组，历史文件的 CID 为 292658193，与本次不同。只取文件名后缀不能确认星靛用了这个项目。

用 BV1B7411m7LV 查 x/web-interface/view，得到 aid 98647868、P1 CID 168325345。再用相同 avid 和 cid 查 x/player/playurl。以下是同一次调研的样本，不能当成固定映射。

| 播放参数                                                                               | 返回                      | 两端自然请求                         |
| -------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------ |
| qn=80、fnval=1，未传 html5                                                             | quality 16，-16.mp4       | 首次加载 403                         |
| 原项目 qn=1、type 为空、otype=json、platform=html5、high_quality=1                     | quality 16，-16.mp4       | 另一次签发可播 640×360，可跳转       |
| 仅把原项目 qn 改为 80                                                                  | quality 80，-208.mp4      | 可播 1920×1080。稍后同一地址重开失败 |
| [本次复测脚本](scripts/resolve.mjs)使用 qn=80、platform=html5、high_quality=1、fnval=1 | 样本为单段 durl、-208.mp4 | 同时保留成功和失败记录               |

文件名和接口画质不能证明浏览器可用，不能把 -16 直接改成 -208。判定直连成功需要两端实际解码、音频和跳到未缓冲位置后的新请求。无须在前端拼接 CDN 地址或改写请求头。

### work 房间测试

[双浏览器记录](logs/room.log)的 0 为房主，1 为成员，true 表示请求 URL 精确等于 Node 的返回值。每个数组依次是宽、高、暂停、秒数、静音、音量、已解码音频字节、视频帧、缓冲区间。点击前两端只缓冲到约 20 秒。点击后分别请求 bytes=100761600-125096321，均收到 206 并暂停在 483.5331 秒。恢复播放的两次独立采样为 485.801948 和 485.796349 秒，不能当作同步误差上界。[另一次音频测试](logs/evidence.txt)单独检查过两路非静音输出，原始音频不随仓库保存。

[房间复测脚本](scripts/room-test.cjs)只用于调研。两个浏览器选择相同的占位文件，测试脚本在各自页面把该文件的 Blob URL 替换为同一条真实 CDN 地址，仍由 work 的房主、播放器与 Socket.IO 同步控制。占位文件身份只供验证已有同步机制。首轮地址来自上表第三行，复测脚本默认用第四行。

## 403 与刷新机制

1. [星靛同步脚本](https://niknight.cn/static/js/sync.js?v=2024110) 第 1703–1739 行定义房主刷新请求，并有并发保护。它提交 room、userId、resumeTime。省略 resumeTime 时默认值为 0，成功分支没有直接设置播放器地址。第 2452–2514 和 2662–2691 行能接收带版本与进度的源并定位。没有公开证据证明后台会自动续签或这个 POST 在生产服务端的行为。
2. [播放器](https://niknight.cn/static/js/player.js?v=20241203) 第 255–258、280–302 行显示检测已暂停，重启也只停止定时器。[播放检查](https://niknight.cn/static/js/player_checked.js?v=20241203) 判断播放是否成功，未触发换源。主控心跳和 WebSocket 重连不负责媒体续签。成员单独解析的 [域名配置](https://niknight.cn/static/js/config.js?v=20260705) 中没有本次标准视频链接的域名。
3. [首次测试](logs/offline.log)和[重复测试](logs/offline-repeat.log)用原站前端与本地模拟后端复现三种 403。首播和成员失败的 mediaError 为 4，跳转失败为 2。各观察至少 15 秒，均无自动刷新。最后手动调用函数验证记录器能捕获请求。没有向星靛服务器发房间、解析或刷新请求。
4. [保留地址对照](logs/retained.jsonl)用前一轮保留的四个未改动签名地址做对照，ageS 取本地保存时间的近似值。7dbafa35b7cb6137 的两个请求相差 15 ms，同一完整 URL、同一来源与 Range，一个 206，一个 403。三个有失败端的组各重新解析一次，换源后三组均能跳至 465 秒。这个对照会再次点击播放。样本按先前结果选取，不能当成总体成功率。
5. [新地址恢复测试](logs/new-run.jsonl)从新解析开始。[旧地址恢复测试](logs/recovery.jsonl)从保留的旧地址开始。两次都遇到真实双端 403，均基于媒体 error 事件自动请求一次新地址，两个播放器各只点一次播放，恢复到 465 秒。两个时间是分别取样，不能作为同步误差。[模拟首次失败的测试](logs/simulate.jsonl)仅初始错误由本地模拟，后续使用真实 CDN。这次新 URL 仍返回 403，两端停止，没有继续重试。
6. [定时取样记录](logs/results.jsonl)用于对照新旧地址。id 为完整签名 URL 的 SHA-256 前 16 个十六进制字符。ttlS 来自 URL 的 deadline 参数。network 记录 Chromium 原始请求信息。拖动时取消起始 206 再请求后段可能出现 ERR_ABORTED，要看后续请求和解码数据。ERR_BLOCKED_BY_ORB 和 HTTP 403 可以同时出现。网页自身的 video.error 看不到准确 HTTP 状态，状态码来自测试用的开发者协议。
7. 两个 Chromium 进程在同一云环境，经环境网络代理访问；测试页来自本地 HTTP 源，媒体为 HTTPS。没有手写媒体请求头、替换签名域名、使用 B 站账号或用 Node 转发视频。网页没有 CORS 读取媒体的需求。当前样本不能确定 CDN 内部判定原因、跨公网 IP 表现、长片稳定性或移动浏览器自动播放策略。

## 复跑

从装有 @playwright/test 的 work 仓库根目录运行，`LAB` 指向[复测脚本目录](scripts/)。实测 Node 24.22.3、Playwright 1.65.1、Linux Chromium 156。可设置 PLAYWRIGHT_CHROMIUM 指向系统 Chromium。浏览器需支持 H.264 和 AAC。日志重定向到仓库外。每轮运行 [probe.mjs](scripts/probe.mjs) 都会产生真实媒体流量，建议先做单次测试。

```bash
LAB="$PWD/docs/research/multi-video-sources/bilibili/scripts"
node --use-env-proxy "$LAB/probe.mjs" --recover > /tmp/bv-one.jsonl
node --use-env-proxy "$LAB/probe.mjs" --simulate > /tmp/bv-sim.jsonl
TIMES=0,60,180,300 node --use-env-proxy "$LAB/probe.mjs" > /tmp/bv-series.jsonl
```

- --recover 首次直连若正常则不请求刷新。--simulate 将首条地址设为本地 403 来稳定触发一次恢复。两模式都在初次点击时设定 465 秒的追赶目标。只要一端报媒体错误 2 或 4，Node 就为该次故障最多重新解析一次，两端共用请求，已正常播放的端不换源。检查每条 join-result 的 ok、clicks、replaced、network、frames、audioBytes 和末尾 refreshes。
- 默认模式按相对启动秒数取样，每轮解析一个候选地址。首次双端播放且跳转到 240 秒成功的链接作为基准。后续用新上下文重开该地址，另外保留原页面做跳转到 465 秒的对照。检查 before 和新 Range 确认目标是否还未缓冲。无成功基准则只记录新地址。默认模式各步骤主动点击，不能用它判断自动播放。
- 仅复跑星靛离线测试才需要以下两条命令，另需 bash、curl、sha256sum 和 ffmpeg。[prepare.sh](scripts/prepare.sh) 从官网取公开脚本，按[哈希清单](scripts/scripts.sha256)校验版本后用仓库小视频生成本地长片。若版本更新导致哈希不符，先审阅变更再测试。[niknight.cjs](scripts/niknight.cjs) 本地模拟 API、WebSocket 与媒体，不验证生产后端。

```bash
bash "$LAB/prepare.sh"
node "$LAB/niknight.cjs"
```

### 可选的现有房间复测

从根目录、装好项目依赖后，在两个终端按 [Playwright 配置](../../../../playwright.config.ts) 分别启动测试服务。端口要空闲，不要同时运行项目 E2E。下方命令适用于 Bash。

```bash
# 终端一
PORT=4310 pnpm --filter @local-party/server exec node --import tsx src/app.ts
# 终端二
PORT=4310 pnpm --filter @local-party/client exec vite --host 127.0.0.1 --port 4311 --strictPort --bypass-lock
# 终端三
node --use-env-proxy docs/research/multi-video-sources/bilibili/scripts/room-test.cjs > /tmp/bv-room.log
```

两端未就绪时脚本会超时。先看首个媒体请求，再看媒体元素，不把超时直接归因于同步失效。CLI 单独运行 [resolve.mjs](scripts/resolve.mjs) 仅输出脱敏元数据，真实地址只供脚本在内存中使用，禁止提交签名参数。

## 接入 work 时需要处理的边界

保留 BV、CID、分 P 和播放快照作为同一部视频的上下文。给临时地址单独编号。当前 [useVideoSync.ts](../../../../packages/client/src/features/player/useVideoSync.ts) 检测到 URL 改变会发送 update_media 清空媒体，刷新时必须避开换片语义。播放器上报当前媒体版本、地址版本及错误，后端校验成员和当前版本，同一故障只刷新一次。仅失败端加载新地址，等 metadata 后按最新快照定位并恢复暂停或播放状态。丢弃过期回包。新地址仍失败时停止自动重试并提示用户。不要把标称有效期当作可播放保证。

## 公开资料与解释限制

- [NilBridge 的历史 Node 实现](https://github.com/NilBridge/bilibiliParser/blob/3f513a08473109fa4bb4ab144ff170119a7defce/src/parser.js#L32-L34) 用 html5、high_quality=1、qn=1。这里改用 qn=80、fnval=1。文件名相似无法证明两个项目共用后端。重取媒体地址算一次解析流程，脚本每次先查 view，再查 playurl；生产服务可复用已核实的 aid 和 cid。
- [yt-dlp #18141](https://github.com/yt-dlp/yt-dlp/issues/18141#issuecomment-7500492824) 和 [Bilibili-Evolved #5857](https://github.com/the1812/Bilibili-Evolved/issues/5857#issuecomment-6995415359) 讨论了不同 CDN 对开放范围请求的处理，以及网络环境差异。讨论涉及下载器和其他媒体，不能套作该 MP4 的确定规则。
- 两种域名的行为有差异。测试中发现 mirrorakam 返回 403 并带 text/html，浏览器可能同时报告 ORB。mirrorcosov 有过 206 和 403。即便请求起始位置、来源和 URL 相同，两端也可能收到不同响应。现有样本不足以设定固定换源周期或推断可用率。归档不含临时签名 URL、媒体或第三方源代码。
