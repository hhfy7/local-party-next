# 测试与验收

在根目录执行 `pnpm verify` 复现完整门禁。移动视口与触屏输入由 Chromium 模拟；iOS WebKit、Android 实机、后台回收和不同运营商之间的连接需要相应设备另行验证。

首次运行浏览器测试前执行 `pnpm test:install`。测试使用项目固定版本的 Chromium；所有浏览器 E2E 使用项目固定的完整 Chromium 无头模式。默认单 worker，避免并行的多人解码与性能测试互相影响稳定播放采样。服务端与客户端使用专用测试端口 4310、4311，独立启动及关闭，不接触已开启的开发房间。浏览器测试使用独立进程的内存 SQLite，生产冒烟与性能探针各用独立临时目录中的 SQLite 文件。浏览器测试的口令仅用于绑定回环地址的测试服务。落盘、互斥与故障恢复用独立临时文件或卷。

| 命令                               | 验证                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------- |
| `pnpm lint`                        | 项目文档的相对链接、各包 ESLint、客户端／服务端／E2E TypeScript 检查                   |
| `pnpm test:unit`                   | 生命周期、播放策略、声明协议与状态、完整文件接收及权限                                 |
| `pnpm test:no-p2p`                 | 非传输 E2E：房间、播放、字幕、移动布局及性能不变量                                     |
| `pnpm build`                       | 各包生产构建，后端输出不包含测试                                                       |
| `pnpm test --grep P2P --workers=1` | 真实 DataChannel，小文件完整性、取消重试、128–516 MiB 存储、导出校验、多成员排队及释放 |
| `pnpm test`                        | 全部 E2E                                                                               |
| `pnpm perf:room`                   | 构建后运行生产页面的性能探针，见 [性能规范](PERFORMANCE.md)                            |

CI 在 work 和 master 上执行 lint、单元测试、非 P2P E2E、构建、生产 smoke、P2P E2E、容器构建及容器 smoke；只有 master 完整验证后可进入部署。失败保存 trace 和截图。移动布局测试以可触达、焦点、视口几何与功能断言为准；附加截图用于诊断，不用不同操作系统字体和光栅化结果当作功能失败。

## 场景验收

用独立的浏览器上下文模拟各成员；同配置下普通标签页共享成员身份，会触发连接替换。

- 房间：总数含房主，第七人可加入，第八人被拒，空位可重入。建房、邀请失效后改密、从首页/链接加入、修改昵称、手动离开、短断后恢复、5 秒后房主移交。刷新后已有聊天仍显示正确归属。[邀请与回房](../e2e/specs/auth-security.spec.ts)从首页粘贴同号旧场链接，核对普通与免密邀请均被拒，手机按新邀请入房再回房仍保留同一代号。[迟到的确认](../packages/client/src/features/room/__tests__/roomRequests.test.ts)不得影响同号新场。
- [聊天确认与去重](../packages/server/src/__tests__/unit/chatHandler.test.ts)覆盖消息滚出可见历史后重试。浏览器[百条聊天回归](../e2e/specs/performance.spec.ts)逐条等待服务端确认、输入框清空，再提交下一条，最后核对消息总数和输入时的渲染开销。
- 选片见 [链接与换片](../e2e/specs/online-video.spec.ts)、[过时回复](../packages/client/src/features/player/__tests__/SourcePicker.test.tsx) 和 [本地拖放](../e2e/specs/room-interaction.spec.ts)。验证粘贴到房间会识别，粘贴到聊天只保留草稿，取消预览或拒绝替换不会中断原片。常规回归使用受控的平台响应、封面和 MP4。
- 播放：相同文件的 play/pause/seek、按住并拖动时两端均保持播放、松手单次跳转、暂停时点选、取消拖动、画面与时间轴上长按方向键只在抬键时同步一次、反向微调和失焦取消、中央双击全屏、两侧跳过、本地暂停及追赶；快速连续播放/暂停的延迟原生事件及被中止的播放 Promise 不应导致误脱离或误报权限受限。同名同大小的不同影片不能跟随旧命令；换片/取消/恢复时旧 Worker 不回写。已有字幕的晚加入和重连应取得字幕，换片清除旧字幕。ASS 导入验证晚加入成员的实际活动字幕、时间、换行及对齐，个人字幕开关互相独立。
- 传输：房主可连续向两批成员各发两份邀请，每人单独响应。接受、拒绝、取消、重新分享、断线、进度停止、成功的完整哈希确认；129 MiB 禁用 OPFS，分别让 IndexedDB 的 1 字节试写和首批实际写入失败，第三次接收成功，检查三笔历史任务；130 MiB 从系统选择器入口取消后重选，验证已选文件在换片后仍然完整，并测试校验失败保留原文件。自动化以真实 FileSystemFileHandle 代替操作系统的选择对话框；132/516 MiB 验证 OPFS；256 MiB 通过浏览器下载并独立比对导出文件的 SHA-256。换片或关闭文档后验证回收。传输中的聊天及播放保持可操作。
- 设备：320px 短屏、手机、平板和桌面；标签切换、软键盘、安全区、横屏、触摸、键盘焦点、Escape、中文输入法和减少动态效果。
- 浏览器与网络：利用浏览器自动化测试本地视频格式、后台恢复、文件系统权限、常用大小的文件和可控的连接中断与恢复；组合负载性能按[性能规范](PERFORMANCE.md)测量。同机 Chromium E2E 验证流程与字节完整性，移动视口、CPU 与网络模拟不代表所有设备或 NAT 环境的实际表现。不要求实体设备或跨公网测试。

额外的大文件档位可用 `P2P_LARGE=1 pnpm test --grep "P2P (1024|4096)MiB" --workers=1` 复测 1 GiB 和 4 GiB 加 1 字节。预留至少 10 GiB 本地磁盘。

测试使用工程自带小 MP4。大文件用例通过追加合法 MP4 free box 扩展体积，覆盖全量 I/O 和存储路径，而不是模拟高分辨率解码负载。

## 管理与存储回归

- [管理页](../e2e/specs/admin.spec.ts)验证匿名拒绝、写操作来源、登录和退出、无观影连接、刷新和窄屏返回、断网禁用关房、关房响应丢失后只读查询、两端退出、其他标签页的回房入口清理与旧邀请失效。四个浏览器上下文先入房播放，模拟单个解码器等待，再打开管理页查异常与恢复。另以 132 MiB 影片在两人接收、一人排队时关房，核对四端退出、三笔取消和排队成员未被递补。
- [服务端](../packages/server/src/__tests__/unit/admin.test.ts)覆盖独占、版本 1 原地升级保留旧事件、版本不匹配、倍速与反馈过期时的房主进度、模拟时间清理、同号新场、同数量换人或重试、两笔传输加一笔排队时并发关房、写入失败及恢复。播放器和接收端分别用受控时钟验证缓冲、纠偏、补报和写入停滞的边界。
- [生产恢复探针](../e2e/smoke/database.mjs)在关房意图提交后直接结束子进程。重开原库后核对实际结束时间未知、操作未确认，再备份、恢复到新文件并重复核对。单独执行用 `pnpm build && node e2e/smoke/database.mjs`。

## 哔哩哔哩点播

[服务端单测](../packages/server/src/__tests__/unit/sourceHandler.test.ts) 覆盖输入、权限、过期候选、换片、并发刷新去重、请求与成员统计、首帧恢复到实际跟随的耗时。[播放器单测](../packages/client/src/features/player/playback/PlaybackController.test.ts) 验证换址期间的原生事件隔离、恢复、移交和旧请求失效。[快照测试](../packages/client/src/stores/__tests__/useAppStore.test.ts) 覆盖重连、字幕更新和同一影片新版本的地址选择。`pnpm test online-video` 从正常选片入口运行[浏览器回归](../e2e/specs/online-video.spec.ts)。Playwright 的测试服务预加载[平台响应样本](../e2e/fixtures/bilibili.mjs)，浏览器以工程 MP4 模拟 CDN 的 206 和 403，不依赖平台在线。双端用例还会从管理页核对单端换址恢复与首次共同开播的时间线，并检查管理响应不含片名、候选封面、视频 ID 和播放地址。取消自动识别后的预览只留下识别结果，不显示放映进度。`pnpm test online-video --grep 看板区分` 单独复测来源筛选、成员加载失败与手动重试、换片失败保留原进度、窄屏展示和关房后的匿名历史。

可选真实网络验收在 `pnpm build` 后运行 `node e2e/smoke/bilibili.mjs`。若 Node 环境需使用已有 HTTP 代理，可加 `--use-env-proxy`。脚本启动临时生产房间，用两个 Chromium 上下文从粘贴视频链接开始，检查首播、音视频解码、同步暂停、跳至约 82% 的未缓冲位置和恢复播放。可指定另一条公开长视频链接，例如 `node e2e/smoke/bilibili.mjs https://www.bilibili.com/video/BV1PnnK61E6r/`。只打印状态码、字节区间和解码统计。会产生真实流量，不纳入 CI。

2026-12-12 在同一云环境使用生产构建复测，两个 Chromium 会话均通过房间界面选片或跟随。默认样本 `BV1B7411m7LV` 第 1 P 解码为 1080p，跳至约 484 秒。`BV1PnnK61E6r` 返回单段 `mp4720`，首次未在 20 秒内双端就绪，复测两端均解码为 720p，跳至约 4514 秒。两条样本跳转时均收到新的 206 响应并恢复音视频播放。换用自动识别入口后再次验证 `BV1PnnK61E6r`，预览时房主浏览器成功解码封面，成员尚未加载影片。确认后两端均解码 720p 并通过同步暂停、跳转和恢复播放。这些结果无法推断跨公网、真机或整片播放的稳定性。平台限制和故障样本见[前期调研](../research/multi-video-sources/bilibili/README.md)。

## 生产与组合负载

- `pnpm smoke:production` 使用真实生产 bundle，验证入口及 JS/CSS、观影和管理深链路、未登录管理接口、Socket 建房/加入、聊天确认、刷新恢复；环境变量 `SMOKE_COMMIT` 可强制检查完整构建哈希与干净状态。
- 构建同标签的两张 Docker 镜像后，`pnpm smoke:container <TAG>` 启动独立临时网络、随机本机端口和测试容器，使用真实 Nginx 与 Node 服务和一次性随机口令验证管理登录与退出。停服后用新容器挂载同一临时卷，验证场次已中断且房间没有恢复，完成后清理测试容器、网络和卷。
- `PERF_REPEATS=5 PERF_OUTPUT=report.json pnpm perf:room` 重复采样生产 UI。 `PERF_COMBINED_OUTPUT=combined.json pnpm perf:combined` 生成实际 1080p 与 4K H.264 影片并覆盖 CPU / HTTP 网络节流、DataChannel、大文件、解码与磁盘释放，需 FFmpeg（libx264）。
- 系统 Chromium 可通过 `PLAYWRIGHT_CHROMIUM` 用于局部非 P2P 调试；质量门禁使用项目安装的完整 Chromium。禁止使用模拟 DataChannel 结果替代真实传输。

`pnpm review:cinema` 从生产包创建真实四人房间、加载本地影片并拍摄双主题入口、候场、观影、分享、沉浸、手机及极短屏。可通过 `CINEMA_SCREENSHOTS` 指定输出目录、`CINEMA_VIDEO` 指定本地演示视频（默认工程的测试 MP4）。截图是实际浏览器结果，不作为跨系统像素比对门禁。
