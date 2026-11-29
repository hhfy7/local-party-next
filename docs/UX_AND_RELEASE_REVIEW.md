# Local Party Next usability and release review

Baseline review before the room and player changes. See the [current architecture](CURRENT_ARCHITECTURE.md), [protocol](COMMUNICATION_PROTOCOL.md), and [deployment guide](DEPLOYMENT_GUIDE.md) for current behavior.

Review date 2026-11-29. The local server and client ran from `master-4f27bc5-dirty`. The review used a new test room with two participants. Desktop and phone layouts ran in Chromium. The transfer tests used two browser contexts on one computer.

Start with the room name and nickname. A host enters a room name when they create a room, but both participants see only the room code. A participant can save a new nickname and get a success message while both participants still see the old nickname. Fix these two data flows before changing the style of the editor.

In this review, **room code** means the five characters in an invite link. **Room name** means the text in `房间名称`. **Nickname** means the participant name in `你的昵称`. The check mark in the screenshot saves the nickname. Use the room, host, member, and file transfer terms in the [current architecture](CURRENT_ARCHITECTURE.md).

## P1 Fix the room and player flows

### The room name disappears after room creation

**Reproduce.** Create a room with `审查房主` as the nickname and `夜场放映` as the room name. Open the room on desktop and at phone width. Join the same room as a member. Both views show `Room` followed by the code. They do not show `夜场放映`.

**Cause.** The server saves the room name. The `room_joined` event omits it on create and join. The desktop header and phone settings show the code only. [Create handler](../packages/server/src/socket/handlers/authHandler.ts#L45) · [Join handler](../packages/server/src/socket/handlers/authHandler.ts#L209) · [Shared events](../packages/shared/src/types.ts#L42) · [Desktop header](../packages/client/src/components/room/SidebarHeader.tsx#L38) · [Phone settings](../packages/client/src/components/room/MobileView.tsx)

**Accept when.** The host and the member see the same room name and room code after create, join, refresh, and reconnect. Keep the code easy to copy. An empty name uses the existing default. Update the shared event type, server emitters, client state, and both views together.

### Saving a nickname leaves the old value in the room

**Reproduce.** In the desktop sidebar, click `修改`. Enter a new nickname. Press Enter. The app shows `昵称已更新 (刷新后完全同步)`. The identity card and the member list still show the old nickname. When you open the editor again, it starts with the old value. The phone settings have the same result. The other participant sees the new nickname after you refresh and rejoin.

**Cause.** Both save handlers write to browser storage. They do not update the server or the current room state. In the automatic reconnect path, the old in-memory nickname has priority over the stored value. The join callback then saves the name that it sent. [Desktop save](../packages/client/src/pages/RoomPage.tsx#L192) · [Shared nickname editor](../packages/client/src/components/room/NameEditor.tsx) · [Reconnect](../packages/client/src/hooks/useRoomLogic.ts#L48)

**Accept when.** The server validates the new nickname and sends the result. After success, both participants see it in the member list and new chat messages. Refresh and reconnect keep the saved value. If the server rejects the change, the editor keeps the draft and shows the error. Reuse one edit action on desktop and phone.

### The nickname controls are hard to find and use

**Observed.** `修改` has zero opacity until the pointer hovers over the card. It stays hidden on a touch-only viewport and when it gets keyboard focus. The save and cancel buttons have no accessible names. The label disappears when edit starts. The editor submits on Enter without checking if the input method is still composing text. [Desktop editor](../packages/client/src/components/room/NameEditor.tsx#L20)

**Accept when.** `修改昵称` is visible at rest. The field has a persistent `昵称` label. Give save and cancel clear names and a visible focus state. Keep the draft until save succeeds or the participant cancels. Test Enter, Escape, and a Chinese input method. Confirm that the desktop sidebar and phone settings can fit the editor at 320 CSS px.

### A short phone viewport hides the join action

**Reproduce.** Open an invite link at 320 × 410 CSS px with no saved nickname. In Chromium, `进入聚会` starts at about y=428. The document has no vertical scroll range, so a touch user cannot reach the button. The invite form uses a fixed, centered panel with 48 px inner padding. [Join form](../packages/client/src/components/modals/JoinModal.tsx#L23)

**Accept when.** A member can reach the nickname field, optional password field, error, and join button on a short phone viewport. Repeat with the software keyboard open and in landscape. Use a scrollable content area and reduce padding at short heights. Associate the visible labels with their fields. Name the password visibility and back buttons where they occur.

### The video player takes Space from buttons

**Reproduce.** Load a video on desktop. Focus `复制房间邀请链接`. Press Space. The video starts and the invite button does not activate. The window handler skips `INPUT` and `TEXTAREA` only. [Player shortcuts](../packages/client/src/components/video/VideoPlayer.tsx#L104)

**Accept when.** Space operates the focused button. Arrow keys work in the focused control. Player shortcuts work in the player and do not change playback while a dialog is open.

### A host can start a new video while the member still plays the old video

**Reproduce.** Both participants select video A and the host plays it. The host selects a different video B. The member's video pauses. When the host plays B, the member resumes A with no notice. The two Blob hashes were different and both players reported that they were playing.

**Cause.** The host sends a pause at zero on video replacement. The member applies later playback events to the loaded video without checking which video the events refer to. The current lifecycle test gives the member a new file before the host plays again. Also, `small-video.mp4` and `video2.mp4` have the same SHA-256 hash. [Host replacement](../packages/client/src/pages/RoomPage.tsx#L95) · [Member sync](../packages/client/src/hooks/useVideoSync.ts#L131) · [Lifecycle test](../e2e/specs/lifecycle.spec.ts#L47)

**Accept when.** When the host changes the video, the member sees that they must select the new video or accept its transfer. Room playback events change the member's player only when the loaded file matches the current room video. Test with two different files and check what happens when the host plays before the member loads B.

## P2 Improve the room layout and feedback

| Area | Current result | Change and check |
| --- | --- | --- |
| Phone chat | An unsent draft disappears after you switch to `成员` or `设置`. When any message arrives, the chat scrolls to the bottom. | Keep the draft while the room is open. Follow new messages when the participant is near the bottom. Check that the scroll position stays stable when they read older messages. [Mobile view](../packages/client/src/components/room/MobileView.tsx#L89) · [Chat panel](../packages/client/src/components/chat/ChatPanel.tsx#L25) |
| Phone room actions | The default view opens on chat. The invite action is an icon in `设置`. The desktop room has a separate sidebar. At 844 × 390 the phone-width test crosses into the desktop layout. | Make `邀请成员` easy to find before a member joins. Measure how much space the player has in landscape. Keep a way to hide the sidebar. Use the same Chinese terms for `房间`, `昵称`, `房主`, and `我` on both layouts. [Mobile view](../packages/client/src/components/room/MobileView.tsx#L89) · [Desktop sidebar](../packages/client/src/components/room/DesktopSidebar.tsx#L103) |
| Subtitles | The only subtitle file picker is in the desktop sidebar. Its input is hidden from keyboard focus. The phone view offers video actions but no subtitle picker. | Give the host a visible `添加字幕` action after video selection on desktop and phone. Test SRT and VTT selection with a keyboard and on a phone. Check that the member receives the subtitle. [Video actions](../packages/client/src/components/room/VideoActions.tsx#L30) · [Phone actions](../packages/client/src/components/room/MobileView.tsx#L156) |
| Clear chat | When the host opens the confirmation, two copies of the dialog text appear in the DOM and are visible. Each responsive branch renders its own dialog outside the container that hides that branch. | Render one dialog per room. Test that focus moves into the dialog, Escape closes it, and focus returns to the control. The transfer confirmation already uses `dialog`. [Desktop confirmation](../packages/client/src/components/room/DesktopSidebar.tsx#L79) · [Phone confirmation](../packages/client/src/components/room/MobileView.tsx#L65) · [Transfer dialog](../packages/client/src/components/modals/TransferConfirmModal.tsx#L18) |
| Color and type | Inactive phone tab text has about 2.6:1 contrast on white. Several secondary labels use small gray text. The sidebar contains English labels such as `Your Identity` and `HOST`. | Keep indigo for the primary action, and use a darker neutral for text and essential icons. Use 4.5:1 for normal text. Give active tabs a clear text, icon, or border change. Check the light room and the room with video loaded. [Mobile tabs](../packages/client/src/components/MobileTabs.tsx#L74) · [WCAG 2.2 text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) |
| Motion | The nickname editor runs a 400 ms fade with reduced motion enabled in Chromium. The desktop sidebar uses a 500 ms layout transition. The drag overlay has an animation on its icon. | Respect `prefers-reduced-motion`. Keep changes in focus and layout immediate for the editor. Use short transitions where they show a change in state. Stop the drag animation when the overlay is hidden. [Animation rules](../packages/client/src/index.css#L19) · [Desktop sidebar](../packages/client/src/components/room/DesktopSidebar.tsx#L103) · [Drag overlay](../packages/client/src/components/room/VideoStage.tsx#L121) · [W3C reduced motion example](https://www.w3.org/WAI/WCAG22/Techniques/css/C39) |

## P2P file transfer

All three P2P E2E tests passed. The desktop and phone transfer cases verified the SHA-256 hash of a 987,616-byte MP4 and checked playback synchronization. The third case covered rejection, cancellation, collapse, and a second share. The 19 E2E tests outside P2P and the 16 unit tests selected for P2P also passed. [P2P scenarios](../e2e/specs/p2p.spec.ts#L42)

1. **Connection failure across networks.** The client has STUN servers only and waits up to 45 seconds for a direct connection. Once connected, it ends the transfer after 60 seconds without progress. Some pairs of networks have no direct route. Add TURN for the release if remote file sharing is a requirement. Keep direct ICE paths enabled. In a relay-only test, verify a `relay` candidate and a matching file hash. Run another test across Wi-Fi and mobile data with the standard ICE policy. [ICE configuration](../packages/client/src/utils/p2pConstants.ts#L1) · [Connection timeout](../packages/client/src/utils/timingConstants.ts#L14) · [Progress timeout](../packages/client/src/hooks/p2p/TransferSession.ts#L222)
2. **Transfers end when the room socket disconnects.** In a local test, closing only the host's Socket.IO WebSocket at 6% ended the transfer on both clients before the member obtained a file. The browser closes the peer connection when the room socket disconnects. The server also ends the transfer when a participant leaves. The current retry starts at zero. Check this behavior on a real network change. If the release requires only restart from zero, state that in the progress panel and check that one click starts a new transfer. [Client disconnect](../packages/client/src/hooks/useP2PManager.ts#L68) · [Server cleanup](../packages/server/src/socket/handlers/p2pHandler.ts#L12)
3. **Phone memory grows with file size.** The receiver keeps the chunks in an array until it can create a `File`. There is no product file-size limit. Test the file sizes the host normally uses on iOS Safari and Android Chrome. Record the largest successful transfer and whether the browser reloads or stalls. Use the result to set a supported size or adopt a file-writing approach. [File receiver](../packages/client/src/utils/p2p/FileReceiver.ts#L3) · [Server file metadata check](../packages/server/src/socket/handlers/p2pHandler.ts#L56)

Keep connection stages clear in the progress panel. It already shows waiting, connecting, transferring, and confirmation. When the connection fails, show how to restart the transfer or select the same file on both devices. After real network tests, document which direct and relay paths work. [Progress panel](../packages/client/src/components/transfer/TransferProgress.tsx#L17)

## Public release

### Render for a free first release

One Render Free Web Service can host this app at an `onrender.com` subdomain with managed HTTPS and WSS. Render gives each workspace 750 free instance hours per month. After 15 minutes with no incoming HTTP or WebSocket message, the service can stop. A new request takes about one minute to start it. The app keeps rooms in memory, so a process restart ends existing rooms. The `0.5c-512mb` plan costs USD 7 per month and stays up during idle periods. A deploy or another process restart still ends those rooms. [Render Free](https://render.com/docs/free) · [Web Services](https://render.com/docs/web-services) · [TLS](https://render.com/docs/tls) · [WebSockets](https://render.com/docs/websocket) · [Compute prices](https://render.com/pricing) · [Paid idle behavior](https://render.com/docs/faq)

The current Docker Compose file starts two containers. For a single Render service, serve the Vite build through Express and use the same origin for `/socket.io/`. Keep the current `/local-party/` build base, add the SPA fallback for direct invite URLs, and add a health endpoint. Listen on Render's `PORT`. The existing VPS deployment can continue to use Compose. [Server entry](../packages/server/src/app.ts#L11) · [Vite base](../packages/client/vite.config.ts#L20) · [Compose deployment](DEPLOYMENT_GUIDE.md)

Before a public release, validate incoming room event data on the server. The create handler reads fields as strings before checking their types. Ensure a bad request has a clear error and leaves the service running. Limit repeated password attempts when users join a room. For Compose, keep ports 3000 and 4000 behind the HTTPS gateway. Check IP-based room bans behind the chosen proxy. The current handler can use the proxy address for both members and block a different person when they join. Test with different client addresses. [Create data](../packages/server/src/socket/handlers/authHandler.ts#L25) · [Room bans](../packages/server/src/socket/handlers/authHandler.ts#L99) · [Nginx proxy](../packages/client/nginx.conf#L21) · [Compose ports](../docker-compose.yml#L11)

### A free VM for the existing Compose setup

An OCI Always Free VM with a public IP can run the existing Docker Compose services. Duck DNS can provide a free subdomain. Caddy can proxy the site and Socket.IO and manage the public TLS certificate. This setup needs someone to maintain the VM. OCI capacity varies by region, and OCI can reclaim an idle Always Free VM. [OCI Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) · [Duck DNS](https://www.duckdns.org/why.jsp) · [Caddy HTTPS](https://caddyserver.com/docs/automatic-https) · [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

### TURN for remote file sharing

Cloudflare Realtime TURN provides TURN over UDP and TURN over TLS on port 443. The published shared quota for TURN and SFU is 1,000 GB per month. After that it costs USD 0.05 per GB sent from Cloudflare to clients. The server should give short-lived TURN credentials to participants in an accepted transfer. Keep the long-term key on the server. Cloudflare lists TURN outside its China network. Test the actual paths from the target networks in mainland China before relying on it. [TURN service](https://developers.cloudflare.com/realtime/turn/) · [Pricing](https://developers.cloudflare.com/realtime/sfu/platform/pricing/) · [Credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)

## Test and document the fixes

- Extend desktop and phone E2E tests for the room name, nickname save and reconnect, short join form, and keyboard actions. Test the new behavior with the host and the member in separate browser contexts.
- Update the mobile layout tests when the room header and settings change. A screenshot can verify layout. Also assert that the action is visible, reachable, and changes room state. Use iOS Safari and Android Chrome on real phones for the keyboard, file selection, safe areas, background recovery, and network changes. [Current mobile test](../e2e/specs/mobile-layout.spec.ts) · [Test configuration](../playwright.config.ts)
- After changes, update the current architecture for user-visible behavior and the communication protocol for event data and ordering. Keep reproduction data and acceptance checks in the AI test instructions. Put the selected public release path in the deployment guide and include direct invite, reconnect, and cross-network checks. [Architecture](CURRENT_ARCHITECTURE.md) · [Protocol](COMMUNICATION_PROTOCOL.md) · [AI test instructions](AI_TEST_INSTRUCTIONS.md) · [Deployment guide](DEPLOYMENT_GUIDE.md)
