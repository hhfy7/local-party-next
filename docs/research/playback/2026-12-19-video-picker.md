# 打开本地视频时，能让文件管家只显示视频吗？

2026-12-19 · 改动前调研，现行方案见[项目决定](../../decisions/README.md#本地选片)。覆盖 PC、安卓手机和平板、iPad。证据来自浏览器源码、公开规范和桌面 Chromium 的应用测试。尚无用户设备上的原生弹窗实测。

## 先看 PNG 出现在哪一步

| 观察 | 对应问题 | 网页能控制什么 |
| --- | --- | --- |
| 能搜到 PNG，可能是灰色的 | 文件类型筛选 | 请求只显示视频。搜索框、分类和灰显方式由系统与文件管家决定。 |
| 点 PNG 能返回房间，看到「确认选片」 | 文件类型校验 | 网页可以在弹确认框、加入待播或替换原片之前拦截。改动前两个选择入口都存在这个缺口。 |
| 选了 MP4 却只有声音 | 视频解码 | 由播放设备验证画面。容器扩展名无法证明有可解码的视频轨。 |

用户明确提到能筛选、搜索 PNG，最贴近第一种。真机还需区分「可见」「可点」「能交给网页」。若要求每种文件管家连搜索结果都不显示图片，现有通用 Web API 无法保证。

## 为什么安卓尤其容易看到所有文件

改动前，[房间选片逻辑](../../../packages/client/src/features/player/useFileHandler.ts)检测到 `showOpenFilePicker` 就优先调用，传入 `video/*` 和八个扩展名，未设置 `excludeAcceptAllOption`。缺少该方法时才点[隐藏的文件输入框](../../../packages/client/src/pages/RoomPage.tsx)，后者已经写了 `accept="video/*"`。房主选片、换片和成员选同片共用此逻辑。

- **PC**　[MDN 兼容数据](https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/Window.json)记录 Chrome 86 起支持该方法，桌面 Edge 跟随 Chromium，Firefox、Safari 走普通输入框。支持时可用 `excludeAcceptAllOption: true` 去掉“所有文件”选项。[选择器规范](https://wicg.github.io/file-system-access/)定义的是用户可选的文件筛选条件，网页没有控制系统搜索界面的接口。
- **安卓手机和平板**　Chrome Android 从 132 起支持此方法。具体入口还取决于安全上下文和浏览器实现。[Chromium 的文件选择代码](https://raw.githubusercontent.com/chromium/chromium/main/content/browser/file_system_access/file_system_chooser.cc)将显式 MIME 类型和扩展名映射的类型合并，再传给 [Android 选择器](https://raw.githubusercontent.com/chromium/chromium/main/ui/android/java/src/org/chromium/ui/base/SelectFileDialog.java)。其 `ACTION_OPEN_DOCUMENT` 分支先设 `*/*`，只有类型列表非空且每项都通过 `MimeTypeMap.hasMimeType` 才附加 `EXTRA_MIME_TYPES`。普通文件输入框另有机会走媒体选择器。
- **可能的触发条件**　Android 的 [MimeTypeMap](https://raw.githubusercontent.com/aosp-mirror/platform_frameworks_base/master/core/java/android/webkit/MimeTypeMap.java) 调用 [MimeMap](https://android.googlesource.com/platform/libcore/+/refs/heads/main/luni/src/main/java/libcore/content/type/MimeMap.java) 按完整类型查扩展名。[基础映射](https://android.googlesource.com/platform/external/mime-support/+/refs/heads/main/mime.types)和 [Android 补充映射](https://raw.githubusercontent.com/aosp-mirror/platform_frameworks_base/master/mime/java-res/android.mime.types)里有具体的视频类型，未找到字面量 `video/*`。通配符或任一系统不认识的类型都有可能使整组筛选被省略。仅关闭“所有文件”选项解决不了这个分支。以上是源码推断，设备版本、厂商映射和用户实际走的入口均未确认。
- **iPad Safari**　普通输入框的 `video/*` 在 [WebKit](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebKit/UIProcess/ios/forms/WKFileUploadPanel.mm) 中映射为电影类型，仅允许视频时会给照片图库设置 `videosFilter`。「浏览」进入的文档选择器是另一条路径，不能把图库表现推广到所有云盘或文件管家。

## 改动前复现的应用行为

桌面 Chromium 160.0.8195.19，临时 Playwright 用例从创建房间和「打开本地视频」进入。两项都用真实 PNG 字节模拟选择器返回，绕过了原生窗口。

1. 隐去 `showOpenFilePicker`，核对 input 的 `accept` 为 `video/*`，返回 `photo.png`。确认框出现，点「加入待播」后显示「待播 1」。
2. 模拟文件句柄返回同类型文件，核对实际请求包含 `video/*`、八个后缀、单选。确认框出现，点「确认打开」后媒体元素报 [MEDIA_ERR_SRC_NOT_SUPPORTED](https://developer.mozilla.org/en-US/docs/Web/API/MediaError/code)。

[拖放入口](../../../packages/client/src/pages/RoomPage.tsx)已经按视频 MIME 或后缀初筛，并另行处理字幕。当时选择器返回的文件直接进入选片逻辑。[本地发布](../../../packages/client/src/features/player/localMedia.ts)有首帧、画面尺寸、时长及文件身份检查，但确认换片可能先撤下原片。仅在发布时校验，仍会让用户误操作。

## 原方案对照与真机验收

优先把明显的非视频挡在确认框前，统一普通输入、文件句柄、恢复和拖放的视频判断，保留字幕分流。拒绝时提示「请选择视频文件」，保留当前影片、字幕、待播、分享和上次有效选择。兼顾 MIME 为空的正常视频。若要求改名图片也不能进待播，需在加入前验证内容，并明确如何处理能识别但本机无法解码的视频。

PC 支持时关闭“所有文件”。安卓保留文件句柄入口，增加 E 组作为当前方案。用同一设备和文件管家与前四组对照。改用普通输入框可能失去下次恢复所需的句柄，图库也可能找不到下载目录里的影片。

| 组别 | 请求 | 要区分的原因 |
| --- | --- | --- |
| A | 原文件句柄选择器（通配符与八个扩展名） | 复现基线 |
| B | A 仅增加 `excludeAcceptAllOption: true` | “所有文件”选项的影响 |
| C | B 的筛选仅用 `video/mp4` 和 `.mp4` | 排查通配符和类型映射。只用于诊断，不能据此删掉其他格式。 |
| D | 普通 input，仅 `accept="video/*"` | 对照媒体图库与文档选择器 |
| E | 关闭“所有文件”，仅传具体视频 MIME 类型，每个类型的后缀列表为空 | 保留句柄，避免 Chromium 自动从扩展名再推导类型。例如 [.mkv 在 Chromium 中映射到 video/matroska](https://raw.githubusercontent.com/chromium/chromium/main/net/base/mime_util.cc)，Android 映射表使用 video/x-matroska。 |

逐行核对上文两份 Android 开源映射表，E 组的 12 个类型均有扩展名记录。厂商版本和第三方文件提供器仍可能使用其他类型标记。

在桌面无头 Chromium 160.0.8195.19 通过按钮点击分别调用 `showOpenFilePicker`。故意传入无效 MIME 键时得到 `TypeError`，传入 E 组 12 个具体类型或桌面通配符和 MP4、MKV 后缀时均得到 `AbortError`。这说明参数通过了该浏览器的格式检查，无法据此推断安卓文件管家显示哪些文件。

真机复测时，在同一目录放 PNG、MP3、可播 MP4、WebM、MKV 和改名为 MP4 的 PNG。记录设备、系统、浏览器、文件管家、图库或下载目录、能否搜索、能否点选、网页收到的类型、是否能恢复上次文件。iPad Safari 和缺少句柄接口的浏览器只测 D。测试房主首选、换片、加入待播和成员选同片。无需上传样本或记录私人文件名。

改动前[选片与恢复单测](../../../packages/client/src/features/player/__tests__/useFileHandler.test.ts)和[画面与发布单测](../../../packages/client/src/features/player/__tests__/localMedia.test.ts)共 37 项通过。[待播回归](../../../e2e/specs/online-video.picker.spec.ts)覆盖有效影片。本次[选片回归](../../../e2e/specs/room-interaction.spec.ts)检验 PNG 不能进入换片确认及待播，随后仍可选择影片。自动返回文件无法验证原生弹窗。

## 用什么词描述需求

按对实现的影响排序。

| 术语与依据 | 在这里指什么 | 可以交给开发的任务 |
| --- | --- | --- |
| [文件类型筛选 accept](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/accept) | 浏览器向选择器提示期望的文件类型。 | 请求优先显示视频，分开记录可见和可选。 |
| [文件类型校验 validation](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/accept) | 应用判断返回的文件能否继续。 | 在确认和待播之前拒绝普通 PNG。 |
| [文件选择器 showOpenFilePicker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showOpenFilePicker) | 在支持的环境中打开系统窗口并返回文件句柄。 | 记录实际入口，按能力分支。 |
| [全部文件选项 excludeAcceptAllOption](https://developer.mozilla.org/en-US/docs/Web/API/Window/showOpenFilePicker) | 控制是否提供不筛选的选项。 | 在支持端关闭并验证结果。 |
| [MIME 通配符 video/*](https://html.spec.whatwg.org/multipage/input.html) | 表示任意视频类型。 | 对比通配符和具体类型。 |
| [额外 MIME 类型 EXTRA_MIME_TYPES](https://developer.android.com/reference/android/content/Intent) | Android 用它把一组类型传给文件选择器。 | 排查整组条件是否成功传递。 |
| [仅视频 VideoOnly](https://developer.android.com/reference/androidx/activity/result/contract/ActivityResultContracts.PickVisualMedia.VideoOnly) | Android 原生媒体选择器可按视频类别筛选。 | 比较图库与下载目录中的可选范围。 |
| [文件句柄 FileSystemFileHandle](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle) | 浏览器可用它再次请求访问所选文件。 | 切换入口时核对恢复上次影片的能力。 |
| [文件类型 Blob.type](https://developer.mozilla.org/en-US/docs/Web/API/Blob/type) | 文件类型可能由后缀推断，也可能为空。 | 加入空类型和伪装后缀用例。 |
| [视频固有宽度 videoWidth](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/videoWidth) | 视频元素能报告画面的实际宽度。 | 联合高度、时长和首帧检查，识别仅有音轨的情况。 |

以下两种原生交互有助于界定网页能承诺的范围。

- **桌面文件对话框**　[Windows SetFileTypes](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-ifiledialog-setfiletypes) 将类型用于筛选打开视图。可借用“筛选视图”这个概念，验收时单独验证返回文件。网页无法直接调用 Windows 对话框接口。
- **移动媒体图库**　Android 的 VideoOnly 和 WebKit 的 videosFilter 都能按媒体类别缩小范围。可借用“仅视频图库”的交互目标。图库收录范围与文件系统不同，网页也不能指定所有文件管家采用同一图库。

## 可直接使用的需求描述

> 在 PC、安卓手机和平板及 iPad 上打开本地视频时，优先展示视频，支持时关闭“所有文件”选项。允许从下载目录选片。文件管家仍返回图片时，在确认、待播或换片前提示并保留原有状态。分别验收系统界面的可见性、网页对非视频的拒绝和播放器的画面解码。
