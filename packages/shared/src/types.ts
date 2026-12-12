export type FollowState =
  | 'following'
  | 'paused'
  | 'blocked'
  | 'waiting'
  | 'offline'
  | 'unmatched'
  | 'unsupportedRate'

export interface User {
  id: string
  username: string
  clientId: string // 浏览器唯一ID
  roomId: string
  followState?: FollowState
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

export function isMatched(user: User, media: RoomMedia) {
  return !!media.source && user.matchedRevision === media.revision
}

export function canPlay(user: User, media: RoomMedia) {
  return isMatched(user, media) && user.playbackStatus === 'ready'
}

export type FileMatch = { revision: number } & (
  | { matched: false }
  | { matched: true; status: 'loading' | 'failed' }
  | { matched: true; status: 'ready'; duration: number }
)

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
  room_closed: (instanceId: string, stopped: boolean) => void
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
export interface RoomSession {
  instanceId: string
  resumeToken: string
}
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
  leave_room: (requestId: string) => void
  update_nickname: (nickname: string, callback: (res: Reply) => void) => void
  send_message: (
    data: { id: string; content: string },
    reply: (result: { success: boolean }) => void,
  ) => void
  publish_file: (data: {
    requestId: string
    revision: number
    file: FileIdentity | null
  }) => void
  report_file_match: (data: FileMatch) => void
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
  update_follow_state: (data: { revision: number; status: FollowState }) => void
  playback_command: (command: PlaybackCommand) => void
  sync_subtitle: (
    data: { revision: number; subtitle: Subtitle | null },
    callback: (reply: Reply) => void,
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

export const TRANSFER_OFFER_TIMEOUT = 120_000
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
    }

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
export const problems = [
  ...playbackIssues,
  'stalled',
  'failed',
  'missing',
  'sourceFailed',
] as const
export type Problem = (typeof problems)[number]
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
  | { kind: 'player'; playing: boolean; issue: PlaybackIssue | null }
  | {
      kind: 'receive'
      transferId: string
      step: TransferStep
      bytes: number
      stalled: boolean
    }
)
export const closeReasons = ['abuse', 'support', 'maintenance'] as const
export type CloseReason = (typeof closeReasons)[number]
export interface CloseRequest {
  sessionId: string
  operation: string
  impact: string
  reason: CloseReason
}
export interface CloseRecord {
  operation: string
  sessionId: string
  at: number
  reason: CloseReason
  people: number
  tasks: number
  result: 'pending' | 'closed' | 'changed' | 'unknown'
}
export type Ending = 'empty' | 'admin' | 'interrupted'
export interface SessionSummary {
  sessionId: string
  started: number
  lastActive: number
  ended: number | null
  reason: Ending | null
  peak: number
  together: number | null
  gap: number
}
export type TaskStatus = TransferStep | TransferResult['status'] | 'interrupted'
export interface TaskRecord {
  taskId: string
  sender: string
  receiver: string
  started: number
  updated: number
  status: TaskStatus
  step: TransferStep
  side: 'sender' | 'receiver' | null
  failure: FailureKind | null
}
// Only coarse classifications cross the admin boundary. No media identities.
export type SourceKind = 'file' | 'bilibili' | 'youtube'
export const sourcePhases = ['identify', 'resolve', 'refresh'] as const
export type SourcePhase = (typeof sourcePhases)[number]
export type SourceResult =
  'ok' | 'timeout' | 'unsupported' | 'part' | 'unavailable'
export type StreamError = 'network' | 'decode' | 'format'
export interface SourceAttempt {
  phase: 'identify' | 'resolve'
  at: number
  result?: SourceResult
  elapsed?: number
}
export interface LivePlayback {
  source: SourceKind
  part?: number
  duration?: number
  estimated: boolean
  position?: number
  rate?: number
  identifyMs?: number
  resolveMs?: number
}
export interface PlatformHealth {
  since: number
  requests: {
    phase: SourcePhase
    total: number
    failed: number
    affected: number
    lastSuccess?: number
  }[]
  affectedMembers: number
  recoveries: number
  meanRecoveryMs?: number
}
export type Activity =
  | 'created'
  | 'joined'
  | 'returned'
  | 'left'
  | 'disconnected'
  | 'host'
  | 'media'
  | 'sourceOk'
  | 'address'
  | 'retry'
  | 'resumed'
  | 'frame'
  | 'matched'
  | 'together'
  | 'empty'
  | 'admin'
  | 'interrupted'
  | 'task'
  | Problem
export interface RoomEvent {
  at: number
  member: string | null
  kind: Activity
  outcome: 'started' | 'recovered' | 'unknown' | null
  taskId?: string
  step?: TaskStatus
  source?: SourceKind
  phase?: SourcePhase
  result?: SourceResult
  elapsed?: number
  error?: StreamError
}
export interface LiveTask extends TaskRecord {
  percent?: number
  speed?: number
  feedback?: number
  stalled?: boolean
  stale?: boolean
}
export interface LiveMember {
  alias: string
  name: string
  host: boolean
  ready: boolean
  issueSince?: number
  recovery?: 'refreshing' | 'decoding' | 'retry'
  error?: StreamError
  mode: FollowState | 'host'
  playing: boolean
  feedback?: number
  issue?: PlaybackIssue
  stale: boolean
}
export interface LiveRoom extends SessionSummary {
  playback?: LivePlayback
  attempt?: SourceAttempt
  code: string
  name: string
  stage: PlaybackCommand['state'] | 'lobby' | 'reconnecting' | 'empty'
  members: LiveMember[]
  tasks: LiveTask[]
  attention: boolean
  missing: boolean
  impact: string
  events: RoomEvent[]
}
export interface Dashboard {
  platform: PlatformHealth
  rooms: LiveRoom[]
  writable: boolean
  at: number
}
export interface HistoryRow extends SessionSummary {
  sources: SourceKind[]
  selections: number
  loadFailures: number
  loadRecovered: number
  sourceFailures: number
  problems: Problem[]
  total: number
  completed: number
}
export interface HistoryPage {
  rows: HistoryRow[]
  more: boolean
  selected: SessionSummary | null
  events: RoomEvent[]
  tasks: TaskRecord[]
  operations: CloseRecord[]
}
