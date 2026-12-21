import { screening } from '../sessions/screening'
import {
  ROOM_CAPACITY,
  emptyMedia,
  type ClientToServerEvents,
  type Failure,
  type RoomReply,
  type RoomSession,
  type User,
} from '@local-party/shared'
import { verifyToken } from '../utils/token'
import { generateRecordId, generateRoomId } from '../utils/idGenerator'
import { snapshotForNewPlayer } from './media'
import { publicUser } from './publicUser'
import type { RoomState, RoomMember } from './RoomState'
import { roomStore, hostTransferTimers } from './roomStore'

type Join = Parameters<ClientToServerEvents['join_room']>[0]
type Create = Parameters<ClientToServerEvents['create_room']>[0]
export const BAN_MS = 5 * 60_000

// Reserve a number only while its durable creation is in flight. During
// shutdown, the admission handler must get to close a cancelled creation.
const creating = new Map<string, Promise<void>>()
export function settleCreations() {
  return Promise.allSettled(creating.values())
}

export function prepareRoom(
  input: Create,
  socketId: string,
  writer: RoomState['writer'],
) {
  let id = generateRoomId()
  while (roomStore.getRoom(id) || creating.has(id)) id = generateRoomId()
  const host: RoomMember = {
    awaitingReceipt: true,
    id: socketId,
    roomId: id,
    username: input.username,
    clientId: input.clientId,
  }
  const room: RoomState = {
    writer,
    id,
    instanceId: generateRecordId(),
    name: input.roomName.trim().substring(0, 30) || host.username + '的房间',
    ...(input.password !== undefined && { password: input.password }),
    hostId: host.id,
    hostMemberId: host.clientId,
    users: [host],
    messages: [],
    media: emptyMedia(),
    bannedUsers: [],
    resumeTokens: new Map(),
    bannedClients: new Set(),
  }
  const session = screening(room)
  const pending = session.create()
  if (pending) {
    creating.set(id, pending)
    const release = () => creating.delete(id)
    void pending.then(release, release)
  }
  return { room, host, session, pending }
}

export function canResume(
  room: RoomState,
  clientId: string,
  session: RoomSession,
  previous?: string,
) {
  if (
    session.instanceId !== room.instanceId ||
    room.bannedClients.has(clientId)
  )
    return false
  const issued = room.resumeTokens.get(clientId)
  const confirmed = session.resumeToken === issued?.token
  if (confirmed && (!previous || previous === issued.requestId)) return true
  // A lost receipt can recover an empty seat, never replace a newer connection.
  const lost = room.interruptedReceipts?.get(clientId)
  return (
    !!lost &&
    !room.users.some(user => user.clientId === clientId) &&
    (!previous || previous === lost.requestId) &&
    (session.resumeToken === lost.token || confirmed)
  )
}

export function authorizeJoin(
  room: RoomState,
  input: Join,
  ip: string,
  now: number,
): Failure | undefined {
  const { session, clientId, username, password, token } = input
  if (room.bannedClients.has(clientId))
    return { success: false, code: 'banned', error: '您已被禁止进入此房间' }

  const issued = room.resumeTokens.get(clientId)
  if (session?.instanceId === room.instanceId) {
    if (canResume(room, clientId, session, input.previousRequestId)) return
    if (session.resumeToken === issued?.token)
      return {
        success: false,
        code: 'identity_conflict',
        error: '您已在其他标签页或设备登录',
      }
  }

  room.bannedUsers = room.bannedUsers.filter(ban => now - ban.bannedAt < BAN_MS)
  const ban = room.bannedUsers.find(
    record =>
      (ip && record.ip === ip) ||
      record.username === username ||
      record.clientId === clientId,
  )
  if (ban) {
    const remaining = Math.ceil((BAN_MS - (now - ban.bannedAt)) / 60000)
    return {
      success: false,
      code: 'banned',
      error: `您已被移出房间，请等待 ${remaining} 分钟后重试`,
    }
  }
  if (issued || session)
    return {
      success: false,
      code: 'identity_conflict',
      error: '无法恢复原成员身份，请确认房间后重新加入',
    }
  if (!room.password || password === room.password) return
  if (!token)
    return {
      success: false,
      code: password ? 'wrong_password' : 'password_required',
      error: password ? '密码错误' : '请输入房间密码',
    }
  if (!verifyToken(token, room.instanceId))
    return {
      success: false,
      code: 'invalid_invite',
      error: '免密邀请已失效，请输入房间密码',
    }
  return undefined
}

export function allocateSeat(
  room: RoomState,
  member: Pick<User, 'id' | 'clientId'>,
  resuming = false,
) {
  const protection = hostTransferTimers.get(room.id)
  if (roomStore.isDraining() && !room.users.length && !protection)
    return {
      success: false,
      code: 'maintenance',
      error: '放映室正在维护，请稍后加入',
    } as const
  const restoringHost =
    resuming && !room.hostId && room.hostMemberId === member.clientId
  const duplicate = room.users.find(user => user.clientId === member.clientId)
  const reserved =
    protection &&
    !restoringHost &&
    !room.users.some(user => user.clientId === protection.expectedHostClientId)
  if (!duplicate && room.users.length >= ROOM_CAPACITY - (reserved ? 1 : 0))
    return {
      success: false,
      code: 'room_full',
      error: `房间已满 (上限${ROOM_CAPACITY}人)`,
    } as const
  if (
    room.users.some(
      user => user.id === member.id && user.clientId !== member.clientId,
    )
  )
    return {
      success: false,
      code: 'identity_conflict',
      error: '当前连接身份已变更，请重新连接',
    } as const
  return { success: true, duplicate, restoringHost } as const
}

export function roomSnapshot(
  room: RoomState,
  requestId: string,
  resumeToken: string,
  clientId: string,
  hostId = room.hostId,
): RoomReply {
  return {
    success: true,
    requestId,
    roomId: room.id,
    instanceId: room.instanceId,
    alias: screening(room).alias(clientId),
    roomName: room.name,
    hostId,
    users: room.users.map(user => {
      const peer = publicUser(user)
      // The requester commits this snapshot when sending its own receipt.
      if (user.clientId === clientId) delete peer.awaitingReceipt
      return peer
    }),
    history: room.messages,
    // Hide the previous owner's film while an empty room awaits a receipt.
    // Its revision must still accept the owner's same-version restoration.
    media:
      hostId || hostTransferTimers.has(room.id)
        ? snapshotForNewPlayer(room)
        : emptyMedia(room.media.revision),
    resumeToken,
  }
}
