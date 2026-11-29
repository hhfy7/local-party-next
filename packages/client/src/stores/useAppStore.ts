import { create } from 'zustand'
import { io, type Socket } from 'socket.io-client'
import type {
  ChatMessage,
  FileIdentity,
  ClientToServerEvents,
  ServerToClientEvents,
  PlaybackStatus,
  User,
} from '@local-party/shared/src/types'
import { saveNickname, saveRoomSession } from '@/utils/storage'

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
  hostFile: FileIdentity | null
  lastAction: PlaybackStatus | null
  lastActionAt: number
  connect: () => void
  leaveRoom: () => void
}

const emptyRoom = {
  currentUser: null,
  roomId: null,
  roomName: '',
  hostId: null,
  users: [],
  messages: [],
  hostFile: null,
  lastAction: null,
  lastActionAt: 0,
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
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io()
    socket.on('connect', () => set({ connected: true, connectionError: false }))
    socket.on('connect_error', () =>
      set({ connected: false, connectionError: true }),
    )
    socket.on('disconnect', () =>
      set({ connected: false, connectionError: true }),
    )
    socket.on('kicked', () => set(emptyRoom))

    socket.on('room_joined', data => {
      saveRoomSession(data.roomId, data.resumeToken)
      set({
        roomId: data.roomId,
        roomName: data.roomName,
        hostId: data.hostId,
        users: data.users,
        messages: data.history,
        currentUser: data.users.find(u => u.id === socket.id) ?? null,
        hostFile: data.hostFile ?? null,
        lastAction: data.currentStatus ?? null,
        lastActionAt: Date.now(),
      })
    })
    socket.on('host_updated', hostId => set({ hostId }))
    socket.on('user_joined', user => set(s => ({ users: [...s.users, user] })))
    socket.on('user_updated', user => {
      const currentUser = get().currentUser
      const isSelf = currentUser?.id === user.id
      if (isSelf && currentUser.username !== user.username)
        saveNickname(user.username)
      set(s => ({
        users: s.users.map(member => (member.id === user.id ? user : member)),
        currentUser: isSelf ? user : s.currentUser,
      }))
    })
    socket.on('host_video_changed', hostFile =>
      set({
        hostFile,
        lastAction: hostFile ? { type: 'pause', timestamp: 0 } : null,
        lastActionAt: Date.now(),
      }),
    )
    socket.on('user_left', id =>
      set(s => ({ users: s.users.filter(u => u.id !== id) })),
    )
    socket.on('receive_message', message =>
      set(s => ({ messages: [...s.messages, message] })),
    )
    socket.on('chat_cleared', () => set({ messages: [] }))
    socket.on('receive_sync', action =>
      set({
        lastAction:
          action.type === 'seek'
            ? {
                type: action.paused ? 'pause' : 'play',
                timestamp: action.timestamp,
              }
            : action,
        lastActionAt: Date.now(),
      }),
    )
    socket.on('receive_heartbeat', ({ timestamp, paused }) =>
      set({
        lastAction: { type: paused ? 'pause' : 'play', timestamp },
        lastActionAt: Date.now(),
      }),
    )
    set({ socket })
  },

  leaveRoom: () => {
    const { socket, roomId } = get()
    if (roomId && socket?.connected) socket.emit('leave_room')
    set(emptyRoom)
  },
}))
