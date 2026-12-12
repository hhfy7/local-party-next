import type {
  ChatMessage,
  RoomMedia,
  StreamAddress,
  User,
} from '@local-party/shared'

export interface RoomState {
  id: string
  name: string
  password?: string
  hostId: string
  hostMemberId: string
  users: User[]
  messages: ChatMessage[]
  chatReceipts?: Map<string, number>
  memberOrder?: Map<string, number>
  media: RoomMedia
  stream?: {
    resolve: () => Promise<string>
    pending?: Promise<StreamAddress>
    attempts: number[]
  }
  playbackAt?: number
  bannedUsers: {
    ip: string
    username: string
    clientId?: string
    bannedAt: number
  }[]
  resumeTokens: Map<string, string>
  bannedClients: Set<string> // 黑名单 (Client IDs)
}
