import { del, get, set } from 'idb-keyval'
import { createRandomId } from './randomId'

// 配置常量
const NICKNAME_KEY = 'lp_username'
const NICKNAME_EXPIRE_DAYS = 7
const VIDEO_EXPIRE_HOURS = 24

interface StoredNickname {
  value: string
  expiresAt: number
}

interface StoredVideoHandle {
  handle: FileSystemFileHandle
  name: string
  expiresAt: number
}

// --- LocalStorage (Nickname) ---

export const saveNickname = (name: string) => {
  const data: StoredNickname = {
    value: name,
    expiresAt: Date.now() + NICKNAME_EXPIRE_DAYS * 24 * 60 * 60 * 1000,
  }
  localStorage.setItem(NICKNAME_KEY, JSON.stringify(data))
}

export const getNickname = (): string | null => {
  try {
    const raw = localStorage.getItem(NICKNAME_KEY)
    if (!raw) return null
    const data: StoredNickname = JSON.parse(raw)

    if (Date.now() > data.expiresAt) {
      localStorage.removeItem(NICKNAME_KEY)
      return null
    }
    return data.value
  } catch {
    localStorage.removeItem(NICKNAME_KEY)
    return null
  }
}

// --- LocalStorage (Last Room) ---

const LAST_ROOM_KEY = 'last_visited_room'

interface Visit {
  roomId: string
  sessionId: string
}
export const saveLastRoom = (visit: Visit) =>
  localStorage.setItem(LAST_ROOM_KEY, JSON.stringify(visit))
export function getLastRoom(): Visit | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_ROOM_KEY) ?? 'null')
    return typeof v?.roomId === 'string' && typeof v?.sessionId === 'string'
      ? v
      : null
  } catch {
    return null
  }
}
export function clearLastRoom(sessionId?: string) {
  if (!sessionId || getLastRoom()?.sessionId === sessionId)
    localStorage.removeItem(LAST_ROOM_KEY)
}
export const roomPath = ({ roomId, sessionId }: Visit) =>
  `/room/${roomId}?session=${sessionId}`

// --- LocalStorage (Client ID) ---
const CLIENT_ID_KEY = 'lp_client_id'

export const getClientId = (): string => {
  let clientId = localStorage.getItem(CLIENT_ID_KEY)
  if (!clientId) {
    clientId = createRandomId()
    localStorage.setItem(CLIENT_ID_KEY, clientId)
  }
  return clientId
}

function readSession(
  roomId: string,
): { sessionId: string; token: string } | null {
  try {
    const value = JSON.parse(
      localStorage.getItem('lp_session_' + roomId) ?? 'null',
    )
    return typeof value?.sessionId === 'string' &&
      typeof value?.token === 'string'
      ? value
      : null
  } catch {
    return null
  }
}
export function getRoomSession(roomId: string, sessionId?: string) {
  const saved = readSession(roomId)
  return !sessionId || saved?.sessionId === sessionId ? saved?.token : undefined
}
export function clearRoomSession(roomId: string, sessionId: string) {
  if (readSession(roomId)?.sessionId === sessionId)
    localStorage.removeItem('lp_session_' + roomId)
  clearLastRoom(sessionId)
  void clearVideoHandle(sessionId).catch(() => {})
}
export function saveRoomSession(
  roomId: string,
  sessionId: string,
  token: string,
) {
  localStorage.setItem(
    'lp_session_' + roomId,
    JSON.stringify({ sessionId, token }),
  )
}

// --- IndexedDB (Video Handle) ---

const getVideoKey = (sessionId: string) => `lp_video_${sessionId}`

export const saveVideoHandle = async (
  sessionId: string,
  handle: FileSystemFileHandle,
) => {
  const data: StoredVideoHandle = {
    handle,
    name: handle.name,
    expiresAt: Date.now() + VIDEO_EXPIRE_HOURS * 60 * 60 * 1000,
  }
  await set(getVideoKey(sessionId), data)
}

export const getVideoHandle = async (
  sessionId: string,
): Promise<FileSystemFileHandle | null> => {
  try {
    const data = await get<StoredVideoHandle>(getVideoKey(sessionId))
    if (!data) return null

    if (Date.now() > data.expiresAt) {
      await del(getVideoKey(sessionId))
      return null
    }
    return data.handle
  } catch (e) {
    console.error('Failed to get video handle from IndexedDB:', e)
    return null
  }
}

export const clearVideoHandle = async (sessionId: string) => {
  await del(getVideoKey(sessionId))
}
