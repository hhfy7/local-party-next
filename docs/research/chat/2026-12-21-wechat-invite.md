# 朋友在微信里点一张卡片，怎样回到同一场放映？

2026-12-21 · Local Party Next `adc72d3` · Linux、Node.js 24.24.0、pnpm 10.34.10、Chrome for Testing 160。根据项目所有者提供的微信会话截图和「保留复制链接」的要求调研。本次没有接入平台账号、部署或向联系人发送消息。

## 结论

**暂缓微信卡片，继续点「邀请」直接复制本场链接。** 2026-12-21，项目所有者确认目前没有认证公众号和已备案域名，决定结束本轮调研，不改代码。保留手动复制、密码房 3 分钟免密邀请和现有的 Open Graph 预览。微信是否将粘贴的网址展开为卡片，由客户端决定。

微信网页 JS-SDK 可以预设转发图文，用户仍需在微信内通过右上角菜单选人发送。即使接入，也无法让外部浏览器直接弹出微信好友选择器。现有网址已能把朋友带到原场次，因此不为卡片单独申请账号、配置域名或增加分享抽屉。

将来若有具备自定义分享权限的公众号、可通过 JS 接口安全域名验证的站点，且仍有微信内转发需求，再按下文核对平台规则并做真机验证。系统分享、原生应用与 B 站能力仅作研究对照。

## 手机邀请抽屉

以下为未采用的交互方案，留作日后评估参考。抽屉从底部展开，只提供「分享到微信」和「复制链接」。点遮罩、下拉或按返回键收起，回到原来的视频和草稿。

| 场景 | 用户操作 | 页面反馈 |
| --- | --- | --- |
| 手机微信内，已配置好本场分享 | 点「邀请」→「分享到微信」 | 抽屉收起，箭头指向右上角「···」。用户在微信内选「转发给朋友」和收件人。已熟悉的用户可直接用微信菜单。 |
| 点「复制链接」 | 沿用服务端校验，成功再收起 | 显示有效期。剪贴板不可用时原位提供可选中的网址。取消不复制，不改变房内状态。 |
| 微信外或未接入的实例 | 顶栏显示「复制链接」 | 一次点击，省去单选抽屉。需要卡片时须在微信内打开网页。 |
| 微信内正在准备或配置失败 | 复制随时可用 | 准备期间提示「正在准备微信卡片」，失败提示「微信卡片暂不可用，请复制链接发送」。禁止以配置成功代替已发送。 |
| 密码房 | 在两行副文案里预告差异 | 卡片要求密码，复制链接保留 3 分钟免密。 |

认证与备案要求以[微信公众平台](https://mp.weixin.qq.com/)目标账号后台为准。优先核查已有账号是否有自定义分享权限和 JS 接口安全域名设置权，再决定是否申请认证服务号。核实域名验证文件可访问，按后台要求配置服务器出口 IP 白名单。仅用网页分享无须为此开发移动应用或小程序。通过微信开发文档索引核对了[调用凭据](https://developers.weixin.qq.com/doc/service/api/base/api_getaccesstoken)和[网页 JS-SDK 临时票据](https://developers.weixin.qq.com/doc/service/api/webdev/jssdk/api_getticket)。能获取票据不能证明已获自定义分享权限。

## 截图里能控制什么

截图展示了小红书和哔哩哔哩发到微信的消息。标题、两行摘要、右侧缩略图、播放标记和底部来源由微信呈现。作者与播放量可以作为摘要文字传入。单凭截图无法确定消息类型、播放标记来自封面还是客户端、点击会打开网页还是再唤起 App。截图也没有展示 B 站接收外部邀请的效果。

微信 Android [OpenSDK 6.8.44](https://repo.maven.apache.org/maven2/com/tencent/mm/opensdk/wechat-sdk-android/6.8.44/) 中，网页对象有 `webpageUrl`，视频对象有 `videoUrl`，消息另有标题、摘要和缩略图，发送请求可指定会话场景。可下载 AAR，解出 `classes.jar`，核对 `com.tencent.mm.opensdk.modelmsg` 下的 `WXWebpageObject`、`WXVideoObject`、`WXMediaMessage` 和 `SendMessageToWX$Req`。这些字段能说明传参方式，无法复原两家应用的接入协议。Local Party 的目标是邀请入房，分享网页就够用，不需要公开影片地址或上传本地视频。

| 从哪里发 | 用户操作与可控范围 | 不能承诺的效果 |
| --- | --- | --- |
| 任意浏览器复制 | 维持现有「邀请」一键复制。服务端提供 [Open Graph](https://ogp.me/) 供支持预览的平台抓取。 | 微信粘贴必定展开、按网页 CSS 排版、粘贴图片可以点击跳转。 |
| 手机浏览器 | 浏览器菜单分享，或在支持 [Web Share](https://www.w3.org/TR/web-share/) 的 HTTPS 页面由用户点击调用 `navigator.share`，传标题和本场 URL。用户在系统面板选目标。 | 网页指定微信、好友或最终样式。浏览器菜单和网页 API 也要分开测。成功返回不等于已送达。 |
| 微信内置浏览器 | 网页预先用 JS-SDK 设置给朋友的标题、摘要、图片和链接。用户点右上角菜单完成转发。朋友圈使用另一接口。 | 从外部浏览器直接拉起微信选人、用网页按钮代替用户发送、任意指定底部来源或播放键。 |
| 自有 iOS / Android 应用 | 需有移动应用并办理微信开放平台接入，按平台配置应用身份，交给 OpenSDK 发网页消息。 | 现有纯网页不能直接调用移动应用 SDK。仅为底部标识开发原生应用，投入较大。 |

[同网址两种发法的观察](https://www.huangcz.com/blog/wechat-whatsapp-link-preview/)中，粘贴得到文字，浏览器分享出现图文。[另一份手机实测](https://notes.fe-mm.com/pit/wechat)也记录过微信内转发退回文字。两者均为第三方案例，不能外推到所有机型、域名或入口。

## Local Party 的点击路径

示例卡片可以写「今晚一起看电影吗？」和「点开加入放映室，和我同步看、边看边聊。」右侧用主体居中的方形灯塔图。现有 1200 × 630 横图继续供通用预览。默认不展示昵称、片名、房间名、文件名、影片画面或实时人数，避免转发和缓存泄露私密场次信息。

1. **直接用本场网址。** 以 `https://cinema.example/local-party/room/AB123?session=0123456789abcdef0123` 为例。房号定位房间，`session` 区分同号的不同场次。这里无需短链、302 或下载中间页。新访客打开后填昵称加入，已有身份沿用回房逻辑。场次结束则提示，不把旧邀请导入同号新房。预览抓取、分享回调都不算入房。
2. **区分普通邀请与免密邀请。** [现有复制](../../../packages/client/src/features/room/RoomInviteButton.tsx)给密码房生成 3 分钟有效的 `#token=…`，仅供私发。候选方案中，微信卡片默认只带房号与场次，密码房提示「朋友需输入密码」，保留「复制免密链接」的原有效果。片段不会随普通 HTTP 请求发给服务器，主动交给分享 SDK 或系统面板仍会暴露给接收应用。不能把令牌放进预览、签名请求、图片、查询串或日志。
3. **点开后跳 App 是另一项能力。** 当前项目只需要网页。若未来有自有 App，再核验微信开放标签 `wx-open-launch-app` 的主体、关联和域名资格，由用户点击「打开 App」并传入本场标识，失败留在网页。不假定能强制拉起第三方 App。若要看 B 站原片，可另设原片链接，那条链接的目的地不再是同步房间。

[服务端预览](../../../packages/server/src/application.ts)已经输出「来一起看电影吧」、摘要、灯塔封面及同场网址。它不查询房间状态，过期卡片仍可能有图。[加入逻辑](../../../packages/client/src/features/room/useRoomLogic.ts)负责处理过期与密码。[上轮图文复制试验](../reviews/2026-12-19-screening/README.md#正式版站外邀请)验证过跨来源粘贴，项目所有者在微信体验后撤回了图文写入。

## 微信内定制图文的接入条件

- **先核资格。** [项目首页](../../../README.md)列出的公网入口是 HTTPS IP。仅有 HTTPS 证书无法证明已满足微信的域名验证要求。若重新评估，先核对公众号的分享接口权限、JS 接口安全域名和服务器出口 IP 配置。
- **准备签名。** 服务端保管公众号密钥，缓存 access token 和 `jsapi_ticket`，仅为本站允许的页面签名。签名采用微信当前看到的完整页面 URL，保留查询参数、去掉 `#` 和后续片段。分享目标 `link` 单独生成，必须符合对应安全域名规则。不要用未经校验的外部 URL 作为签名输入。
- **设置内容。** 在微信内提前完成 `wx.config`，在 `wx.ready` 中调用 `wx.updateAppMessageShareData` 设置 `title`、`desc`、`imgUrl`、`link`。图片可公开匿名读取。朋友圈另配 `wx.updateTimelineShareData`。成功只表示配置完成。房间切换、退出或签名失败时防止沿用旧邀请。当前是单页应用，要单独测从首页建房后转发、直接打开房间后转发，以及 iOS 与 Android 对签名 URL 的处理。
- **保留用户选择。** 微信内用「点右上角 … 转发给朋友」提示，普通浏览器沿用复制。取消后留在原页，不自动复制。

**证据限制。** 本次访问微信[网页 JS-SDK](https://developers.weixin.qq.com/doc/service/guide/h5/jssdk)、[移动应用分享](https://developers.weixin.qq.com/doc/oplatform/Mobile_App/Share_and_Favorites/Android.html)和[开放标签](https://developers.weixin.qq.com/doc/offiaccount/OA_Web_Apps/Wechat_Open_Tag.html)文档时网络返回 403。网页字段核对了[社区分发包 1.6.5](https://registry.npmjs.org/weixin-js-sdk/-/weixin-js-sdk-1.6.5.tgz)的 `package/index.js`、[签名实现](https://github.com/eric-guo/wechat/blob/main/lib/wechat/helpers.rb)及[分享接入案例](https://www.sunzhongwei.com/share-forward-webpage-links-within-wechat-optimize-message-card-display-using-wechat-js-sdk)。移动端核对了腾讯发布的 Android SDK。最新账号权限、开放标签条件和客户端呈现仍需通过微信后台与真机确认。

## 分享到哔哩哔哩

[B 站小程序的 bl.share](https://miniapp.bilibili.com/miniprogram-docs/api/share/bl.share/) 有动态输入框文案 `biliContent`、私信标题 `biliMessageTitle`、图片及小程序页面 `path`。它面向 B 站小程序，文档里的路径示例是 `/pages/index?id=xxx`。这不能证明普通网页可以传入任意站外网址作为卡片目标。在[哔哩哔哩开放平台](https://open.bilibili.com/)公开资料中未核实面向普通 H5 的同等外链卡片能力。本轮只保留复制，不单设 B 站入口。不要把私密邀请默认发到公开动态。

## 怎么验证

本地复测现有逻辑，服务端 1 项、客户端 25 项、浏览器 5 项通过。覆盖预览排除凭据、文本复制与手动复制、访客打开同场、旧场次拒绝、免密加入和失效后补密码。可在仓库根目录执行以下命令。

```sh
pnpm --filter @local-party/server test:unit:run src/__tests__/unit/app.test.ts -t '邀请首屏'
pnpm --filter @local-party/client test:unit:run RoomInviteButton.test.tsx RoomEntry.test.tsx
pnpm test auth-security.spec.ts screening-entry.spec.ts -g '点邀请直接复制|免密邀请失效|免密加入|首页粘贴邀请核对场次|剪贴板不可用时' --workers=1
```

**如重启方案，需做真机验证。** 用两台设备和测试账号，分别记录发送与接收端系统、微信版本、打开网页的入口、收到的消息样式、标题与缩略图、点击后场次及能否加入。对照粘贴网址与微信菜单转发。密码房另验卡片要求密码、复制免密链接仍有效、去掉片段后可补密码，换场后旧卡不能误入新房。再确认微信内播放和同步是否正常。设置成功、收到卡片、正确入房、能一起看应分别记录。只留脱敏截图，避免记录令牌。
