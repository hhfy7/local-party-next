# Chrome 和 Safari 能一起看吗？哪些地方值得先补测试？

2027-01-02 · Local Party Next `master`，拉取后基准 `0fef539`。初次调查基于该版本。后续已接入的检查与运行方式见[WebKit 兼容性](../../TESTING.md#webkit-兼容性)，其余版本策略与测试安排均为建议。

**复测结论。** 直传和续传有两个独立问题。Linux WebKit 在本机只有 mDNS 地址时建连超时。给测试页面增加本机 STUN 后，两种混合方向都传完了同一份 MP4，WebKit 双端也通过了刷新重收。IndexedDB 首块读错与应用在同一事务试写并删除 Blob 有关，拆开后续传通过。原公网配置和真实 Safari 仍需分别验收。下表保留改动前的原始观察。

“兼容”在这个项目里有三种不同的判据。

| 问题 | 怎么区分 | 本次判断 |
| --- | --- | --- |
| 端到端互操作性 | Chrome 当房主、另一端当成员，交换角色后能否同步和互传？ | 优先。朋友常用不同设备，能进同一个房间只说明第一步成功。 |
| Web API 版本兼容性 | 同一生产包在旧版和新版上，特定 API、选择器或控件是否失效？ | Chrome 113 已复现两处。Safari 旧版按兼容数据推断。 |
| 测试可移植性 | 失败发生在用户点击前、浏览器权限设置时，还是点击之后？ | 现有自动复制用例在 WebKit 里被测试前置条件拦住。 |

## 实测范围

Debian 13 x86-64，Node 24.24.0，pnpm 12.31.0，Playwright 1.66.0，单 worker、无头、独立浏览器上下文、本机服务。使用 Chrome for Testing 159.0.8154.112、项目 Chromium 160.0.8195.19、Playwright WebKit 27.2（Linux WPE，构建 2405）。另用 Chrome for Testing 113.0.5672.63 做旧版对照。[Playwright 对 WebKit 的说明](https://playwright.dev/docs/browsers)明确指出它与 Apple Safari 有版本和系统媒体能力差异。没有测试 macOS Safari、iPhone、iPad、Android 真机或跨公网。

[正式配置](../../../playwright.config.ts)只定义 Chromium，安装脚本也只装 Chromium。下表每格为同一条现有用例的一次运行，手机尺寸只代表布局条件。B 站用离线接口与分段响应，YouTube 使用替身 iframe，均播放工程样片。结果不代表真实平台可达性、整片稳定性或用户成功率。

| 现有场景 | Chrome 159 | Chromium 160 | WebKit 27.2 |
| --- | --- | --- | --- |
| [候场打开外观，四种窗口尺寸](../../../e2e/specs/screening-entry.spec.ts#L413) | 通过 | 通过 | 通过 |
| [自动复制、外部打开、入房与草稿](../../../e2e/specs/screening-entry.spec.ts#L636) | 通过 | 通过 | 授权步骤报错，未执行复制 |
| [剪贴板不可用时手动复制](../../../e2e/specs/screening-entry.spec.ts#L704) | 通过 | 通过 | 通过 |
| [同片跟随，房主后退后成员暂停](../../../e2e/specs/multiplayer.spec.ts#L496) | 通过 | 通过 | 通过 |
| [B 站分 P、字幕、同步、移交、切本地](../../../e2e/specs/online-video.bilibili.spec.ts#L76) | 通过 | 通过 | 通过 |
| [YouTube 同步、跳转、追赶和移交](../../../e2e/specs/online-video.embed.spec.ts#L413) | 通过 | 通过 | 通过 |
| [P2P 接收、刷新、重新接收和定位](../../../e2e/specs/p2p.spec.ts#L768) | 通过 | 通过 | 首次接收前建连超时 |
| 通过数 | 7/7 | 7/7 | 5/7 |

### 一份文件和两份文件，结果不同

另做混合引擎实验，使用 `e2e/test-assets/small-video.mp4`，987,616 字节，H.264 High 1920 × 1080，AAC LC。两端各自选片时，Chrome → WebKit 和 WebKit → Chrome 均达到「2/2 可播放」。房主点击播放后，成员画面尺寸正确、未静音、进度超过 0.3 秒。暂停后跳到第 5 秒，成员误差小于 0.25 秒。这是短流程检查，未测长期漂移或扬声器实际出声。

仅房主选片、成员点「接受」时，两个混合方向及 WebKit → WebKit 都约 45 秒超时。三次均为 `host_only`，offer 和 answer 已转发，两次重试，两端各转发 3 个候选，确认 0 字节。失败发生在[建连](../../../packages/client/src/features/transfer/DirectConnection.ts#L82)阶段，尚未涉及文件写入或解码。用户仍能各自打开同一文件。

**独立对照。** 两个同源空白页用不同上下文，各建一个 `RTCPeerConnection({ iceServers: [] })`，一端创建有序 DataChannel。测试进程直接交换 SDP 和 ICE 候选，通道打开即发送短文本，观察接收端 45 秒。无应用、Socket.IO、外部 STUN 或文件读写。两组各端都只见一个 mDNS host 候选。Chrome 双端约 195 毫秒收到消息，WebKit 双端到约 45.3 秒 ICE 仍为 `new`。单次用时只用于区分是否连通。

**地址发现对照。** 只给空白页的 WebKit 端配置一个绑定在 `127.0.0.1` 的 STUN 服务。它收到 Binding 请求后返回实际来源地址和端口，浏览器多得到一个 `srflx` 候选。WebKit 双端、WebKit → Chromium、Chromium → WebKit 分别约 62、28、278 毫秒收到文本。实验没有重写候选或转发文件。结果把障碍缩小到本机地址发现和可达性，无法据此区分 Linux 解析服务与 WebKit 实现。

**房间复测。** 在原公网列表后追加同样的[本机 STUN](../../../e2e/fixtures/udp-network.ts)，只作用于直传诊断的 WebKit 页面。两个混合方向的接收文件都与源文件 SHA-256 一致，播放、暂停和跳转通过。WebKit 双端第二次接收后恢复到第 5 秒，双方均可播放。保留[应用的直连与重试策略](../../architecture/transfer.md)。按[测试说明](../../TESTING.md#webkit-兼容性)关闭本机 STUN 即可对照原有配置。跨网可达性和真实 Safari 尚未验证。

### 能复制的页面也可能测不下去

[现有测试](../../../e2e/specs/screening-entry.spec.ts#L644)预授 `clipboard-write` 时 WebKit 报 `Unknown permission`，按钮尚未点击。另一次取消预授权，WebKit 真实点击「邀请朋友」，出现复制成功提示，在聊天输入框按 Ctrl+V，粘贴值与房间 URL 全等。这个对照验证了无密码房的复制，未覆盖整个邀请用例或 iOS 系统剪贴板。

[邀请实现](../../../packages/client/src/features/room/RoomInviteButton.tsx#L11)已经在点击期间把待签发链接交给 ClipboardItem，并提供手动复制。保留 Chromium 检查 MIME 类型，跨引擎另测点击、粘贴、入房和拒绝权限时的手动路径。方向模拟也要分开，[旋转助手](../../../e2e/fixtures/online.ts#L134)直接依赖 Chromium 的 CDP。

## 生产包的两个版本缺口

Vite 8.4.2 在[客户端配置](../../../packages/client/vite.config.ts)下解析出的 JS 和 CSS 目标均包含 Chrome 111、Safari 16.4、iOS 16.4。构建能转换语法，无法保证浏览器提供这些 DOM 和 Web API。用同一份生产构建、相同本机后端对照，未修改设备设置。

| 场景 | Chrome 113 实测 | Chrome 159、WebKit 27.2 对照 | 版本依据 |
| --- | --- | --- | --- |
| 外观、Esc、粘贴 | 能建房。点外观 350 毫秒后面板仍为 `opacity: 0`。按 Esc 和派发 paste 事件分别出现无效选择器异常 | 面板可见，两个事件均无异常 | [Popover 状态选择器](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/:popover-open)从 Chrome 114、Safari / iOS 17 支持 |
| 进入管理页 | 显示「无法连接管理服务」，发往管理 API 的请求数为 0 | 均发出 1 次请求后显示管理口令输入框。单独隐藏 WebKit 的 `AbortSignal.any` 也复现 0 请求和相同提示 | [AbortSignal.any](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/any_static)从 Chrome 116、Safari / iOS 17.4 支持 |

- [外观](../../../packages/client/src/components/ui/Appearance.tsx#L16)使用原生 popover。[弹层样式](../../../packages/client/src/components/ui/overlays.css)把普通对话框的打开规则和 `:popover-open` 放在同一选择器列表，旧浏览器可能连普通弹窗的显示规则也丢掉，需单测打开效果。[Esc](../../../packages/client/src/features/room/useRoomLayout.ts#L95)和[全局粘贴](../../../packages/client/src/features/player/useSourcePicker.ts#L135)直接查询该伪类，遇到未知选择器时 [querySelector 会抛异常](https://developer.mozilla.org/en-US/docs/Web/API/Document/querySelector)。[待播](../../../packages/client/src/features/player/UpNext.tsx#L32)也有同类调用，未实测该分支。
- [管理页加载](../../../packages/client/src/features/admin/useAdminSnapshot.ts#L44)传入取消信号，[请求函数](../../../packages/client/src/features/admin/api.ts#L41)在 fetch 前组合页面取消与 8 秒超时。接口缺失被统一捕获为连接失败。影响管理入口，普通观影不走这段逻辑。
- 版本数据取自 [MDN Browser Compat Data 8.1.14](https://registry.npmjs.org/@mdn/browser-compat-data/8.1.14) 的 `css.selectors.popover-open`、`api.HTMLElement.showPopover`、`api.AbortSignal.any_static`。这些值仅说明已识别 API 的边界。尚无全站最低版本验收结果，也没有活跃用户版本分布。

## 大文件需要单独看存储模式

[接收器](../../../packages/client/src/features/transfer/FileReceiver.ts#L251)以 128 MiB 为界。更大的文件才进入站点暂存或指定保存位置。Safari 缺少 `showSaveFilePicker` 时，界面会隐藏指定位置的入口，仍可走站点暂存和[下载导出](../../../packages/client/src/utils/fileHelpers.ts#L22)。此次 WebKit 中该接口缺失，但可见 `navigator.storage.getDirectory`。仅检查函数存在无法预测写入结果。

下列[事务和恢复实验](../../../e2e/specs/resume-storage.spec.ts#L160)直接调用接收器，绕开 WebRTC。声明大小 132 MiB，只写少量 1 MiB 数据块，没有传完整部影片。它们独立于上表七条场景。

| WebKit 条件 | 观察 | 能得出的结论 |
| --- | --- | --- |
| Playwright 默认非持久上下文 | 两条用例均在打开接收器时返回 UnknownError。分开探测，获取 OPFS 文件句柄和 IndexedDB Blob 试写均失败。 | 需测受限存储时的提示和替代路径，不能直接推断 iOS 私密浏览表现。 |
| 全新持久上下文，启用 OPFS | 文件句柄、Worker 试写、Blob 探针成功。OPFS 事务中止、损坏回退、刷新恢复与清理用例通过。 | 此环境下首选存储路径可用。 |
| 全新持久上下文，强制走 IndexedDB | 原用例先出现 `disk: true`，说明模拟未生效。改为导航后在 StorageManager 原型上屏蔽 getDirectory，确认 `disk: false`。写入三块后中止第四笔事务，重新打开时提示「没有可复用的暂存，请从头接收」。 | 回退路径值得补回归。真实 Safari 能否复现仍未知。 |

进一步读取[分块记录](../../../packages/client/src/features/transfer/resumeStore.ts#L158)，中止前每块实际均为 1,048,576 字节。中止后第一块 Blob 的 size 仍为 1,048,576，arrayBuffer() 却只有 1 字节，另两块正常。[前缀校验](../../../packages/client/src/features/transfer/resumeSink.ts#L56)拒绝继续，避免接受错误数据。简化为一次试写删除、写一块再中止下一笔事务，未复现短读。

**试写对照。** 维持完整的恢复流程，仅把 [probeBlocks](../../../packages/client/src/features/transfer/resumeStore.ts) 的试写长度由 1 改成 17 字节，首块实际读回长度也变为 17。恢复原试写长度，将试写与删除分成两笔事务后，首块完整读回 1 MiB，继续接收从 3 MiB 开始，第二块损坏时退到 1 MiB，补写后刷新从 2 MiB 继续。此改动仅在新建 IndexedDB 续传暂存时多一次提交。保留现有分块格式、真实数据与摘要的原子提交和前缀校验。不能据此恢复之前已经损坏的数据。

## 先测什么，再改什么

1. **常规回归先补五条。** 保留现有 Chromium 验证，另建小范围 WebKit 项目，先测邀请复制与手动兜底、同片播放暂停与跳转、B 站离线换片和字幕、YouTube 替身追赶、外观与键盘关闭。先单独报告结果，稳定后再决定是否阻断发布。继续用 Chromium 专测 CDP、剪贴板类型与方向锁模拟。[单测环境](../../../packages/client/src/__tests__/dom.ts)替代了弹层与媒体方法，无法发现这些浏览器差异。
2. **把传输与存储拆开。** 独立验证网页建立 DataChannel、文件校验、暂存回读和刷新续传。用持久上下文验收成功路径，另测存储受限时能否解释原因并改选本机文件。Linux WebKit 直连先作为诊断项。拿 Chrome 和 iPhone Safari 同 Wi-Fi 双向各传一次，再换移动网络。记录首片、实际接收字节、整片校验与播放，失败时对照同网空白页。只有空白页能通而业务稳定失败，才优先排查协议实现。
3. **旧版支持按用户范围决定。** 若要覆盖 Chrome 111–113 或 Safari 16.4，先固定弹层可见、Esc、粘贴和普通对话框回归，再补能力检测、可操作的弹层替代和分离的 CSS 规则。若管理端须覆盖 Chrome 115 及更早或 Safari 17.0–17.3，先模拟缺少 `AbortSignal.any`，断言请求能发出、换页能取消、8 秒仍超时，再补信号组合。若只支持较新版本，先写清验收版本和升级提示。无需全站引入 polyfill。
4. **真机重点看用户能否恢复。** iPhone Safari 和 Android Chrome 交换房主。成员在房主播放中加入，有声被拒时检查「开启声音」或「点击播放并追赶」，切后台再返回、横竖片全屏退出、切换键盘后仍能操作。另测 macOS Safari。用 H.264/AAC 作基准，增加用户实际常用的一种格式。真实 B 站验证前后拖动、换址，YouTube 验证嵌入授权与重试。可沿用[在线验收](../../testing/online.md)和[直传验收](../../testing/transfer.md)。

已有保护值得保留。[跟随播放](../../../packages/client/src/features/player/playback/FollowerPlayback.ts#L236)收到 NotAllowedError 会尝试静音再播，[声音与追赶按钮](../../../packages/client/src/features/player/VideoActions.tsx#L150)允许用户恢复。[全屏逻辑](../../../packages/client/src/features/player/usePlayerFullscreen.ts#L119)按条件走容器、页面或视频原生全屏。iPhone 横片走原生视频全屏时，网页控件可能不在画面上，方向锁也不可依赖。重点观察退出后状态和进度。WebKit 本次还报告忽略 `interactive-widget`，项目已有 [visualViewport 处理](../../../packages/client/src/features/room/useRoomLayout.ts#L63)，真实软键盘需要单独验收。

## 可复测的研究问题

按对开发决策的影响排序，用下面八个术语描述任务。

| 术语与来源 | 在这里指什么 | 可直接委托的检查 |
| --- | --- | --- |
| [ICE 连接建立](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Protocols) | 两端寻找可用的直连路径，决定一份视频能否分享。 | 对照空白页、首片和首个确认，区分未建连与写入失败。 |
| [Playwright 项目](https://playwright.dev/docs/test-projects) | 同一配置下运行的一组测试，可按引擎分组。 | 单列 WebKit 冒烟，并让 Chrome 和 WebKit 互换房主。 |
| [特性检测](https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Testing/Feature_detection) | 根据运行时能力选择实现，适用于外观和管理页。 | 验证缺少选择器和信号组合时的实际操作。 |
| [源私有文件系统 OPFS](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system) | 网站按来源隔离的磁盘空间，用于大文件暂存。 | 试写、回读、刷新、校验，再与 IndexedDB 对照。 |
| [瞬时用户激活](https://webkit.org/blog/13862/the-user-activation-api/) | 点击产生的短期授权会失效，影响异步签发的邀请。 | 让签发延迟，检查真实粘贴内容与手动路径。 |
| [自动播放策略](https://webkit.org/blog/6784/new-video-policies-for-ios/) | 浏览器决定何时可无手势启动媒体，影响成员跟随。 | 分别拒绝有声和静音播放，验证一键恢复。 |
| [容器和编解码器](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Containers) | MP4 是封装格式，其中的音视频轨能否播放取决于设备。 | 同时检查画面尺寸、时间推进和声音。 |
| [HTTP 范围请求](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Range_requests) | 浏览器可以按字节请求部分媒体，影响在线拖动。 | 对照 206 响应和两端恢复进度，避免依赖固定请求次数。 |

可以借用两种邻近领域的做法。实时通信按 ICE、通道、首片分段定位，适合排查直传，但通道连通无法证明文件可播放。数据库恢复按事务提交和检查点回读判断可恢复进度，适合验证续传，但浏览器还会受到存储配额、会话模式和系统回收影响。两种检查都要落实到用户最终能否继续看。

**可供后续实施的需求表述**

> 在 Chrome 和 Safari 之间双向验证建房、入房、同片同步和直传。用 Chromium、WebKit 自动回归发现差异，用 iPhone 和 Mac Safari 验收权限、解码、全屏及存储。把浏览器缺能力、测试环境限制和产品故障分开记录。对确认要支持的环境，先写能复现用户症状的失败用例，再做最小修复，保留各自选片的路径。

## 初次研究如何复跑

本节只用于重现旧版实验。当前分支直接使用上面的正式入口。在基准提交安装锁定依赖与对应浏览器。在根目录临时添加下列配置，文件名为 `playwright.research.config.ts`。WebKit 在 Linux 还需要对应系统库。本次用用户目录中的 Debian 库和临时浏览器副本。标准安装可使用默认路径。以下命令均在仓库根目录执行，浏览器分开运行。

```ts
import { devices } from '@playwright/test'
import base from './playwright.config'

export default {
  ...base,
  projects: [
    ...base.projects!,
    { name: 'webkit', use: { ...devices['Desktop Safari'], browserName: 'webkit' } },
  ],
}
```

```bash
# 默认 Chromium。再用 PLAYWRIGHT_CHROMIUM 指向 Chrome for Testing 运行同一命令。
pnpm test:e2e screening-entry.spec.ts multiplayer.spec.ts online-video.bilibili.spec.ts online-video.embed.spec.ts p2p.spec.ts \
  --grep '上下排布的候场|点邀请直接复制纯网址|剪贴板不可用时|播放中房主后退|在线选片、分 P、同步|YouTube 同屏播放|P1-08 成员刷新后重新接收'

# 取消 Chrome 路径覆盖，使用临时配置。
unset PLAYWRIGHT_CHROMIUM
pnpm test:e2e screening-entry.spec.ts multiplayer.spec.ts online-video.bilibili.spec.ts online-video.embed.spec.ts p2p.spec.ts \
  --grep '上下排布的候场|点邀请直接复制纯网址|剪贴板不可用时|播放中房主后退|在线选片、分 P、同步|YouTube 同屏播放|P1-08 成员刷新后重新接收' \
  --config playwright.research.config.ts --project webkit
pnpm test:e2e resume-storage.spec.ts --grep '事务中止与分段损坏' \
  --config playwright.research.config.ts --project webkit
```

- 混合实验用[房间助手](../../../e2e/fixtures/room-helper.ts)创建两个独立页面，一个来自 Chrome，另一个来自 WebKit。交换 createRoom 和 joinRoom 的角色。先分别注入样片，再用新房间只在一端注入，依次执行 shareVideo 和 acceptTransfer。对照传输卡、服务端的 transfer.failed 和视频进度。
- 持久存储对照用 `webkit.launchPersistentContext('', { baseURL })` 每例新建空目录，替换 page 夹具。强制 IndexedDB 时，在导航后、首次 open 前执行 `Object.defineProperty(StorageManager.prototype, 'getDirectory', { value: undefined })`，核对检查点的 disk 字段。在事务中止前后及首次继续前，按偏移量取 Blob，对比 size、实际长度与原始数据。
- 生产包用 `pnpm --filter @local-party/client exec vite build`，在本机按 `/local-party/` 加载，管理与 Socket.IO 请求仍到本机测试服务。监听 pageerror 和管理 API 请求。建房后切换外观、按 Esc、派发冒泡 paste 事件，再打开 `/local-party/admin`。以面板计算样式、异常、请求数及登录框作为判据。旧浏览器只访问隔离测试服务。

临时配置仅用于重现初测。维护中的场景和命令见[WebKit 兼容性](../../TESTING.md#webkit-兼容性)。没有变更浏览器支持承诺和发布条件。
