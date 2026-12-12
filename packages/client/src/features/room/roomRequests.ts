import type { ClientToServerEvents, RoomReply } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { getClientId, getRoomSession, clearRoomSession } from '@/utils/storage'

type CreateInput = Omit<
  Parameters<ClientToServerEvents['create_room']>[0],
  'clientId'
>
type JoinInput = Omit<
  Parameters<ClientToServerEvents['join_room']>[0],
  'clientId' | 'resumeToken'
>
const TIMEOUT_MS = 8000
let pending: { cancelled: boolean } | undefined

// A route may disappear while the server is processing its request. Do not leave
// a successful but abandoned membership in the background.
export function cancelRoomRequest() {
  if (pending) pending.cancelled = true
}

export async function requestRoom(
  request:
    { kind: 'create'; input: CreateInput } | { kind: 'join'; input: JoinInput },
): Promise<RoomReply> {
  if (pending)
    return {
      success: false,
      code: 'busy',
      error: '上一项请求尚未结束，请稍后重试',
    }
  const socket = useAppStore.getState().socket
  if (!socket?.connected)
    return {
      success: false,
      code: 'not_connected',
      error: '正在连接服务器，请稍后再试',
    }
  const ticket = { cancelled: false }
  pending = ticket
  try {
    const clientId = getClientId()
    let reply: RoomReply
    if (request.kind === 'create') {
      reply = await socket
        .timeout(TIMEOUT_MS)
        .emitWithAck('create_room', { ...request.input, clientId })
    } else {
      const roomId = request.input.roomId.trim().toUpperCase()
      const { sessionId } = request.input
      reply = await socket.timeout(TIMEOUT_MS).emitWithAck('join_room', {
        ...request.input,
        roomId,
        clientId,
        resumeToken: getRoomSession(roomId, sessionId),
      })
      if (
        !reply.success &&
        sessionId &&
        (reply.code === 'session_ended' || reply.code === 'room_missing')
      )
        clearRoomSession(roomId, sessionId)
    }
    if (!ticket.cancelled) return reply
    const state = useAppStore.getState()
    if (
      reply.success &&
      state.roomId === reply.roomId &&
      state.sessionId === reply.sessionId &&
      state.socket === socket
    )
      state.leaveRoom()
    return { success: false, code: 'cancelled', error: '已取消进入房间' }
  } catch {
    return { success: false, code: 'timeout', error: '连接超时，请重新尝试' }
  } finally {
    pending = undefined
  }
}
