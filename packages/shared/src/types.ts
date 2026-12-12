export type FollowState =
  'following' | 'local' | 'blocked' | 'waiting' | 'offline' | 'unmatched'

export interface User {
  id: string
  username: string
  clientId: string // 浏览器唯一ID
  roomId: string
  followState?: FollowState
  videoDuration?: number // 视频时长 (秒)
  fileName?: string // 文件名
  fileSize?: number
  fileHash?: string
  onlinePlayback?: { revision: number; status: 'ready' | 'failed' }
}

export const MAX_MESSAGES = 100
export const MAX_USERNAME_LEN = 12

export function normalizeNickname(value: unknown): string {
  return typeof value === 'string'
    ? value
        .trim()
        .slice(0, MAX_USERNAME_LEN)
        .replace(/[\uD800-\uDBFF]$/u, '')
        .trimEnd()
    : ''
}
export const MAX_CONTENT_LEN = 200
export const ROOM_CAPACITY = 7
export const MAX_SHARE_RECIPIENTS = 2
export const MAX_PARALLEL_TRANSFERS = 2

interface MessageBase {
  id: string
  content: string
  timestamp: number
}

export interface ShareMessage extends MessageBase {
  type: 'share'
  transferId: string
  sender: string
  recipient: string
  recipientClientId: string
  size: number
  revision: number
  position: number
  state: { status: 'offered' | 'accepted' } | TransferResult
}

export type ChatMessage =
  | ShareMessage
  | (MessageBase & { type: 'text'; memberId: string; username: string })
  | (MessageBase & {
      type: 'system'
      kind: 'playback' | 'subtitle' | 'host'
      username?: string
    })

export function isActiveShare(message: ChatMessage) {
  return (
    message.type === 'share' &&
    (message.state.status === 'offered' || message.state.status === 'accepted')
  )
}

export function activeShareFor(history: ChatMessage[], clientId?: string) {
  return history.find(
    (item): item is ShareMessage =>
      item.type === 'share' &&
      isActiveShare(item) &&
      (clientId === undefined || item.recipientClientId === clientId),
  )
}

// Keep an invitation actionable even when the room fills or clears its history.
export function mergeChatMessage(history: ChatMessage[], message: ChatMessage) {
  const index = history.findIndex(item => item.id === message.id)
  if (index !== -1)
    return history.map((item, i) => (i === index ? message : item))
  const next = [...history, message]
  if (next.length > MAX_MESSAGES) {
    const oldest = next.findIndex(item => !isActiveShare(item))
    if (oldest !== -1) next.splice(oldest, 1)
  }
  return next
}

export interface FileIdentity {
  fileName: string
  fileSize: number
  fileHash: string
}

export interface VideoPart {
  id: string
  label: string
  durationSeconds: number
}

export interface VideoCandidate {
  coverUrl?: string
  candidateId: string
  provider: { id: string; name: string }
  title: string
  partLabel: string
  parts: VideoPart[]
  selectedPartId: string
}

export interface StreamAddress {
  version: number
  url: string
}

export type OnlineVideo = {
  kind: 'online'
  provider: VideoCandidate['provider']
  videoId: string
  title: string
  part: VideoPart
} & ({ player: 'native'; stream: StreamAddress } | { player: 'youtube' })

export type MediaSource = { kind: 'file'; file: FileIdentity } | OnlineVideo

export function roomFile(media: RoomMedia) {
  return media.source?.kind === 'file' ? media.source.file : null
}

export function sameFile(
  a: Partial<FileIdentity> | null,
  b: FileIdentity | null,
) {
  return !!a && !!b && a.fileHash === b.fileHash && a.fileSize === b.fileSize
}

export function isReady(user: User, media: RoomMedia) {
  return media.source?.kind === 'online'
    ? user.onlinePlayback?.revision === media.revision &&
        user.onlinePlayback.status === 'ready'
    : sameFile(user, roomFile(media))
}

export interface PlaybackCommand {
  revision: number
  kind:
    | 'play'
    | 'pause'
    | 'seek'
    | 'heartbeat'
    | 'restore'
    | 'rate'
    | 'waiting'
    | 'ended'
  timestamp: number
  rate: number
  state: 'playing' | 'paused' | 'waiting' | 'ended'
}

export interface PlaybackSnapshot extends PlaybackCommand {
  sequence: number
  sampledAt: number
}

export interface Subtitle {
  name: string
  content: string // normalized WebVTT
}

export interface RoomMedia {
  revision: number
  source: MediaSource | null
  playback: PlaybackSnapshot | null
  subtitle: Subtitle | null
}

// Scoped to one room. A new address or title never changes the playback session.
// An array encoding avoids separator collisions between platform-defined IDs.
export function onlineSessionKey(media: RoomMedia) {
  const source = media.source
  return source?.kind === 'online'
    ? JSON.stringify([
        media.revision,
        source.provider.id,
        source.videoId,
        source.part.id,
      ])
    : null
}

export function emptyMedia(revision = 0): RoomMedia {
  return { revision, source: null, playback: null, subtitle: null }
}

// Socket 服务端事件 (Server -> Client)
export interface ServerToClientEvents {
  room_joined: (data: {
    roomId: string
    roomName: string
    hostId: string
    history: ChatMessage[]
    users: User[]
    resumeToken: string
    media: RoomMedia
  }) => void
  user_joined: (user: User) => void
  user_left: (userId: string) => void
  user_updated: (user: User) => void
  host_updated: (newHostId: string) => void
  media_updated: (media: RoomMedia) => void
  playback_updated: (playback: PlaybackSnapshot) => void
  receive_message: (msg: ChatMessage) => void
  chat_cleared: () => void
  kicked: (reason: string) => void

  // 房主邀请成员接收文件，成员同意后交换 WebRTC 信令
  receive_transfer_offer: (
    id: string,
    file: TransferFileInfo,
    revision: number,
  ) => void
  transfer_queued: (id: string) => void
  transfer_accepted: (id: string) => void
  transfer_description: (id: string, description: TransferDescription) => void
  ice_candidate: (id: string, candidate: TransferIceCandidate) => void
  transfer_ended: (id: string, result: TransferResult) => void
}

export type ErrorCode =
  | 'invalid_input'
  | 'invalid_password'
  | 'password_required'
  | 'wrong_password'
  | 'invalid_invite'
  | 'room_missing'
  | 'room_full'
  | 'banned'
  | 'identity_conflict'
  | 'not_connected'
  | 'forbidden'
  | 'member_missing'
  | 'busy'
  | 'cancelled'
  | 'timeout'
  | 'invalid_media'
  | 'unsupported_source'
  | 'part_missing'
  | 'source_unavailable'
  | 'maintenance'

export type Failure = { success: false; code: ErrorCode; error: string }
export type Reply<T extends object = Record<never, never>> =
  ({ success: true } & T) | Failure
export type RoomReply = Reply<{ roomId: string }>

// Socket 客户端事件 (Client -> Server)
export interface ClientToServerEvents {
  join_room: (
    data: {
      roomId: string
      username: string
      clientId: string
      password?: string
      token?: string
      resumeToken?: string
    },
    callback: (res: RoomReply) => void,
  ) => void
  generate_invite_token: (
    data: { roomId: string },
    callback: (res: Reply<{ token?: string }>) => void,
  ) => void
  create_room: (
    data: {
      roomName: string
      username: string
      clientId: string
      password?: string
    },
    callback: (res: RoomReply) => void,
  ) => void
  leave_room: () => void
  update_nickname: (nickname: string, callback: (res: Reply) => void) => void
  send_message: (
    data: { id: string; content: string },
    reply: (result: { success: boolean }) => void,
  ) => void
  update_media: (
    data:
      | { file: FileIdentity; duration: number }
      | { file: null; revision: number },
  ) => void
  identify_video: (
    input: string,
    reply: (result: Reply<{ candidate: VideoCandidate }>) => void,
  ) => void
  select_video: (
    data: { candidateId: string; partId: string; revision: number },
    reply: (result: Reply) => void,
  ) => void
  online_ready: (data: { revision: number; duration: number | null }) => void
  refresh_stream: (
    data: { revision: number; version: number },
    reply: (result: Reply<{ stream: StreamAddress }>) => void,
  ) => void
  update_follow_state: (status: FollowState) => void
  playback_command: (command: PlaybackCommand) => void
  sync_subtitle: (
    data: { revision: number; subtitle: Subtitle | null },
    callback: (reply: Reply) => void,
  ) => void
  measure_latency: (callback: () => void) => void
  kick_user: (
    data: { targetUserId: string },
    callback: (res: Reply) => void,
  ) => void
  clear_chat_history: () => void // 清空聊天记录 (仅房主)

  send_transfer_offer: (
    file: TransferFileInfo,
    revision: number,
    targets: { id: string; receiverId: string }[],
    callback: (result: Reply) => void,
  ) => void
  accept_transfer: (id: string) => void
  send_transfer_description: (
    id: string,
    description: TransferDescription,
  ) => void
  send_ice_candidate: (id: string, candidate: TransferIceCandidate) => void
  end_transfer: (id: string, result: TransferResult) => void
}

export interface TransferDescription {
  type: 'offer' | 'answer'
  sdp: string
}

export interface TransferIceCandidate {
  candidate: string
  sdpMid: string | null
  sdpMLineIndex: number | null
  usernameFragment: string | null
}

export const MAX_TRANSFER_BYTES = 8 * 1024 ** 3

export interface TransferFileInfo {
  name: string
  size: number
  type: string
  sha256: string
}

export type TransferResult =
  | { status: 'completed' | 'rejected' | 'cancelled' }
  | { status: 'failed'; reason: string; details?: string }

export const formatDuration = (seconds: number) => {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  const pad = (n: number) => n.toString().padStart(2, '0')
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}
