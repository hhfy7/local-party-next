export interface User {
  id: string
  username: string
  clientId: string // 浏览器唯一ID
  roomId: string
  videoDuration?: number // 视频时长 (秒)
  fileName?: string // 文件名
  fileSize?: number
  fileHash?: string
}

export interface ChatMessage {
  id: string
  type: 'text' | 'system'
  userId: string
  username: string
  content: string
  timestamp: number
}

export interface FileIdentity {
  fileName: string
  fileSize: number
  fileHash: string
}

export interface PlaybackStatus {
  type: 'play' | 'pause'
  timestamp: number
}

export type SyncAction =
  PlaybackStatus | { type: 'seek'; timestamp: number; paused: boolean }

// 房主心跳
export interface HeartbeatPayload {
  timestamp: number
  paused: boolean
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
    currentStatus?: PlaybackStatus
    hostFile?: FileIdentity
  }) => void
  user_joined: (user: User) => void
  user_left: (userId: string) => void
  user_updated: (user: User) => void
  host_updated: (newHostId: string) => void
  host_video_changed: (file: FileIdentity | null) => void
  receive_message: (msg: ChatMessage) => void
  receive_sync: (action: SyncAction) => void
  receive_heartbeat: (payload: HeartbeatPayload) => void
  chat_cleared: () => void // 聊天记录已清空
  subtitle_synced: (data: {
    content: string
    name: string
    type: 'vtt' | 'srt'
  }) => void
  kicked: (reason: string) => void
  error: (msg: string) => void

  // 房主邀请成员接收文件，成员同意后交换 WebRTC 信令
  receive_transfer_offer: (
    id: string,
    file: TransferFileInfo,
    senderName: string,
  ) => void
  transfer_accepted: (id: string) => void
  transfer_description: (id: string, description: TransferDescription) => void
  ice_candidate: (id: string, candidate: TransferIceCandidate) => void
  transfer_ended: (id: string, result: TransferResult) => void
}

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
    callback: (res: {
      success: boolean
      roomId?: string
      error?: string
      code?: 'invalid_invite'
    }) => void,
  ) => void
  generate_invite_token: (
    data: { roomId: string },
    callback: (res: {
      success: boolean
      token?: string
      error?: string
    }) => void,
  ) => void
  create_room: (
    data: {
      roomName: string
      username: string
      clientId: string
      password?: string
    },
    callback?: (res: {
      success: boolean
      roomId?: string
      error?: string
    }) => void,
  ) => void
  leave_room: () => void
  update_nickname: (
    nickname: string,
    callback: (res: { success: boolean; error?: string }) => void,
  ) => void
  send_message: (content: string) => void
  send_sync: (action: SyncAction) => void
  send_heartbeat: (payload: HeartbeatPayload) => void
  sync_subtitle: (data: {
    content: string
    name: string
    type: 'vtt' | 'srt'
  }) => void
  update_status: (data: FileIdentity & { duration: number }) => void
  kick_user: (
    data: { targetUserId: string },
    callback?: (res: { success: boolean; error?: string }) => void,
  ) => void
  clear_chat_history: () => void // 清空聊天记录 (仅房主)

  send_transfer_offer: (id: string, file: TransferFileInfo) => void
  accept_transfer: (id: string) => void
  send_transfer_description: (
    id: string,
    description: TransferDescription,
  ) => void
  send_ice_candidate: (id: string, candidate: TransferIceCandidate) => void
  end_transfer: (id: string, result: TransferResult) => void
}

export interface RoomState {
  id: string
  name: string
  password?: string
  hostId: string
  users: User[]
  messages: ChatMessage[]
  hostFile?: FileIdentity
  playback?: PlaybackStatus & { recordedAt: number }
  subtitle?: {
    content: string
    name: string
    type: 'vtt' | 'srt'
  }
  bannedUsers: {
    ip: string
    username: string
    clientId?: string
    bannedAt: number
  }[]
  resumeTokens: Map<string, string>
  bannedClients: Set<string> // 黑名单 (Client IDs)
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

export interface TransferFileInfo {
  name: string
  size: number
  type: string
}

export type TransferResult =
  | { status: 'completed' | 'rejected' | 'cancelled' }
  | { status: 'failed'; reason: string }
