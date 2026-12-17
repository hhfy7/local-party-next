import {
  ROOM_REQUEST_TIMEOUT,
  type ClientToServerEvents,
  type Failure,
  type RoomReply,
} from '@local-party/shared'
import type { AppState } from '@/stores/useAppStore'
import { createRandomId } from '@/utils/randomId'
import {
  getNickname,
  getClientId,
  getRoomSession,
  clearRoomSession,
  saveLastRoom,
  saveNickname,
  saveRoomSession,
} from '@/utils/storage'

type CreateInput = Omit<
  Parameters<ClientToServerEvents['create_room']>[0],
  'clientId' | 'requestId'
>
type JoinInput = Omit<
  Parameters<ClientToServerEvents['join_room']>[0],
  'clientId' | 'requestId' | 'session' | 'previousRequestId'
>
type Request =
  { kind: 'join'; input: JoinInput } | { kind: 'create'; input: CreateInput }

type Socket = NonNullable<AppState['socket']>
const cancelled: Failure = {
  success: false,
  code: 'cancelled',
  error: '已取消进入房间',
}

export function createRoomRequests(
  get: () => AppState,
  set: (changes: Partial<AppState>) => void,
  reset: () => void,
  commit: (
    data: Extract<RoomReply, { success: true }>,
    user: NonNullable<AppState['currentUser']>,
  ) => void,
) {
  let visit:
    | {
        roomId: string
        instanceId: string | undefined
        token: string | undefined
        attempted?: string
      }
    | undefined
  let pending:
    | {
        id: string
        current: () => boolean
        resolve: (value: RoomReply) => void
      }
    | undefined

  function cancelRoomRequest() {
    const request = pending
    pending = undefined
    if (!request) return
    if (request.current()) get().socket?.emit('leave_room', request.id)
    request.resolve(cancelled)
  }

  function leaveRoom() {
    visit = undefined
    cancelRoomRequest()
    const { currentUser, requestId, socket } = get()
    if (requestId && socket?.connected && currentUser?.id === socket.id)
      socket.emit('leave_room', requestId)
    reset()
  }

  async function requestRoom(request: Request): Promise<RoomReply> {
    if (pending)
      return {
        success: false,
        code: 'busy',
        error: '上一项请求尚未结束，请稍后重试',
      }
    const { socket, currentUser, instanceId, resumeToken } = get()
    if (!socket?.connected || !socket.id)
      return {
        success: false,
        code: 'not_connected',
        error: '正在连接服务器，请稍后再试',
      }
    const connection = socket.id
    const requestId = createRandomId()
    const roomId =
      request.kind === 'join' ? request.input.roomId.trim().toUpperCase() : null
    // A disconnected tab must not read another tab's replacement credentials.
    const restoring = currentUser && currentUser.roomId === roomId
    const previousRequestId = restoring
      ? (get().requestId ?? undefined)
      : undefined
    const clientId = restoring ? currentUser.clientId : getClientId()
    const expected =
      request.kind === 'join' ? request.input.instanceId : undefined
    const stored =
      restoring && instanceId && resumeToken
        ? { instanceId, resumeToken }
        : roomId
          ? getRoomSession(roomId)
          : undefined
    const session =
      expected === undefined || expected === stored?.instanceId
        ? stored
        : undefined
    const current = () =>
      get().socket === socket && socket.connected && socket.id === connection

    return new Promise(resolve => {
      const ticket = { id: requestId, current, resolve }
      pending = ticket
      // Commit synchronously in the Socket.IO ACK callback. Later events in
      // the same transport batch (notably offers) already need the snapshot.
      function receive(error: Error | null, data: RoomReply) {
        if (pending !== ticket) return
        pending = undefined
        if (!current()) return resolve(cancelled)
        if (error) {
          socket?.emit('leave_room', requestId)
          return resolve({
            success: false,
            code: 'timeout',
            error: '连接超时，请重新尝试',
          })
        }
        if (!data.success) {
          if (
            session &&
            roomId &&
            (data.code === 'room_missing' ||
              data.code === 'session_ended' ||
              (!restoring && data.code === 'identity_conflict'))
          )
            clearRoomSession(roomId, session)
          return resolve(data)
        }
        const user = data.users.find(member => member.id === connection)
        if (
          !user ||
          data.requestId !== requestId ||
          (roomId && roomId !== data.roomId) ||
          (expected !== undefined && expected !== data.instanceId) ||
          (session && session.instanceId !== data.instanceId)
        ) {
          socket?.emit('leave_room', requestId)
          return resolve(cancelled)
        }
        const persisted = saveRoomSession(data.roomId, {
          instanceId: data.instanceId,
          resumeToken: data.resumeToken,
        })
        if (!persisted && session) {
          saveRoomSession(data.roomId, session)
          data = { ...data, resumeToken: session.resumeToken }
        }
        socket?.emit('room_received', requestId, persisted)
        saveLastRoom(data.roomId)
        saveNickname(user.username)
        commit(data, user)
        resolve(data)
      }
      if (request.kind === 'create')
        socket
          .timeout(ROOM_REQUEST_TIMEOUT)
          .emit(
            'create_room',
            { ...request.input, requestId, clientId },
            receive,
          )
      else
        socket.timeout(ROOM_REQUEST_TIMEOUT).emit(
          'join_room',
          {
            ...request.input,
            roomId: request.input.roomId.trim().toUpperCase(),
            requestId,
            clientId,
            ...(session && { session }),
            ...(previousRequestId && { previousRequestId }),
          },
          receive,
        )
    })
  }

  async function recover() {
    const target = visit
    const { socket, currentUser, autoError, kicked } = get()
    // A rejected recovery ends automatic entry for this visit. Reading the
    // shared token on another reconnect could evict the tab that replaced us.
    if (
      !target ||
      autoError ||
      kicked ||
      !socket?.connected ||
      !socket.id ||
      target.attempted === socket.id
    )
      return
    target.attempted = socket.id
    if (currentUser?.id === socket.id && currentUser.roomId === target.roomId)
      return
    const username = currentUser?.username ?? getNickname()
    if (!username) return
    set({ autoJoining: true, autoError: null })
    const connection = socket.id
    const reply = await requestRoom({
      kind: 'join',
      input: {
        roomId: target.roomId,
        username,
        ...(target.token && { token: target.token }),
        ...(target.instanceId !== undefined && {
          instanceId: target.instanceId,
        }),
      },
    })
    if (
      visit !== target ||
      connection !== socket.id ||
      reply.success ||
      reply.code === 'cancelled'
    )
      return
    if (reply.code === 'timeout' && currentUser) {
      set({ autoJoining: false, recoveryTimeout: true })
      return
    }
    reset()
    set({ autoError: reply })
  }

  function retryRecovery() {
    const { socket, recoveryTimeout, currentUser } = get()
    if (!visit || !socket || !currentUser || pending || !recoveryTimeout) return
    set({ recoveryTimeout: false })
    if (!socket.connected) {
      socket.connect()
      return
    }
    // A transport reconnect completed, but join_room timed out. Retry just
    // that admission. Never replace a newer confirmed seat.
    if (socket.id === currentUser.id) return
    delete visit.attempted
    void recover()
  }

  function visitRoom(roomId: string, token?: string, instanceId?: string) {
    if (
      get().roomId &&
      (get().roomId !== roomId ||
        (instanceId !== undefined && instanceId !== get().instanceId))
    )
      leaveRoom()
    const target = { roomId, token, instanceId }
    visit = target
    set({ autoJoining: !get().currentUser && !!getNickname(), autoError: null })
    queueMicrotask(() => {
      if (visit === target) void recover()
    })
    return () => {
      if (visit !== target) return
      visit = undefined
      cancelRoomRequest()
    }
  }

  function bind(socket: Socket) {
    socket.on('confirm_room', (id, reply) =>
      reply(pending?.id === id && pending.current()),
    )
    socket.on('connect', () => {
      if (get().socket !== socket) return
      set({ connected: true, connectionError: false, recoveryTimeout: false })
      void recover()
    })
    socket.on('disconnect', () => {
      if (get().socket !== socket) return
      cancelRoomRequest()
      set({
        connected: false,
        connectionError: true,
        recoveryTimeout: false,
        transferOffer: null,
      })
    })
    socket.on('room_closed', (id, stopped) => {
      const { roomId, instanceId, resumeToken } = get()
      if (
        get().socket !== socket ||
        id !== instanceId ||
        !roomId ||
        !resumeToken
      )
        return
      clearRoomSession(roomId, { instanceId, resumeToken })
      visit = undefined
      cancelRoomRequest()
      reset()
      set({
        kicked:
          '本场放映已由管理员结束。' +
          (stopped ? '正在进行的文件分享已停止。' : ''),
      })
    })
    socket.on('kicked', (reason, cause) => {
      const { roomId, instanceId, resumeToken } = get()
      if (
        cause === 'removed' &&
        get().socket === socket &&
        roomId &&
        instanceId &&
        resumeToken
      )
        clearRoomSession(roomId, { instanceId, resumeToken })
      if (get().socket !== socket) return
      visit = undefined
      cancelRoomRequest()
      reset()
      set({ kicked: reason })
    })
  }
  return {
    requestRoom,
    cancelRoomRequest,
    visitRoom,
    leaveRoom,
    retryRecovery,
    bind,
  }
}
