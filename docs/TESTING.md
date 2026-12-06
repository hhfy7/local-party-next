# 测试与验收

首次运行浏览器测试前执行 `pnpm test:install`。测试使用项目固定版本的 Chromium；P2P 使用完整 Chromium 无头模式，其他 E2E 使用 headless shell。服务端与客户端使用专用测试端口 4310、4311，独立启动及关闭，不接触已开启的开发房间。

| 命令                               | 验证                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| `pnpm lint`                        | 各包 ESLint、客户端／服务端／E2E TypeScript 检查                               |
| `pnpm test:unit`                   | 生命周期、播放策略、声明协议与状态、完整文件接收及权限                         |
| `pnpm test:no-p2p`                 | 非传输 E2E：房间、播放、字幕、移动布局及性能不变量                             |
| `pnpm build`                       | 各包生产构建，后端输出不包含测试                                               |
| `pnpm test --grep P2P --workers=1` | 真实 DataChannel，小文件完整性、取消重试、128/132/516 MiB 边界、四人排队及释放 |
| `pnpm test`                        | 全部 E2E                                                                       |
| `pnpm perf:room`                   | 构建后运行生产页面的性能探针，见 [性能规范](PERFORMANCE.md)                    |

CI 在 work 和 master 上执行 lint、单元测试、非 P2P E2E、构建、生产 smoke、P2P E2E、容器构建及容器 smoke；只有 master 完整验证后可进入部署。失败保存 trace 和截图。移动布局测试以可触达、焦点、视口几何与功能断言为准；附加截图用于诊断，不用不同操作系统字体和光栅化结果当作功能失败。

## 场景验收

用独立的浏览器上下文模拟各成员；同配置下普通标签页共享成员身份，会触发连接替换。

- 房间：建房、邀请失效后改密、从首页/链接加入、修改昵称、手动离开、短断后恢复、5 秒后房主移交。刷新后已有聊天仍显示正确归属。
- 播放：相同文件的 play/pause/seek、快速拖动、本地暂停及追赶；同名同大小的不同影片不能跟随旧命令；换片/取消/恢复时旧 Worker 不回写。已有字幕的晚加入和重连应取得字幕，换片清除旧字幕。
- 传输：接受、拒绝、取消、重新分享、断线、进度停止、成功的完整哈希确认；大于 128 MiB 时检查浏览器私有临时文件，换片后释放。传输中的聊天及播放保持可操作。
- 设备：320px 短屏、手机、平板和桌面；标签切换、软键盘、安全区、横屏、触摸、键盘焦点、Escape、中文输入法和减少动态效果。
- 浏览器与网络：利用浏览器自动化测试本地视频格式、后台恢复、文件系统权限、常用大小的文件和可控的连接中断与恢复；组合负载性能按[性能规范](PERFORMANCE.md)测量。同机 Chromium E2E 验证流程与字节完整性，移动视口、CPU 与网络模拟不代表所有设备或 NAT 环境的实际表现。不要求实体设备或跨公网测试。

测试使用工程自带小 MP4。大文件用例通过追加合法 MP4 free box 扩展体积，覆盖全量 I/O 和存储路径，而不是模拟高分辨率解码负载。

## 生产与组合负载

- `pnpm smoke:production` 使用真实生产 bundle，验证入口及 JS/CSS、深链路、Socket 建房/加入、聊天确认、刷新恢复；环境变量 `SMOKE_COMMIT` 可强制检查完整构建哈希与干净状态。
- 构建同标签的两张 Docker 镜像后，`pnpm smoke:container <TAG>` 启动独立临时网络、随机本机端口和测试容器，使用真实 Nginx 与 Node 服务执行同一 smoke，完成后只删除测试容器及网络。
- `PERF_REPEATS=5 PERF_OUTPUT=report.json pnpm perf:room` 重复采样生产 UI。 `PERF_COMBINED_OUTPUT=combined.json pnpm perf:combined` 生成实际 1080p 与 4K H.264 影片并覆盖 CPU / HTTP 网络节流、DataChannel、大文件、解码与磁盘释放，需 FFmpeg（libx264）。
- 系统 Chromium 可通过 `PLAYWRIGHT_CHROMIUM` 指定用于非 P2P 浏览器测试；真实 P2P 使用项目安装的完整 Chromium。禁止使用模拟 DataChannel 结果替代真实传输。
