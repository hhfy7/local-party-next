# 安卓手机能把 Local Party 安装到桌面吗？

2026-12-21 · 本地版本 `69d2395` · Linux、Node.js 24.24.0、Chrome for Testing 160.0.8195.19。线上构建时间为 2026-12-21 19:27:40（北京时间）。本次只做调研和临时构建对照。

## 结论

可以沿用[线上首页](https://121.43.243.165/local-party/)的 HTTPS 和公网 IP。只想留一个图标时，可在支持的浏览器菜单里选「创建快捷方式」或「添加到桌面」。要让 Chrome 主动提供 PWA 安装入口，当前版本还缺少 Web 应用清单和配套图标。

建议让桌面图标始终打开 `/local-party/`。用户提供的手机截图显示「原场次已结束」。带场次参数的房间链接适合当次邀请，长期保存会重新打开已结束的场次。朋友点新邀请时仍应进入链接指定的房间。

## 线上检查

- [GeoCerts](https://www.geocerts.com/ssl-checker) 检查公网 IP 的 443 端口，返回 IP 匹配、证书有效、中间证书齐全。签发方为 Let's Encrypt YE1，报告有效期为 2026-12-19 至 2026-12-25。项目所有者确认手机显示连接安全，未跳过警告。云端代理会替换证书，不能用它的签发方判断源站。未核实服务器的自动续期配置。
- 公开首页和测试房间路径均返回 200。两页共用入口脚本，HTML 只有网页图标，没有 `rel="manifest"`。与[入口模板](../../../packages/client/index.html)、[生产路径](../../../packages/client/vite.config.ts)和[房间页响应](../../../packages/server/src/application.ts)一致。检查无需使用真实邀请参数。
- [IP 地址匹配规则](https://www.rfc-editor.org/rfc/rfc9525.html#section-6.4)要求证书的 IP 地址与访问地址完全一致。[Let's Encrypt 的 IP 证书](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability/)有效期为 160 小时，部署需及时续期并让 HTTPS 服务加载新证书。复测时查看当前证书和[手机浏览器的安全状态](https://support.google.com/chrome/answer/95617?hl=zh-Hans&co=GENIE.Platform%3DAndroid)。

## 本地对照与复测

构建前端，在副本里为入口 HTML 添加指向 `/local-party/app.webmanifest` 的清单链接。清单使用 `name` 和 `short_name` 为 Local Party，`id`、`scope`、`start_url` 均为 `/local-party/`，`display` 为 `standalone`。在 `icons` 中列出 192×192 和 512×512 两张正方形 PNG 测试图。未注册 Service Worker，未测离线功能。

分别用项目服务端加载原构建和副本。在回环地址上以普通浏览器配置打开首页和测试房间页，使用 390×844 触屏模拟。用 Chrome 开发者工具的 Application → Manifest 核对解析结果，或调用 `Page.getAppManifest` 和 `Page.getInstallabilityErrors`。在导航前监听 `beforeinstallprompt`。

| 样本 | 首页与房间页的结果 |
| --- | --- |
| 原构建 | 两页均报告 `no-manifest`。 |
| 临时副本 | 清单和两张 PNG 均返回 200。两页均解析为独立窗口，启动路径指向首页，安装错误列表为空，均观察到安装事件。 |

[Chrome 安装提示条件](https://web.dev/articles/install-criteria)还涉及未安装、用户交互与浏览时长。文档列出至少点按一次、累计浏览至少 30 秒。浏览器决定何时提示，手动保存快捷方式无需等待提示。联机观影依赖房间服务，安装本身不提供离线观影能力。

## 实施复测

2026-12-21 在 `51bb12c` 基础上接入[应用清单](../../../packages/client/public/app.webmanifest)。启动地址和范围相对于清单文件解析，生产环境均为 `/local-party/`。图标使用现有三色标志，另提供留出裁切空间的 Android 图标。

用 Chrome for Testing 160 的独立用户目录从带测试场次的房间路径执行本地安装，两页的安装检查均无错误。通过开发者协议启动两次，第一次进入首页并创建房间，关闭后再启动仍进入首页。该桌面测试环境默认在标签页打开，选择独立窗口后两次启动都符合 `display-mode: standalone`。这项桌面复测无法确认特定手机浏览器的安装菜单与最终窗口形式。

## 从桌面启动时的深蓝方块

2026-12-21 对照 `3a76858` 和项目所有者提供的安卓录屏（720 × 1280，约 24 帧/秒）。约 0.46 秒桌面图标开始放大，0.50 秒出现浅色底上的深蓝方块。0.75 秒方块宽约为手机可见宽度的六成。约 0.78 秒已能看到首页，方块仍叠在海报下沿和表单上，约 1.03 秒消失。这次录屏无法确定安装所用的浏览器、版本或启动方式，时长仅代表这一次打开。

录屏时，[应用清单](../../../packages/client/public/app.webmanifest)的启动背景与[浅色首页](../../../packages/client/src/styles/tokens.css)同为 `#f5f9ff`，而[图标](../../../packages/client/public/icon-512.png)自带 `#152b45` 方形底色。[Android 启动画面](https://web.dev/learn/pwa/web-app-manifest#splash_screens)可由系统和浏览器根据清单生成。方块外观与图标一致，网页无法指定桌面窗口的缩放曲线、图标显示尺寸或淡出时长。

[原速与四分之一速对比样片](2026-12-21-android-pwa.mp4)按录屏节奏模拟，首页取自本地生产构建，桌面、系统栏和转场为示意。左栏展示改动前的效果。项目所有者[选定方案 B](../../decisions/README.md#从桌面启动)，未增加网页等待时间。

- A 适配录屏中的浅色首页。普通和可裁切图标都用启动背景色，三色标志占图标宽度约 56%，靠留白减小视觉尺寸。桌面图标也会变浅。
- B 保留现有图标，只把清单的 `background_color` 改成三张图标共用的深蓝底色 `#152b45`。样片中的图标与启动背景融为一体，切到浅色首页时全屏亮度变化更大。

复测时先确认设备已应用新清单和图标，再在同一台手机上分别测试浅色、深色首页，以及完全关闭后启动和从后台恢复。对照桌面图标可辨性、启动方块边缘、首页出现时的亮度变化，确认没有第二段开屏等待。

## 安卓安装与重新启动

1. 在普通窗口打开首页，检查地址栏安全状态。从浏览器菜单分别记录能否[创建快捷方式](https://support.google.com/chrome/answer/15085120?hl=zh-Hans&co=GENIE.Platform%3DAndroid)和[安装 Web 应用](https://support.google.com/chrome/answer/9658361?hl=zh-Hans&co=GENIE.Platform%3DAndroid)。
2. 用 Chrome 和目标手机自带浏览器分别从首页、房间页测试。关闭后从桌面启动，确认独立窗口、图标、首页路径及没有过期邀请参数，再验证新邀请能正常打开。
3. 单独记录浏览器版本和最终得到的入口。[Android 安装方式](https://web.dev/learn/pwa/installation#android_installation)因浏览器和设备而异，无法生成 WebAPK 时可能只创建快捷方式。本地检查没有验证安卓安装结果。
