import type { RoomSession } from '@local-party/shared'
import { del, get, set } from 'idb-keyval'
import toast from 'react-hot-toast'
import { createRandomId } from './randomId'

const NICKNAME_KEY = 'lp_username'
const LAST_ROOM_KEY = 'last_visited_room'
const CLIENT_ID_KEY = 'lp_client_id'
const sessionKey = (roomId: string) => 'lp_room_session_' + roomId
const day = 24 * 60 * 60 * 1000

// If reads are denied, never write over credentials we cannot inspect.
// Keep successful reads, failed writes and deletions together for this document.
const memory = new Map<string, string | null>()
let limited = false

function limitToDocument() {
  if (limited) return
  limited = true
  queueMicrotask(() =>
    toast.error(
      '浏览器存储受限，本标签页仍可使用。刷新后可能需要重新加入房间。',
      {
        duration: 8000,
      },
    ),
  )
}

function read(key: string) {
  if (!limited || !memory.has(key)) {
    try {
      const value = localStorage.getItem(key)
      memory.set(key, value)
      return value
    } catch {
      limitToDocument()
    }
  }
  return memory.get(key) ?? null
}

function write(key: string, value: string | null) {
  memory.set(key, value)
  if (limited) return
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    limitToDocument()
  }
}

export const allowChatCovers = () => read('lp_chat_covers') === 'yes'
export const saveChatCovers = (allow: boolean) =>
  write('lp_chat_covers', allow ? 'yes' : null)

export function saveNickname(value: string) {
  write(
    NICKNAME_KEY,
    JSON.stringify({ value, expiresAt: Date.now() + 7 * day }),
  )
}

export function getNickname(): string | null {
  const raw = read(NICKNAME_KEY)
  if (!raw) return null
  try {
    const data = JSON.parse(raw)
    if (
      typeof data?.value === 'string' &&
      Number.isFinite(data.expiresAt) &&
      data.expiresAt > Date.now()
    )
      return data.value
  } catch {
    // Treat malformed and expired nicknames alike.
  }
  write(NICKNAME_KEY, null)
  return null
}

export const saveLastRoom = (roomId: string) => write(LAST_ROOM_KEY, roomId)
export const getLastRoom = () => read(LAST_ROOM_KEY)
export const clearLastRoom = () => write(LAST_ROOM_KEY, null)

export function getClientId(): string {
  const previous = read(CLIENT_ID_KEY)
  if (previous) return previous
  const clientId = createRandomId()
  write(CLIENT_ID_KEY, clientId)
  return clientId
}

export function getRoomSession(roomId: string): RoomSession | undefined {
  const raw = read(sessionKey(roomId))
  if (!raw) return
  try {
    const value = JSON.parse(raw)
    if (
      typeof value?.instanceId === 'string' &&
      typeof value.resumeToken === 'string'
    )
      return { instanceId: value.instanceId, resumeToken: value.resumeToken }
  } catch {
    // Unknown records do not establish membership. Leave them untouched.
  }
  return undefined
}

export function clearRoomSession(roomId: string, expected: RoomSession) {
  const current = getRoomSession(roomId)
  if (
    current?.instanceId === expected.instanceId &&
    current.resumeToken === expected.resumeToken
  ) {
    write(sessionKey(roomId), null)
    if (getLastRoom() === roomId) clearLastRoom()
    void clearVideoHandle(expected.instanceId).catch(() => {})
  }
}

export function saveRoomSession(roomId: string, session: RoomSession) {
  write(sessionKey(roomId), JSON.stringify(session))
  return !limited
}

interface StoredVideoHandle {
  handle: FileSystemFileHandle
  expiresAt: number
}

// Room numbers can be reused. Legacy room-number-only records have no owner.
const getVideoKey = (instanceId: string) => 'lp_video_instance_' + instanceId

export async function saveVideoHandle(
  instanceId: string,
  handle: FileSystemFileHandle,
) {
  await set(getVideoKey(instanceId), { handle, expiresAt: Date.now() + day })
}

export async function getVideoHandle(
  instanceId: string,
): Promise<FileSystemFileHandle | null> {
  try {
    const key = getVideoKey(instanceId)
    const data = await get<StoredVideoHandle>(key)
    if (!data) return null
    if (data.expiresAt > Date.now()) return data.handle
    await del(key)
  } catch {
    toast.error('无法读取上次的文件记录，请重新选择视频')
  }
  return null
}

export const clearVideoHandle = async (instanceId: string) =>
  del(getVideoKey(instanceId))
