import type { SessionWriter } from '../sessions/records'
import type { IdentifiedVideo } from '../sources/types'
import type {
  ChatMessage,
  CollectionEpisode,
  SubtitleInfo,
  RoomMedia,
  StreamAddress,
  Reply,
  User,
} from '@local-party/shared'

export interface RoomMember extends User {
  awaitingReceipt?: true
  subtitleUpload?: { info: SubtitleInfo; bytes: Buffer; offset: number }
  videoDuration?: number
  candidate?: {
    id: string
    revision: number
    identifyMs: number
    expires: number
    video: IdentifiedVideo
    timer: NodeJS.Timeout
  }
}

export interface RoomCredential {
  token: string
  requestId: string
}

export interface RoomState {
  readonly writer: SessionWriter
  id: string
  instanceId: string
  name: string
  password?: string
  hostId: string
  hostMemberId: string
  users: RoomMember[]
  messages: ChatMessage[]
  chatReceipts?: Map<string, number>
  memberOrder?: Map<string, number>
  media: RoomMedia
  subtitleBytes?: Buffer
  stream?: {
    failedIndex?: number
    playlist?: CollectionEpisode[]
    previous?: {
      socketId: string
      timestamp: number
      expires: number
      timer: NodeJS.Timeout
    }
    resolve: () => Promise<string>
    pending?: Promise<Reply<{ stream: StreamAddress }>>
    attempts: number[]
  }
  playbackAt?: number
  bannedUsers: {
    ip: string
    username: string
    clientId?: string
    bannedAt: number
  }[]
  resumeTokens: Map<string, RoomCredential>
  interruptedReceipts?: Map<string, RoomCredential>
  bannedClients: Set<string> // 黑名单 (Client IDs)
}

export function discardCandidate(user: RoomMember) {
  if (!user.candidate) return
  clearTimeout(user.candidate.timer)
  delete user.candidate
}

export function discardReturn(room: RoomState) {
  const { stream, media } = room
  if (!stream?.previous) return
  clearTimeout(stream.previous.timer)
  delete stream.previous
  if (media.source?.kind === 'online' && media.source.series) {
    delete media.source.series.canReturn
    if (!media.source.series.nextTitle) delete stream.playlist
  }
}
