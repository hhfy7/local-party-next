# Local Party Next

Local Party Next 是无需注册的私人放映室，含房主最多 7 人可以在不同设备同步观看本地影片或哔哩哔哩公开视频。房主控制播放、暂停、进度与倍速。成员可以自行打开相同文件，也可以接受房主的 WebRTC DataChannel 分享（每次由房主选 1–2 人，可分批分享，最多两条发送连接并行）。成员独立跟随、暂停或追赶；房主优先移交给已匹配影片的成员。视频不上传至业务服务器。夜场、日场与自动主题均为设备本地偏好。

## 本地启动

本项目使用 Node.js 24 LTS、pnpm 10 和 TypeScript 6。在项目根目录运行以下命令。首次使用 nvm 时，`nvm install` 会安装 `.nvmrc` 指定的 Node.js 版本。如果本机已安装项目指定的 pnpm，跳过 `corepack enable`。

```bash
nvm install
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

打开 [本地首页](http://localhost:5173/)。前端和后端会一起启动。浏览器通过前端的 `/socket.io/` 连接房间，Vite 把请求转发到本机 4000 端口。

同一局域网的手机可访问 Vite 在终端输出的 Network 地址。使用普通 HTTP 或浏览器不支持文件句柄时，通过系统文件选择器打开视频。远程访问时，部署入口应提供可信的 HTTPS。

## 管理与场次记录

管理页没有默认口令。使用 `pnpm dev` 时，在项目根目录复制[本地配置模板](packages/server/.env.example)并生成口令哈希。已有 `packages/server/.env` 时直接编辑，保留原有配置。

```bash
cp -n packages/server/.env.example packages/server/.env
bash -c 'read -rsp "管理口令 " password && echo >&2 && printf "%s" "$password" | node scripts/admin-hash.mjs'
```

把输出的整串哈希填到 `packages/server/.env` 的 `LP_ADMIN_HASH=` 后，重启后端，用刚才输入的口令登录 [本地管理页](http://localhost:5173/admin)。如果 Vite 使用其他端口，在实际首页地址后加 `/admin`。重启会结束当前场次。

本地 SQLite 默认保存在 `~/.local/share/local-party/local-party.sqlite`，可在同一文件中用 `LP_DATABASE` 指定绝对路径。管理口令留空时管理接口禁用，场次照常记录。Docker Compose 使用[根目录模板](.env.example)，详见[部署说明](docs/DEPLOYMENT_GUIDE.md#管理入口与口令)。

登录后可按候场、本地文件或哔哩哔哩筛选房间，查看分 P 序号、时长、房主进度、成员就绪情况和 P2P 分享。遇到卡顿时，先看房主还是个别成员在等待，再看识别、取址、首帧和换址记录。左侧「哔哩哔哩 · 近 10 分钟」可展开查看跨房间的请求结果。管理页不占观影名额，支持按场次关房，或按日期、异常和场次编号查记录。

观众入房后自动上报播放与传输状态，无需打开管理页。房间面板能复制「场次编号 · 本人代号」。SQLite 保存 7 天场次明细和 30 天关房记录，历史只用场内代号。历史只保留片源类别与诊断结果，不存影片身份、分 P、时长、精确进度、文件名、聊天、昵称和房间号。详见[存储与故障处理](docs/CURRENT_ARCHITECTURE.md#场次记录与故障处理)。

## 使用

1. 房主创建房间，分享邀请链接或 5 位房间号。房间号不区分大小写。无密码房的链接在房间关闭前有效。密码房的链接从生成起可免输密码 3 分钟，过期后在同一页面输入 4 位房间密码即可加入。
2. **哔哩哔哩**。房主在候场粘贴完整视频链接（例如 `https://www.bilibili.com/video/BV1PnnK61E6r/`），按回车或点「识别」。链接末尾的斜杠可省略，直接粘贴带分享参数的链接也可以。核对标题和分 P 后点「放入房间」。链接中的 `?p=2` 会预选第 2 P。成员自动加载，无需再粘贴链接。播放期间可在侧栏或手机「设置」里点「换片」。识别和取消不影响原片，确认换片会清除字幕并从零暂停。
3. **本地文件**。成员选择与房主匹配的视频，或由房主选择影片并邀请指定成员接收。拖入视频只在本机打开。房主发起分享、成员确认接收后才开始传输，接收方保持页面打开直到收完。超过 128 MiB 的视频在接收设备分块暂存，优先使用浏览器私有文件系统，部分浏览器使用 IndexedDB，需要足够的站点存储空间。提供「选择保存位置并接收」的浏览器可以直接写入指定设备文件，完整校验通过后提交。普通接收后可用「保存视频」导出。
4. 房主开始播放。成员可以本地暂停、拖动或更改倍速，随后使用追赶操作回到房主进度。桌面可进入沉浸模式，Escape 恢复房间面板；手机默认显示影片，底部点聊天、成员或设置展开，再点当前标签收起。待接收的影片有独立入口，聊天草稿随面板保留。
5. 点进度条直接跳转，拖动时可预览目标时间，松手后定位。房主的跳转同步给正在跟随的成员。画面中央双击（触屏双点）或右下角按钮切换全屏。两侧双击或控制栏的前后按钮跳 10 秒，聚焦画面或进度条后，左右键每步微调 5 秒。按住可连续预览，松开只跳转一次，Esc 取消预览。
6. 房主可上传或拖入不超过 500 KB 的 SRT、WebVTT 或 ASS 字幕，每个人可独立开关显示。ASS 支持对白、时间、硬换行及基本对齐，字体、矢量绘图和卡拉 OK 等特效会省略。

请只选择有权共同观看的内容。在线来源限无需登录、可提供单段 MP4 的公开点播，不支持短链、付费、互动视频、直播和音视频分离的流。每位观众的浏览器直接访问平台 CDN，实际画质、音轨和可用性取决于平台、网络和设备。加载失败时播放器会尝试换址，仍失败可点「重试」或由房主换片。在线影片不提供文件分享和保存。

## 测试

首次运行 E2E 前执行 `pnpm test:install`，随后用 `pnpm verify` 运行完整门禁，包含真实 WebRTC 直传。测试服务独立启动，不占用日常开发房间。运行 `pnpm lint`、`pnpm test:unit`、`pnpm build` 验证工程质量；生产构建后运行 `pnpm smoke:production`、`pnpm perf:room`，使用 FFmpeg 的组合压力探针为 `pnpm perf:combined`。

## 项目文档

从[问题与讨论历史索引](docs/history/README.md)查隐含规则、决定出处及待查问题。

- [五阶段品质升级计划与深浅主题原型](docs/QUALITY_UPGRADE_PLAN.md)（产品目标与设计验收参考）
- [当前架构和数据存储](docs/CURRENT_ARCHITECTURE.md)
- [房间与文件传输协议](docs/COMMUNICATION_PROTOCOL.md)
- [测试与自动化验收](docs/TESTING.md)
- [性能与动效规范](docs/PERFORMANCE.md)
- [Docker 部署](docs/DEPLOYMENT_GUIDE.md)
- [需求提案](docs/proposals/README.md)（范围、取舍与验收条件）
