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
  ClientToServerEvents,
  ServerToClientEvents,
  RoomMedia,
  User,
} from '@local-party/shared'
import { saveNickname, saveRoomSession, saveLastRoom } from '@/utils/storage'

interface AppState {
  socket: Socket<ServerToClientEvents, ClientToServerEvents> | null
  connected: boolean
  connectionError: boolean
  currentUser: User | null
  roomId: string | null
  roomName: string
  hostId: string | null
  users: User[]
  messages: ChatMessage[]
  media: RoomMedia
  playbackReceivedAt: number
  connect: () => void
  leaveRoom: () => void
}

// Refreshes are private to a failed player. A subtitle update or reconnect
// must not switch a healthy player to a different signed URL.
function preserveStream(media: RoomMedia, previous: AppState) {
  if (
    media.source?.kind === 'online' &&
    media.source.player === 'native' &&
    previous.media.source?.kind === 'online' &&
    previous.media.source.player === 'native' &&
    onlineSessionKey(media) === onlineSessionKey(previous.media)
  )
    return {
      ...media,
      source: { ...media.source, stream: previous.media.source.stream },
    }
  return media
}

const emptyRoom = {
  currentUser: null,
  roomId: null,
  roomName: '',
  hostId: null,
  users: [],
  messages: [],
  media: emptyMedia(),
  playbackReceivedAt: 0,
}

export const useAppStore = create<AppState>((set, get) => ({
  ...emptyRoom,
  socket: null,
  connected: false,
  connectionError: false,

  connect: () => {
    const existing = get().socket
    if (existing) {
      if (!existing.active) existing.connect()
      return
    }
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
      auth: { build: window.getAppVersion?.().commitHash },
    })
    socket.on('connect', () => set({ connected: true, connectionError: false }))
    socket.on('connect_error', () =>
      set({ connected: false, connectionError: true }),
    )
    socket.on('disconnect', () =>
      set({ connected: false, connectionError: true }),
    )
    socket.on('kicked', () => set(emptyRoom))

    socket.on('room_joined', data => {
      const currentUser = data.users.find(u => u.id === socket.id) ?? null
      try {
        saveRoomSession(data.roomId, data.resumeToken)
        saveLastRoom(data.roomId)
        if (currentUser) saveNickname(currentUser.username)
      } catch (error) {
        console.warn('无法保存房间恢复信息', error)
      }
      set({
        roomId: data.roomId,
        roomName: data.roomName,
        hostId: data.hostId,
        users: data.users,
        messages: data.history,
        currentUser,
        media:
          get().roomId === data.roomId
            ? preserveStream(data.media, get())
            : data.media,
        playbackReceivedAt: performance.now(),
      })
    })
    socket.on('host_updated', hostId => set({ hostId }))
    socket.on('user_joined', user => set(s => ({ users: [...s.users, user] })))
    socket.on('user_updated', user => {
      const currentUser = get().currentUser
      const isSelf = currentUser?.id === user.id
      if (isSelf && currentUser.username !== user.username) {
        try {
          saveNickname(user.username)
        } catch (error) {
          console.warn('无法保存昵称', error)
        }
      }
      set(s => ({
        users: s.users.map(member => (member.id === user.id ? user : member)),
        currentUser: isSelf ? user : s.currentUser,
      }))
    })
    socket.on('media_updated', media => {
      const previous = get().media
      if (
        media.revision < previous.revision ||
        (media.revision === previous.revision &&
          (media.playback?.sequence ?? -1) <
            (previous.playback?.sequence ?? -1))
      )
        return
      set({
        media: preserveStream(media, get()),
        playbackReceivedAt: performance.now(),
      })
    })
    socket.on('user_left', id =>
      set(s => ({ users: s.users.filter(u => u.id !== id) })),
    )
    socket.on('receive_message', message =>
      set(s => ({ messages: mergeChatMessage(s.messages, message) })),
    )
    socket.on('chat_cleared', () =>
      set(s => ({ messages: s.messages.filter(isActiveShare) })),
    )
    socket.on('playback_updated', playback => {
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

  leaveRoom: () => {
    const { socket, roomId } = get()
    if (roomId && socket?.connected) socket.emit('leave_room')
    set(emptyRoom)
  },
}))
