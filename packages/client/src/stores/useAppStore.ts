import { create } from 'zustand'
import {
  mergeChatMessage,
  isActiveShare,
  emptyMedia,
  onlineSessionKey,
} from '@local-party/shared'
import { io, type Socket } from 'socket.io-client'
import type {
  ChatMessage,
  Failure,
  ClientToServerEvents,
  ServerToClientEvents,
  RoomMedia,
  User,
} from '@local-party/shared'
import {
  clearTabPlayback,
  reconcileTabPlayback,
} from '@/features/player/playback/tabPlayback'
import { saveNickname } from '@/utils/storage'
import {
  bindTransferInbox,
  type TransferOffer,
} from '@/features/transfer/transferInbox'
import { createRoomRequests } from '@/features/room/roomRequests'

import type { QuickStart } from '@/features/room/useQuickStart'

export interface AppState {
  quickStart: {
    candidate: QuickStart
    requestId: string
    revision: number
  } | null
  transferOffer: TransferOffer | null
  requestId: string | null
  alias: string | null
  instanceId: string | null
  resumeToken: string | null
  autoJoining: boolean
  autoError: Failure | null
  kicked: string | null
  requestRoom: ReturnType<typeof createRoomRequests>['requestRoom']
  cancelRoomRequest: () => void
  visitRoom: ReturnType<typeof createRoomRequests>['visitRoom']
  socket: Socket<ServerToClientEvents, ClientToServerEvents> | null
  connected: boolean
  connectionError: boolean
  clientUpdate: 'available' | 'deferred' | null
  deferUpdate: () => void
  currentUser: User | null
  roomId: string | null
  roomName: string
  hostId: string | null
  users: User[]
  messages: ChatMessage[]
  media: RoomMedia
  playbackReceivedAt: number
  connect: () => void
  leaveRoom: ReturnType<typeof createRoomRequests>['leaveRoom']
}

// Refreshes are private to a failed player. A subtitle update or reconnect
// must not switch a healthy player to a different signed URL.
function preserveStream(media: RoomMedia, previous: AppState) {
  if (
    media.source?.kind === 'online' &&
    media.source.player === 'native' &&
    previous.media.source?.kind === 'online' &&
    previous.media.source.player === 'native' &&
    // A host transfer keeps this ID. Republishing the same URL never does.
    media.source.stream.publicationId ===
      previous.media.source.stream.publicationId &&
    media.source.stream.contentId === previous.media.source.stream.contentId &&
    (onlineSessionKey(media) === onlineSessionKey(previous.media) ||
      // A same-film handover retains the decoded video element. Keep its
      // address only for a ready member; others must validate before loading.
      (!!media.source.stream.publicationId &&
        previous.currentUser?.playbackStatus === 'ready' &&
        media.revision === previous.media.revision + 1 &&
        onlineSessionKey({ ...media, revision: previous.media.revision }) ===
          onlineSessionKey(previous.media)))
  )
    return {
      ...media,
      source: { ...media.source, stream: previous.media.source.stream },
    }
  return media
}

const emptyRoom = {
  quickStart: null,
  transferOffer: null,
  requestId: null,
  alias: null,
  instanceId: null,
  resumeToken: null,
  autoJoining: false,
  autoError: null,
  kicked: null,
  currentUser: null,
  roomId: null,
  roomName: '',
  hostId: null,
  users: [],
  messages: [],
  media: emptyMedia(),
  playbackReceivedAt: 0,
}

export const useAppStore = create<AppState>((set, get) => {
  const { bind, ...requests } = createRoomRequests(
    get,
    set,
    preservePlayback => {
      if (!preservePlayback) clearTabPlayback()
      set(emptyRoom)
    },
    (data, currentUser) => {
      set({
        quickStart:
          data.instanceId === get().instanceId &&
          data.hostId === currentUser.id &&
          currentUser.clientId === get().currentUser?.clientId &&
          data.media.revision === get().media.revision
            ? get().quickStart
            : null,
        requestId: data.requestId,
        alias: data.alias,
        instanceId: data.instanceId,
        resumeToken: data.resumeToken,
        roomId: data.roomId,
        roomName: data.roomName,
        hostId: data.hostId,
        users: data.users,
        messages: data.history,
        currentUser,
        media:
          get().instanceId === data.instanceId
            ? preserveStream(data.media, get())
            : data.media,
        playbackReceivedAt: performance.now(),
        transferOffer: null,
        autoJoining: false,
        autoError: null,
        kicked: null,
      })
      // Discard another seat's record even if no player is mounted yet.
      reconcileTabPlayback(get())
    },
  )
  return {
    ...emptyRoom,
    ...requests,
    socket: null,
    connected: false,
    connectionError: false,
    clientUpdate: null,
    deferUpdate: () => set({ clientUpdate: 'deferred' }),

    connect: () => {
      const existing = get().socket
      if (existing) {
        if (!existing.active) existing.connect()
        return
      }
      const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
        auth: { build: window.getAppVersion?.().commitHash },
      })
      bind(socket)
      bindTransferInbox(socket, get, set)
      socket.on('client_build', buildTime => {
        if (get().socket !== socket) return
        set({
          clientUpdate:
            buildTime === window.getAppVersion().buildTime ? null : 'available',
        })
      })
      const joined = () =>
        get().socket === socket &&
        socket.connected &&
        get().currentUser?.id === socket.id
      socket.on('connect_error', () => {
        if (get().socket === socket)
          set({ connected: false, connectionError: true })
      })
      socket.on('host_updated', hostId => {
        if (!joined()) return
        set({
          hostId,
          ...(hostId !== get().currentUser?.id && { quickStart: null }),
        })
        reconcileTabPlayback(get())
      })
      socket.on('user_joined', user => {
        if (joined()) set(s => ({ users: [...s.users, user] }))
      })
      socket.on('user_updated', user => {
        if (!joined()) return
        const currentUser = get().currentUser
        const isSelf = currentUser?.id === user.id
        if (isSelf && currentUser.username !== user.username) {
          saveNickname(user.username)
        }
        set(s => ({
          users: s.users.map(member => (member.id === user.id ? user : member)),
          currentUser: isSelf ? user : s.currentUser,
        }))
      })
      socket.on('media_updated', media => {
        if (!joined()) return
        const previous = get().media
        if (
          media.revision < previous.revision ||
          (media.revision === previous.revision &&
            (media.playback?.sequence ?? -1) <
              (previous.playback?.sequence ?? -1))
        )
          return
        if (media.revision !== previous.revision) clearTabPlayback()
        set({
          media: preserveStream(media, get()),
          ...(media.revision !== previous.revision && { quickStart: null }),
          playbackReceivedAt: performance.now(),
        })
      })
      socket.on(
        'user_left',
        id =>
          joined() && set(s => ({ users: s.users.filter(u => u.id !== id) })),
      )
      socket.on(
        'receive_message',
        message =>
          joined() &&
          set(s => ({ messages: mergeChatMessage(s.messages, message) })),
      )
      socket.on(
        'chat_cleared',
        () =>
          joined() &&
          set(s => ({ messages: s.messages.filter(isActiveShare) })),
      )
      socket.on('playback_updated', playback => {
        if (!joined()) return
        const media = get().media
        if (
          playback.revision !== media.revision ||
          playback.sequence <= (media.playback?.sequence ?? -1)
        )
          return
        set({
          media: { ...media, playback },
          playbackReceivedAt: performance.now(),
        })
      })
      set({ socket })
    },
  }
})
