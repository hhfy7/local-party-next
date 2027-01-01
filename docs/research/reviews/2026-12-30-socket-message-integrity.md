# 房间聊天需要逐条签名吗？

2026-12-30，复核 `master` 的 `63cba15`。以下观察以该提交为准，假定房间成员信任站点及其反向代理。后续改动见[入房与聊天限频](#入房与聊天限频)。

**普通聊天建议保留现有的服务端校验，优先保证 HTTPS/WSS 和入房安全。** [TLS 保护浏览器到可信入口之间的数据完整性](https://www.rfc-editor.org/rfc/rfc6455#section-10.6)。用户可以控制自己的客户端，改完内容照样能调用客户端的签名逻辑。即使项目闭源，放进前端的统一密钥也无法证明消息来自未经修改的页面。

如果目标是让收件人能发现服务器改写了原文，就要另行设计端到端签名。收件人需要独立核实发送设备的公钥，并能信任运行验签的客户端。仅靠同一台服务器下发网页和公钥无法提供这个保证。

## 现有代码保证什么

- [连接](../../../packages/client/src/stores/useAppStore.ts)携带的构建号只描述版本。[入房](../../../packages/server/src/state/roomAdmission.ts)才校验口令、邀请或恢复凭据。公开的 `clientId` 用来标识成员，恢复身份还要校验场次和凭据。[免密邀请](../../../packages/server/src/utils/token.ts)由服务端签发，绑定场次，三分钟有效。有效期内拿到邀请的人可凭它通过口令检查。
- [聊天处理](../../../packages/server/src/socket/handlers/chatHandler.ts)根据 `socket.id` 查[已确认成员](../../../packages/server/src/state/roomStore.ts)，从该成员取得作者和昵称，向所属房间广播。[服务端写入时间](../../../packages/server/src/state/chat.ts)，[客户端按文本显示](../../../packages/client/src/features/chat/ChatPanel.tsx)。昵称可改且可能重名，因此显示名不足以辨认本人。需要区分同名发言时，可在聊天中显示场次内稳定的成员编号。
- [消息回执](../../../packages/server/src/state/chat.ts)按房间内的成员和请求 ID 去重。已有记录的请求只确认，不覆盖原文。回执最多保留 2048 条、约 15 分钟，仍在历史里的 ID 也会被识别。这防止确认丢失后重复展示，不能限制新消息的频率。
- [播放控制](../../../packages/server/src/socket/handlers/syncHandler.ts)检查当前房主，[播放状态](../../../packages/server/src/state/media.ts)复核媒体版本。[文件直传信令](../../../packages/server/src/socket/handlers/p2pHandler.ts)还核对传输双方、房间和版本。这些权限判断需要在每次操作时保留。

## 建议的处理顺序

1. **核实公网入口。** [Compose](../../../docker-compose.yml)默认向所有网卡发布 3000 端口，[应用](../../../packages/server/src/application.ts)提供 HTTP。是否从公网可达取决于实际网络。按[同机 Nginx 部署说明](../../DEPLOYMENT_GUIDE.md#通过-nginx-访问管理后台)设置 `LP_BIND_ADDRESS=127.0.0.1` 或用等效网络隔离。确认页面、`/socket.io/` 长轮询均走 HTTPS，升级后走 WSS。跨不可信网络回源时也要加密。
2. **限制入房尝试。** [房间口令](../../../packages/server/src/socket/handlers/authHandler.ts)可选，启用时为四位数字。应用层未见针对口令失败的限频。建议同时限制单个来源的总失败次数和它在同一场次的失败次数，连续输错后逐步增加等待时间。建房应有独立额度。房间逻辑目前优先取连接对端地址，反代下可能把多个访客视为同一地址。应先核实地址来源，可参考[管理登录的可信代理判断](../../../packages/server/src/admin/login.ts)。
3. **限制聊天广播。** 目前的[推荐限频](../../../packages/server/src/socket/handlers/chatHandler.ts)控制外部查询，在推荐卡首次广播后才执行。建议在广播普通文字和新推荐卡前分别检查成员及房间额度。已成功请求的重试应继续得到成功回执，限频拒绝不能留下成功记录。
4. **检查浏览器来源和凭据保护。** [连接入口](../../../packages/server/src/application.ts)未显式限制 `Origin`，需核实代理有无对应规则。建议按部署来源精确匹配，覆盖轮询和 WebSocket，单独处理合法的无来源请求。来源检查不能代替成员认证。其他网站不会自动取得[本机保存的恢复凭据](../../../packages/client/src/utils/storage.ts)，同源脚本却能读取，宜限制第三方脚本和部署同源的其他应用。

后续验收建议参照 [OWASP WebSocket 安全指南](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html)。在现有回归上补充对作者字段、来源和限频的断言，确认客户端附带的昵称、角色和目标房间不改变服务端归属，限频也不影响正常的重试和回房。

## 复测与局限

Linux，Node.js 24.24.0，pnpm 10.34.10，Socket.IO 两端均为 4.8.4，Playwright 1.66.0，Chromium 无头模式。仓库根目录执行以下命令。

```sh
pnpm --filter @local-party/server exec vitest run authHandler.test.ts syncHandler.test.ts p2pHandler.test.ts sharedRules.test.ts app.test.ts
pnpm --filter @local-party/client exec vitest run ChatPanel.test.tsx roomRequests.test.ts useAppStore.test.ts storage.test.ts
pnpm test auth-security.spec.ts online-video.chat.spec.ts --grep 'TC-03|TC-04|TC-06|TC-08|三条分享在两端原位展示' --output=test-results/socket-review-63cba15
pnpm test online-video.chat.spec.ts --grep '三条分享在两端原位展示' --timeout=90000 --output=test-results/socket-review-63cba15-retry
pnpm audit --prod
pnpm audit
```

服务端 180 条、客户端 65 条单测通过。口令入房、免密邀请、房主重连和同身份替换 4 个浏览器用例首次通过。双端聊天用例首次超过默认 30 秒，单独把运行时限调至 90 秒后用时 27.7 秒通过，未改断言。两次依赖检查均未报告已知漏洞，只覆盖当时的安全公告。

浏览器测试使用本机回环 HTTP 和内存数据库，无法证明线上证书、代理规则、端口隔离或流量限制已经生效。本次未检查实际公网部署。

## 入房与聊天限频

2026-12-30，同一工作区后续落实[入房冷却和聊天限额](../../COMMUNICATION_PROTOCOL.md#房间会话)。每个房间最多 7 人，已有[手机连续发送场景](../../../e2e/specs/mobile-safe-area.spec.ts)要求容纳 15 条连发。以此作为成员短时上限，全房允许同时容纳三人的这类连续发言。入房冷却只影响本场对应来源的密码尝试，不对全房停用密码。实际部署需另查[代理如何提供访客地址](../../DEPLOYMENT_GUIDE.md#房间连接的访客地址)。

[双房间回归](../../../packages/server/src/__tests__/unit/authHandler.test.ts)用两个独立房间核对邀请、移除、移交、播放和聊天。A 房主不能凭其身份改变 B 房，加入 B 房后按新席位判断权限。已确认成员可以签发本场邀请。房主主动退出或断线保护期满时，服务端可移交房主。这两项是[现行规则](../../COMMUNICATION_PROTOCOL.md#房间会话)。

在上述环境复跑了全部 387 条服务端单测、101 条相关客户端单测，均通过。浏览器选取口令、邀请、重连、身份替换、手机连续发言和双端推荐 6 项，每项时限 90 秒。首次双端推荐在前端热更新后未看到预期的待播数量，停止修改文件后原断言单独复测通过。复测命令如下。

```sh
pnpm --filter @local-party/server run test:unit:run
pnpm --filter @local-party/client exec vitest run ChatPanel.test.tsx roomRequests.test.ts RoomEntry.test.tsx useRoomLogic.test.ts RoomPage.test.tsx
pnpm test auth-security.spec.ts online-video.chat.spec.ts mobile-safe-area.spec.ts --grep 'TC-03|TC-04|TC-06|TC-08|三条分享在两端原位展示|连续发送消息后最新消息和输入框仍可见' --timeout=90000 --output=test-results/socket-limits
```

## 本场编号与其余限频

2026-12-30，项目所有者确认后，成员列表、发言和分享卡沿用[服务端的本场编号](../../../packages/server/src/sessions/screening.ts)，例如「小林 · B」。[场内顺序](../../../packages/server/src/state/roomStore.ts)随[短期快照](../../../packages/server/src/state/recovery.ts)恢复。历史保留当时的署名。编号仅用于显示，权限继续取决于已确认的连接和实时角色。

新启用的[建房、入房和改名额度](../../COMMUNICATION_PROTOCOL.md#房间会话)使用滚动窗口，跨连接保存计数。[成员状态广播](../../../packages/server/src/socket/memberStatus.ts)合并重复状态，短时超过额度时保留最后一次变化。该机制限制广播量，服务端仍接收报告。播放指令、字幕分块和直连协商有各自的时序要求，未套用成员状态限额。

数值是单进程的初始设置，尚无生产流量样本。生产经 Nginx 终止 TLS 时，需单独确认[房间连接的访客地址](../../DEPLOYMENT_GUIDE.md#房间连接的访客地址)。后台登录成功不能证明 Socket 路径也经过同一代理或已覆盖来源头。

初版分别配置后台和房间代理，模拟连接时观察到仅配置后台会让同一代理后的访客共用建房额度。同日[决定合并配置](../../decisions/README.md#管理与发布)后，以网桥地址 `172.18.0.1` 和回环绑定复核 Compose，确认 3000 只向 `127.0.0.1` 发布，容器只收到一个 `LP_TRUSTED_PROXY`。服务端单测验证了留空时共用对端额度、配置后按访客计数和转发链尾地址处理。

另用新成员在状态合并期间入房的场景复现过一次遗漏更新。即使状态返回合并前的值，也要补发最新状态，避免新成员保留中间值。

本轮通过了静态检查、生产构建、395 条服务端单测和 945 条客户端单测。与浏览器测试同时运行时，首次后台登录用例超过 5 秒，在浏览器结束后按原超时和断言复跑通过。入房和移除相关的 17 条浏览器测试通过，包含同名、改名后恢复、历史署名、同网移除和其他成员恢复。最后一轮复查同名成员、手机改名与移交、连续发言、双端推荐和分享选人，5 项均通过。两轮合计覆盖 21 个不同的浏览器用例。命令如下。

```sh
LP_BIND_ADDRESS=127.0.0.1 LP_TRUSTED_PROXY=172.18.0.1 docker compose config --quiet
pnpm lint
pnpm build
pnpm --filter @local-party/server run test:unit:run
pnpm --filter @local-party/client exec vitest run --maxWorkers=3
pnpm test auth-security.spec.ts kick-ban.spec.ts --timeout=90000 --output=test-results/alias-security
pnpm test auth-security.spec.ts mobile-layout.spec.ts p2p.spec.ts mobile-safe-area.spec.ts online-video.chat.spec.ts --grep '同名成员改名|手机点昵称原位改名|P2P 双人分享核对昵称和大小|连续发送消息后最新消息和输入框仍可见|三条分享在两端原位展示' --timeout=90000 --output=test-results/alias-interactions
```

统一代理变量后，复跑 395 条服务端单测、生产构建和场次记录联动测试，均通过。浏览器经同一个测试代理复查管理接口登录与退出、管理员关房、移除后同网新成员受限和原成员恢复，3 个用例通过。实际 Nginx 的来源头和应用端看到的代理 IP 仍须在部署时核对。

```sh
node e2e/smoke/session-records.mts
pnpm test admin.spec.ts kick-ban.spec.ts --grep '管理接口独立鉴权|管理员确认关房|同一网络的新成员' --timeout=90000 --output=test-results/proxy-e2e
```
