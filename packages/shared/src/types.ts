import type { VideoSiteId } from './videoLinks'
export { startDeadline } from './deadline'
export type FollowState =
  | 'following'
  | 'paused'
  | 'blocked'
  | 'waiting'
  | 'offline'
  | 'unmatched'
  | 'unsupportedRate'

// A transient observation, independent of the member's playback intent.
export type FollowDetail =
  | { kind: 'behind'; seconds: number }
  | { kind: 'waitingForHost' | 'checking' | 'buffering' }

export function followDetailKey(detail?: FollowDetail) {
  return detail?.kind === 'behind'
    ? String(detail.seconds)
    : (detail?.kind ?? '')
}

export interface User {
  id: string
  username: string
  alias: string
  clientId: string // 浏览器唯一ID
  roomId: string
  awaitingReceipt?: true
  followState?: FollowState
  followDetail?: FollowDetail
  matchedRevision?: number
  playbackStatus?: 'loading' | 'ready' | 'failed'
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
  senderAlias: string
  recipient: string
  recipientAlias: string
  recipientClientId: string
  size: number
  revision: number
  position: number
  state: { status: 'offered' | 'accepted' } | TransferResult
}

export interface RecommendationMessage extends MessageBase {
  type: 'recommendation'
  memberId: string
  username: string
  alias: string
  provider: VideoCandidate['provider']
  videoId?: string
  partId?: string
  appTitle?: boolean
  state:
    | { status: 'loading' }
    | { status: 'failed'; error: string; providerUnavailable?: boolean }
    | { status: 'ready'; video: VideoSummary }
}

export interface VideoSummary {
  videoId: string
  title: string
  coverUrl?: string
  part: VideoPart
  multiple: boolean
  multiPart: boolean
}

export type ChatMessage =
  | RecommendationMessage
  | ShareMessage
  | (MessageBase & {
      type: 'text'
      memberId: string
      username: string
      alias: string
    })
  | (MessageBase & {
      type: 'system'
      kind: 'playback' | 'subtitle' | 'host'
      username: string
      alias: string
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
  if (index !== -1) {
    const previous = history[index]
    if (
      previous?.type === 'share' &&
      (message.type !== 'share' ||
        previous.transferId !== message.transferId ||
        !isActiveShare(previous) ||
        message.state.status === 'offered' ||
        message.state.status === previous.state.status)
    )
      return history
    return history.map((item, i) => (i === index ? message : item))
  }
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
  aspectRatio?: number
  id: string
  label: string
  durationSeconds: number
}

export interface CollectionEpisode {
  videoId: string
  cid: number
  title: string
  coverUrl?: string
  part: VideoPart
}

export interface VideoCollection {
  title: string
  index: number
  episodes: CollectionEpisode[]
}

export interface SeriesPosition {
  startRevision: number
  index: number
  total: number
  nextTitle?: string
}

export interface VideoCandidate {
  videoId: string
  collection?: VideoCollection
  coverUrl?: string
  candidateId: string
  provider: { id: VideoSiteId; name: string }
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
  series?: SeriesPosition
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

export function isMatched(user: User, media: RoomMedia) {
  return !!media.source && user.matchedRevision === media.revision
}

export function canPlay(user: User, media: RoomMedia) {
  return isMatched(user, media) && user.playbackStatus === 'ready'
}

export function canTransferHostTo(user: User, media: RoomMedia) {
  if (user.awaitingReceipt) return false
  if (!media.source) return true
  if (!canPlay(user, media)) return false
  // Members can also wait because the host paused or is buffering.
  return (
    !user.followState ||
    user.followState === 'following' ||
    user.followState === 'paused' ||
    (user.followState === 'waiting' && media.playback?.state !== 'playing')
  )
}

export type FileMatch = { revision: number } & (
  | { matched: false }
  | { matched: true; status: 'loading' | 'failed' }
  | { matched: true; status: 'ready'; duration: number }
)

export const PLAYBACK_SAMPLE_WINDOW_MS = 1000
export const FOLLOW_REPORT_TTL_MS = 6000

interface PlaybackState {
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
  /** Present only while a host is holding a temporary playback speed. */
  baseRate?: number
  state: 'playing' | 'paused' | 'waiting' | 'ended'
}

export interface PlaybackCommand extends PlaybackState {
  capturedAt?: number
  afterSequence?: number
}

export interface PlaybackSnapshot extends PlaybackState {
  sequence: number
  /** The requested frame stays fixed while the playing clock advances. */
  lastSeek: { sequence: number; timestamp: number } | null
  sampledAt: number
}

export const MAX_SUBTITLE_BYTES = 500_000

export const SUBTITLE_CHUNK_BYTES = 4096

export interface SubtitleInfo {
  name: string
  version: string
  size: number // bytes on the wire
  gzip: boolean
}

export interface SubtitleUpload extends Omit<SubtitleInfo, 'version'> {
  version: string | null // assigned by the server on the first chunk
  offset: number
  chunk: Uint8Array
}

export interface Subtitle {
  name: string
  content: string // normalized WebVTT
}

export interface RoomMedia {
  revision: number
  source: MediaSource | null
  playback: PlaybackSnapshot | null
  subtitle: SubtitleInfo | null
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

export const MAINTENANCE_DRAIN_MS = 5 * 60_000
export interface MaintenancePlan {
  deadline: number
  serverTime: number
}

// Socket 服务端事件 (Server -> Client)
export interface ServerToClientEvents {
  room_closed: (instanceId: string, stopped: boolean) => void
  maintenance: (plan: MaintenancePlan | null) => void
  client_build: (buildTime: string) => void
  confirm_room: (requestId: string, reply: (current: boolean) => void) => void
  user_joined: (user: User) => void
  user_left: (userId: string) => void
  user_updated: (user: User) => void
  host_updated: (newHostId: string) => void
  media_updated: (media: RoomMedia) => void
  playback_updated: (playback: PlaybackSnapshot) => void
  receive_message: (msg: ChatMessage) => void
  chat_cleared: () => void
  kicked: (reason: string, cause: 'removed' | 'replaced' | 'timeout') => void

  // 房主邀请成员接收文件，成员同意后交换 WebRTC 信令
  receive_transfer_offer: (
    id: string,
    file: TransferFileInfo,
    revision: number,
  ) => void
  transfer_queued: (id: string) => void
  transfer_accepted: (id: string) => void
  transfer_interrupted: (id: string) => void
  transfer_rejoined: (id: string, peerId: string) => void
  ice_restart_requested: (id: string, round: number) => void
  transfer_description: (id: string, description: TransferDescription) => void
  ice_candidate: (id: string, candidate: TransferIceCandidate) => void
  transfer_ended: (
    id: string,
    result: TransferResult,
    receipt?: IceReceipt,
  ) => void
}

export type ErrorCode =
  | 'invalid_input'
  | 'invalid_password'
  | 'password_required'
  | 'wrong_password'
  | 'invalid_invite'
  | 'password_cooldown'
  | 'rate_limited'
  | 'room_missing'
  | 'session_ended'
  | 'storage_unavailable'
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
export const ROOM_REQUEST_TIMEOUT = 8000
export const INVITE_VALIDITY_MS = 3 * 60 * 1000
export interface RoomSession {
  instanceId: string
  resumeToken: string
}
export type ResumeStatus =
  | { status: 'available'; remainingMs: number | null }
  | { status: 'ended' | 'unavailable' }
export type RoomReply = Reply<
  RoomSession & {
    requestId: string
    roomId: string
    roomName: string
    alias: string
    hostId: string
    history: ChatMessage[]
    users: User[]
    media: RoomMedia
  }
>

// Socket 客户端事件 (Client -> Server)
export interface ClientToServerEvents {
  diagnostic: (data: Diagnostic) => void
  check_room_resume: (
    data: RoomSession & { roomId: string; clientId: string },
    callback: (res: ResumeStatus) => void,
  ) => void
  join_room: (
    data: {
      requestId: string
      roomId: string
      username: string
      clientId: string
      password?: string
      token?: string
      instanceId?: string
      session?: RoomSession
      previousRequestId?: string
    },
    callback: (res: RoomReply) => void,
  ) => void
  generate_invite_token: (
    data: { roomId: string },
    callback: (res: Reply<{ token?: string }>) => void,
  ) => void
  create_room: (
    data: {
      requestId: string
      roomName: string
      username: string
      clientId: string
      password?: string
    },
    callback: (res: RoomReply) => void,
  ) => void
  room_received: (requestId: string, persisted: boolean) => void
  leave_room: (requestId: string, reason?: 'back') => void
  transfer_host: (
    data: {
      instanceId: string
      targetUserId: string
      targetName: string
      targetClientId: string
      revision: number
    },
    callback: (res: Reply) => void,
  ) => void
  update_nickname: (nickname: string, callback: (res: Reply) => void) => void
  send_message: (
    data: {
      id: string
      content: string
      recommendation?: string
      appTitle?: boolean
    },
    reply: (
      result:
        { success: true } | { success: false; retryAfterSeconds?: number },
    ) => void,
  ) => void
  retry_recommendation: (id: string) => void
  publish_file: (
    data: { requestId: string; revision: number; file: FileIdentity },
    reply: (result: Reply<{ revision: number; changed: boolean }>) => void,
  ) => void
  request_media: (
    requestId: string,
    reply: (result: Reply<{ revision: number }>) => void,
  ) => void
  report_file_match: (data: FileMatch) => void
  preview_video: (
    input: string,
    reply: (result: Reply<{ summary: VideoSummary }>) => void,
  ) => void
  identify_video: (
    input: string,
    reply: (result: Reply<{ candidate: VideoCandidate }>) => void,
  ) => void
  select_video: (
    data: {
      candidateId: string
      partId: string
      revision: number
      episodeIndex?: number
      continuous?: boolean
    },
    reply: (result: Reply) => void,
  ) => void
  series_control: (
    data: {
      revision: number
      sequence: number
      action: 'advance' | 'stop' | 'skip'
    },
    reply: (result: Reply & { failedIndex?: number }) => void,
  ) => void
  online_ready: (data: { revision: number; duration: number | null }) => void
  refresh_stream: (
    data: { revision: number; version: number },
    reply: (result: Reply<{ stream: StreamAddress }>) => void,
  ) => void
  update_follow_state: (data: {
    revision: number
    status: FollowState
    sequence?: number
    detail?: FollowDetail
  }) => void
  playback_command: (command: PlaybackCommand) => void
  sync_subtitle: (
    data: { revision: number; subtitle: SubtitleUpload | null },
    callback: (reply: Reply<{ version: string | null }>) => void,
  ) => void
  read_subtitle: (
    data: { revision: number; version: string; offset: number },
    callback: (reply: Reply<{ chunk: Uint8Array | ArrayBuffer }>) => void,
  ) => void
  measure_latency: (callback: (serverTime: number) => void) => void
  kick_user: (
    data: { targetUserId: string },
    callback: (res: Reply) => void,
  ) => void
  clear_chat_history: () => void // 清空聊天记录 (仅房主)

  send_transfer_offer: (
    file: TransferFileInfo,
    revision: number,
    targets: {
      id: string
      receiverId: string
      quick?: Pick<User, 'clientId' | 'username'>
    }[],
    callback: (result: Reply) => void,
  ) => void
  accept_transfer: (id: string) => void
  request_ice_restart: (id: string, round: number) => void
  send_transfer_description: (
    id: string,
    description: TransferDescription & { restartReason?: IceRestartReason },
  ) => void
  send_ice_candidate: (id: string, candidate: TransferIceCandidate) => void
  report_ice_status: (id: string, status: IceStatus) => void
  report_ice_trace: (id: string, trace: IceTrace) => void
  end_transfer: (id: string, result: TransferResult) => void
}

// Keep forwarding the first retry's candidates while both transports race.
export const ICE_OVERLAP_MS = 8_000

// Diagnostic only. The server strips this field before forwarding an offer.
export type IceRestartReason =
  | 'initial'
  | 'gatherLimit'
  | 'recheck'
  | 'failed'
  | 'disconnected'
  | 'peer'
  | 'rejoin'

export interface TransferDescription {
  // Only the final offer may start a separate peer connection.
  overlap?: true
  round: number
  type: 'offer' | 'answer'
  sdp: string
}

export interface TransferIceCandidate {
  round: number
  candidate: string
  sdpMid: string | null
  sdpMLineIndex: number | null
  usernameFragment: string | null
}

// The order is the wire identifier. Only configured endpoints can be named.
export const STUN_SERVERS = [
  'stun:stun.miwifi.com:3478',
  'stun:stun.qq.com:3478',
  'stun:stun1.l.google.com:19302',
  'stun:stun2.l.google.com:19302',
] as const
export const iceStates = [
  'new',
  'checking',
  'connected',
  'completed',
  'disconnected',
  'failed',
  'closed',
] as const
export const ICE_LAN_HINT =
  '已连同一 Wi-Fi 或手机热点时，请检查 VPN 的局域网访问权限、设备隔离和防火墙设置。'

export interface IceStatus {
  sampleAgeMs?: number
  round: number
  ice: (typeof iceStates)[number]
  rejected: number
  errors: { server: number; code: number; text?: string; url?: string }[]
  checks?: {
    tested: number
    responded: number
    succeeded: number
    incoming?: number
  }
}

// Available to the participants and admin diagnostics. Keep out of room broadcasts.
export const iceFamilies = ['IPv4', 'IPv6'] as const
export const iceProtocols = ['UDP', 'TCP'] as const
export const iceKinds = ['host', 'srflx', 'prflx', 'relay'] as const
export interface IceEndpoint {
  family?: (typeof iceFamilies)[number]
  kind?: (typeof iceKinds)[number]
  address?: string
  port?: number
}
export interface IcePath {
  protocol?: (typeof iceProtocols)[number]
  local: IceEndpoint
  remote: IceEndpoint
}
export const MAX_ICE_PROBES = 32
export const iceProbeCounters = [
  'requestsSent',
  'requestsReceived',
  'responsesReceived',
  'responsesSent',
] as const
export type IceProbe = IcePath &
  Partial<Record<(typeof iceProbeCounters)[number], number>>
export interface IceAttempt {
  round: number
  families: (typeof iceFamilies)[number][]
  protocols: (typeof iceProtocols)[number][]
  mappingChanged?: boolean
  peaks?: NonNullable<IceStatus['checks']>
  probes?: IceProbe[]
  moreProbes?: true
}
export interface IceTrace {
  attempts: IceAttempt[]
  rejected?: number
  ready?: IcePath & {
    round: number
    ms: number
  }
  firstChunkMs?: number
}
export interface IceReceipt {
  peer?: IceTrace
  overlap: boolean
  rounds: number[]
  taskId: string
  senderBuild: string
  receiverBuild: string
}

export const TRANSFER_OFFER_TIMEOUT = 120_000
export const TRANSFER_REJOIN_MS = 5_000
export const MAX_ICE_RESTARTS = 2
export const MAX_TRANSFER_BYTES = 8 * 1024 ** 3

export interface TransferFileInfo {
  name: string
  size: number
  type: string
  sha256: string
}

export type TransferResult =
  | { status: 'completed' | 'rejected' | 'cancelled' }
  | {
      status: 'failed'
      reason: string
      details?: string
      step?: TransferStep
      failure?: FailureKind
      checkpoint?: TransferCheckpoint
    }

// Last observation while waiting. It does not identify the cause or the party at fault.
export const transferCheckpoints = [
  'description',
  'local_candidates',
  'remote_candidates',
  'host_only',
  'ice',
  'channel',
  'interrupted',
  'send',
  'ack',
  'first_chunk',
  'next_chunk',
  'write',
  'commit',
  'receipt',
] as const
export type TransferCheckpoint = (typeof transferCheckpoints)[number]

export const formatDuration = (seconds: number) => {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  const pad = (n: number) => n.toString().padStart(2, '0')
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

// Diagnostic messages contain only observations. Room membership supplies identity.
export const playbackIssues = [
  'buffering',
  'blocked',
  'playError',
  'previewError',
  'drift',
] as const
export type PlaybackIssue = (typeof playbackIssues)[number]
export const transferSteps = [
  'invited',
  'preparing',
  'queued',
  'connecting',
  'transferring',
  'confirming',
] as const
export type TransferStep = (typeof transferSteps)[number]
export const failureKinds = [
  'quota',
  'storage',
  'integrity',
  'connection',
  'timeout',
  'read',
  'send',
  'protocol',
  'disconnected',
  'unknown',
] as const
export type FailureKind = (typeof failureKinds)[number]
export interface PlaybackSample {
  position: number
  offset: -2 | -1 | 0 | 1 | 2
  sequence: number
}
export type Diagnostic = {
  sessionId: string
  revision: number
  seq: number
} & (
  | {
      kind: 'stream'
      state: 'refreshing' | 'decoding' | 'retry'
      error?: StreamError
    }
  | {
      kind: 'player'
      playing: boolean
      issue: PlaybackIssue | null
      sample?: PlaybackSample
    }
  | {
      kind: 'send'
      transferId: string
      mark: 'selectedAt' | 'readyAt' | 'submittedAt' | 'acknowledgedAt'
    }
  | {
      kind: 'receive'
      reused?: number
      noWriteMs?: number
      arrived?: boolean
      committed?: boolean
      checkpoint?: TransferCheckpoint
      transferId: string
      step: TransferStep
      bytes: number
      stalled: boolean
    }
)
export type StreamError =
  'network' | 'decode' | 'format' | 'noProgress' | 'frameTimeout'

export type * from './admin'
