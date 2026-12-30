# 房间播放器值得换成 Vidstack、ArtPlayer 或 Video.js 吗？

2026-12-29 · 基于 `bbb8134` · 实施前的技术调研。后续采用保留房间播放器、精简底栏反馈和增加发布检查的方案，见[项目决定](../../../decisions/README.md#观影与暂停)。范围为本地文件和 B 站共用的原生视频组件。YouTube 沿用官方播放器。

## 先判断是哪一类问题

| 问题 | 能区分它的现象 |
| --- | --- |
| 视觉反馈重复 | 媒体只暂停一次，中央和底栏都在提示可继续播放。 |
| 操作重复提交 | 只拖一次，松手前媒体已经跳动，或房间收到多条跳转。 |
| 设备兼容性 | 全屏元素已经改变，屏幕方向仍未改变，或系统接管了视频区域。 |

本次暂停反馈符合第一类。克洛普视频在手机模拟里按播放、暂停、继续、暂停，原生事件依次为一次 play、pause、play、pause。[画面操作](../../../../packages/client/src/features/player/VideoPlayer.tsx)短暂显示已执行的动作，[控制栏](../../../../packages/client/src/features/player/PlayerControls.tsx)显示下一步动作。暂停提示消失后，[样式](../../../../packages/client/src/features/player/player.css)恢复中央大三角。它是不可聚焦的标记，实际点击由画面处理。房主继续播放和成员恢复跟随走不同分支。没有复现两个持续的暂停竖线。

**建议保留当前播放器，先解决可见的重复反馈。** 只去掉 440 毫秒提示仍会留下暂停后的两个三角。可在手机控制栏可见时只保留底栏的播放入口，中央画面仍可点按。控制栏隐藏后才显示中央提示。播放和暂停免去瞬时提示，保留跳过秒数、等待房主、授权和失败重试。实施时确认了暂停状态下控制栏常驻，因此删除了中央播放标记。点画面仍可继续，后续可观察新用户能否发现这一操作。

## 同样的操作，三种实现

[现有房间](../../../../packages/client/src/features/player/VideoStage.tsx)用生产构建和本地文件。另两组用[独立页面](main.jsx)，Vidstack 采用 DefaultVideoLayout，ArtPlayer 显式开启 fullscreen 和 autoOrientation。未接入房间协议，未改写其拖动行为。以下为[原始事件记录](results.jsonl)的一轮样本，数字会受浏览器合并事件、帧率和移动步数影响。

| 单端实验 | 现有房间 | Vidstack React 1.15.7 | ArtPlayer 5.4.0 |
| --- | --- | --- | --- |
| 桌面拖动，松手前 / 结束后累计 seeking | 0 / 1 | 0 / 1 | 12 / 13 |
| 触屏拖动，松手前 / 结束后累计 seeking | 0 / 1 | 0 / 1 | 11 / 11 |
| 桌面另拖一次，按 Esc 再松手，累计 seeking | 0 | 1 | 13 |
| 正常拖动额外的 play 或 pause | 0 | 0 | 0 |
| 竖持手机，横片点击全屏 | 系统全屏，请求横屏 | 系统全屏，请求横屏 | 系统全屏，请求横屏 |
| 竖持手机，竖片点击全屏 | 网页内放大，无方向请求 | 系统全屏，仍请求横屏 | 系统全屏，无方向请求 |

手机模拟，横片暂停 650 毫秒后。截图由 video.pause() 触发，用来比较稳定布局，不能说明点击瞬间的动画。房间左右有边距，实际画面宽 370 像素，另外两组为 390 像素。

| 现有房间 | Vidstack | ArtPlayer |
| --- | --- | --- |
| ![房间中央和左下角均有播放图标](room-paused.png) | ![Vidstack 中央有播放图标](vid-paused.png) | ![ArtPlayer 中央和左下角均有播放图标](art-paused.png) |

- **Vidstack** 的拖动接近需求。竖片可根据元数据配置 fullscreenOrientation，Esc、成员权限、切集和手势还需适配。[项目维护公告](https://github.com/vidstack/player/blob/main/README.md)和 [npm 元数据](https://registry.npmjs.org/@vidstack/react/1.15.7)已标明 1.x 仅接收优先安全补丁至 2028 年 1 月，开发重心转向 Video.js 10。新接入将增加下一次迁移成本，后者见文末补充对照。
- **ArtPlayer** 的 [5.4.0 发布包](https://registry.npmjs.org/artplayer/5.4.0)和 [Vidstack](https://registry.npmjs.org/@vidstack/react/1.15.7) 均为 MIT。ArtPlayer 的 dist/artplayer.mjs 中，桌面 document:mousemove 和移动 onTouchMove 都会写 art.seek。关闭 gesture 仍保留进度条触摸处理。autoOrientation 默认关闭，开启后会比较画面与视口比例。本次未找到可承诺的长期支持期限。[项目说明](https://github.com/zhw2590582/ArtPlayer/blob/master/README.md)
- **房间风险**。[PlaybackController](../../../../packages/client/src/features/player/playback/PlaybackController.ts) 的 onSeeking 在房主路径发送 seek。实验统计原生媒体事件，不能直接换算为网络包或聊天条数。只在发送端去重也无法阻止房主本地反复定位。要采用 ArtPlayer，需先证明能在写入媒体时间前拦截拖动，或替换进度条，再验证按键、侧边手势和只读权限。
- **何时重评**。若出现现有组件很难覆盖的硬需求，例如多码率自适应流，或有长期维护的候选能删除现有时间轴、手势和全屏中的大部分专用代码，先用一个真实双端房间验证下表，再比较净减少的代码、加载体积和维护责任。单独存在重复图标不足以支持迁移。两款组件都没有代替[房间同步和换址](../../../architecture/playback.md)的证据。

## 最值得补的测试

| 优先级 | 已有依据 | 建议补充或固定执行 |
| --- | --- | --- |
| P0 播放反馈 | [组件测试](../../../../packages/client/src/features/player/__tests__/VideoStage.test.tsx)已有临时暂停、等待房主、空格和双击 | 固定画面，分别点画面和底栏。检查刚操作、过渡结束、连续快速反向操作三种状态。每次有效输入只有一次本机状态变化，中心和底栏同义图标最多一处显眼。等待房主不能误起播，播放失败无虚假成功提示。 |
| P0 双端同步 | [双端拖动](../../../../e2e/specs/video-controls.spec.ts)、[触屏和取消](../../../../e2e/specs/screening-player.spec.ts)、[成员跟随](../../../../e2e/specs/multiplayer.spec.ts) | 同时断言原生事件、房主发出的指令、成员最终画面。移动期间零跳转，松手一次，取消零次。成员临时暂停时房主跳转只更新画面，不出声。重复执行慢例并分解建房、加载、解码、断言耗时。 |
| P0 发布 | [部署](../../../../.github/workflows/deploy.yml)在 master 推送后独立启动。[完整检查](../../../../.github/workflows/verify-master.yml)每第三次 master 推送或提交含 `[full ci]` 时触发。[PR 验证](../../../../.github/workflows/verify.yml)另有入口 | 建议先稳定小套件，再让同一提交的播放单测和关键双端用例通过后才启动部署。现有 `[full ci]` 只触发检查，不保证先通过再上线。 |
| P1 设备差异 | [横竖屏和换址](../../../../e2e/specs/online-video.bilibili.spec.ts)、[全屏研究](../2026-12-29-fullscreen.md) | Android Chrome、用户实际浏览器和 iOS Safari 分别验横竖片、方向锁被拒、系统返回、字幕和画面外控件。确认系统宿主遮挡、能否继续和退出。模拟器只能证明请求与页面状态。 |
| P1 恢复和无障碍 | [时间轴单测](../../../../packages/client/src/features/player/__tests__/timeline.test.tsx)、[播放架构](../../../architecture/playback.md) | 断流换址和切集期间快速暂停，旧请求完成后不能恢复旧片。检查 Tab 顺序、读屏按钮名称、进度只读、键盘微调、缩放后可点击区域。 |

当前 .gitignore 忽略 Playwright 快照目录。若采用截图回归，先约定跟踪的基准目录、固定浏览器和字体，仅比较静止画面上的控件。优先断言可见性和可访问名称，避免整帧视频差异造成误报。

## 把需求写成可验证的规则

按对实现的影响排序。每项最后一列都可以直接用作开发任务的验收条件。

| 术语与实例 | 在这里的含义 | 可以要求的行为 |
| --- | --- | --- |
| 1. [单一事实来源，React](https://react.dev/learn/sharing-state-between-components) | 同一个状态只有一个权威来源。 | 房间决定目标进度，本机媒体反映实际播放，图标不再独立推测成功。 |
| 2. [定位开始，seeking](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/seeking_event) | 视频开始寻找新的播放位置。 | 拖动预览只更新滑块，松手后才写入媒体时间。 |
| 3. [指针取消，pointercancel](https://developer.mozilla.org/en-US/docs/Web/API/Element/pointercancel_event) | 浏览器可因滚动等原因接管手势。 | 取消后再松手也不能跳转，下一次拖动仍可用。 |
| 4. [异步播放，play()](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/play) | 播放请求可能稍后才成功，也可能因权限失败。 | 请求未完成时再次暂停或换片，迟到的结果不能覆盖新状态。 |
| 5. [定位完成，seeked](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/seeked_event) | 浏览器已完成本次定位。 | 独立验证成员完成定位后的进度和暂停态，避免只数房主点击次数。 |
| 6. [全屏变化，fullscreenchange](https://developer.mozilla.org/en-US/docs/Web/API/Element/fullscreenchange_event) | 全屏的进入和退出由浏览器确认。 | 系统返回和按钮退出都要清理全屏状态。 |
| 7. [方向锁，ScreenOrientation.lock](https://developer.mozilla.org/en-US/docs/Web/API/ScreenOrientation/lock) | 设备方向和容器是否全屏是两项能力。 | 横片请求方向失败仍可看，竖持竖片不强制横屏。 |
| 8. [滑块模式，WAI-ARIA](https://www.w3.org/WAI/ARIA/apg/patterns/slider/) | 滑块用于从范围内选值。 | 房主可以用键盘调整且能读出时间，成员看到只读进度。 |
| 9. [浏览器上下文隔离，Playwright](https://playwright.dev/docs/browser-contexts) | 同一浏览器能建立互相隔离的会话。 | 房主和成员独立登录、操作和断线，验证双方可见结果。 |
| 10. [视觉回归，Playwright](https://playwright.dev/docs/test-snapshots) | 用参考图像检测渲染变化。 | 固定样片和控件状态，对照暂停、恢复和字幕区域。 |

**可以借用的做法。** 编辑器里，滑块预览和确认提交分开，取消时丢弃草稿。视频在预览期间仍会前进，取消不能回退到按下时的时间。分布式系统里，目标状态、观察到的实际状态和版本号分开处理。成员临时暂停是合法的本机选择，不能被周期性纠偏自动抹掉。无障碍设计用一个清晰的动作名称表达控件含义，装饰图标不抢焦点。但 aria-hidden 只影响读屏，肉眼看到的重复仍需视觉验证。

**改写后的任务。** 保留房间快照和成员临时暂停规则，精简手机播放反馈，使暂停、继续和等待房主各有清楚的下一步操作。拖动只预览，释放一次提交，取消不提交。用双上下文测试确认房间结果，用固定画面检查图标，用真机验收全屏。只有候选库能保持这些行为且减少长期维护工作时，才推进迁移。

## 如何复测

Linux、Node 24.22.3、React 19.3.1、Vite 8.4.2、Playwright 1.66.0、Chromium 156.0.8078.79，桌面 1024 × 700 和 Pixel 5 触屏模拟 390 × 844。使用项目已有的 30 秒横片与竖片。桌面及触屏均从轨道 31% 移到 68%，12 步，每步间隔约 36 毫秒。桌面另从 2 秒附近开始，松手前按 Esc。脚本记录系统全屏元素、页面全屏标记与方向请求，方向锁仍交给浏览器执行。每种方案使用独立上下文。

在已安装项目依赖的仓库根目录执行。候选依赖只装到临时目录。使用本地 Chromium 时设置 PLAYWRIGHT_CHROMIUM 指向其可执行文件，否则需安装 Playwright 对应的浏览器。脚本在本机使用 4618 端口和一个随机端口，生成三张截图和 JSON 行记录。

```bash
pnpm build
repo="$PWD"
lab=$(mktemp -d)
cp docs/research/playback/2026-12-29-controls/{index.html,main.jsx,probe.mjs} "$lab/"
mkdir "$lab/public"
cp e2e/test-assets/{small-video,portrait}.mp4 "$lab/public/"
(
  cd "$lab" || exit 1
  npm init -y >/dev/null
  npm install --ignore-scripts --no-fund --no-audit --save-exact \
    @vidstack/react@1.15.7 artplayer@5.4.0 react@19.3.1 react-dom@19.3.1 \
    @types/react@19.3.3 vite@8.4.2 playwright@1.66.0
  node probe.mjs "$repo" > run.log
  grep -E '^\{"(browser|kind)"' run.log
)
```

[实验脚本](probe.mjs)记录总次数、松手前次数、额外播放切换和结束时间。它是比较实验，不把第三方的特定事件次数固化为项目测试。候选没有做真实 B 站 CDN、多人同步、读屏、功耗、长片、后台恢复或真机兼容性认证。营销功能表不能替代这些验证。以下命令仅验证现有项目，B 站用例采用离线片源替身。

```bash
pnpm --filter @local-party/client exec vitest run src/features/player
pnpm exec playwright test e2e/specs/video-controls.spec.ts --timeout=90000
pnpm exec playwright test e2e/specs/{online-video.bilibili,screening-player,multiplayer}.spec.ts \
  --timeout=90000 --grep '手机播放哔哩哔哩横片|哔哩哔哩连续前后拖动|本地暂停时取消拖动|1.75倍速稳定跟随|双端首播失败只换一次地址'
```

播放器目录 18 个测试文件共 303 项通过。首次按默认时限运行 video-controls，4 项通过，双端拖动一项达到 30 秒上限。该例启用四倍 CPU 降速和网络模拟。本次仅在命令行将单例时限放宽至 90 秒，重跑同一文件 5 项通过，双端拖动耗时 30.2 秒。未调整仓库超时配置，不足以据此断定是功能回归或断言稳定。

另外选跑 5 项多人和手机用例，5 项通过，覆盖倍速跟随与成员暂停、横片全屏返回、双端首播失败换址、B 站连续拖动和本地取消重试。本轮共复测 10 项端到端用例，没有运行全部项目测试。

## 补充对照 · Video.js 10

2026-12-29，另用 [Video.js 10 稳定版](https://github.com/videojs/video.js/blob/main/README.md)的 [React 包](https://github.com/videojs/video.js/blob/main/packages/react/README.md) 10.10.0（Apache-2.0）做独立单端实验。沿用上述环境和样片，见[示例入口](videojs.jsx)、[事件记录](videojs.jsonl)和[手机暂停截图](vjs-paused.png)。

- 默认 VideoSkin 在手机暂停后同时显示中央和左下角播放按钮。同一拖动在桌面松手前触发 10 次 seeking，手机 7 次，结束时次数不变。桌面另拖一次，按 Esc 前已有 9 次。两端拖动都没有额外 play 或 pause。TimeSlider 文档中的 changeThrottle 默认 100 毫秒，限制频率仍允许中途定位。以上为样本事件数，未接入房间。
- 默认全屏未请求方向。加入 features.orientationLock 并设 orientationLockType 为 auto 后，竖持时横片请求 landscape，竖片请求 portrait。模拟器只确认请求，无法证明真机旋转成功。竖片仍走系统全屏，与房间竖持竖片使用网页内放大的规则不同。
- 若未来需要替换通用控件、接入 HLS 或 DASH，可验证其组件和可选媒体适配器。当前保留时间轴、房间权限和同步规则。单为解决重复图标不建议换库。
- 复测可在上述临时目录内安装 `npm install --ignore-scripts --save-exact @videojs/react@10.10.0`，将 videojs.jsx 复制为 main.jsx。用实验脚本测试时，把候选名改为 vjs，轨道选择器换成 `.media-time-slider`，全屏按钮用 `button[aria-label*=fullscreen i]`。再将候选名改为 auto，只测两种手机全屏，跳过拖动及其断言。默认和 auto 均使用同一套皮肤。

## 补充对照 · 单点画面收起控制栏

2026-12-30，项目所有者反馈在手机横屏看哔哩哔哩时，轻点画面想收起进度条，却让房间暂停。此前对照的是暂停后的图标，这次检查触发暂停的手势。

在 Linux Chromium 156 上用同一段 small-video.mp4，沿用上面的 [Vidstack 和 ArtPlayer 入口](main.jsx)与 [Video.js 入口](videojs.jsx)。触屏模拟用 844 × 390，桌面用 1280 × 800。播放后在画面宽度 50%、高度 38% 处点两次，间隔约 760 毫秒，分别检查控制栏可见性、当前时间和原生媒体事件。

- Vidstack 1.15.7、ArtPlayer 5.4.0、Video.js 10.10.0 在触屏上均先收起再显示控件，时间持续前进，没有触发暂停。鼠标操作依次触发暂停、播放。
- 房间旧版 `63cba15` 在触屏上单点就会暂停，底栏随即常驻。本地视频、哔哩哔哩离线样片的普通播放和后者的横屏全屏都可复现。新规则和回归见[观影与暂停](../../../decisions/README.md#观影与暂停)。
- 截图中带站点地址的退出全屏提示与 [Chromium 中文提示](https://github.com/chromium/chromium/blob/main/components/strings/components_strings_zh-CN.xtb#L81)一致，由浏览器管理。上述模拟未验证手机系统界面和哔哩哔哩 App 的手势。
