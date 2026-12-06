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

export const saveLastRoom = (roomId: string) => {
  localStorage.setItem(LAST_ROOM_KEY, roomId)
}

export const getLastRoom = (): string | null => {
  return localStorage.getItem(LAST_ROOM_KEY)
}

export const clearLastRoom = () => {
  localStorage.removeItem(LAST_ROOM_KEY)
}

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

export function getRoomSession(roomId: string): string | undefined {
  return localStorage.getItem('lp_session_' + roomId) ?? undefined
}

export function clearRoomSession(roomId: string) {
  localStorage.removeItem('lp_session_' + roomId)
}

export function saveRoomSession(roomId: string, token: string) {
  localStorage.setItem('lp_session_' + roomId, token)
}

// --- IndexedDB (Video Handle) ---

const getVideoKey = (roomId: string) => `lp_video_${roomId}`

export const saveVideoHandle = async (
  roomId: string,
  handle: FileSystemFileHandle,
) => {
  const data: StoredVideoHandle = {
    handle,
    name: handle.name,
    expiresAt: Date.now() + VIDEO_EXPIRE_HOURS * 60 * 60 * 1000,
  }
  await set(getVideoKey(roomId), data)
}

export const getVideoHandle = async (
  roomId: string,
): Promise<FileSystemFileHandle | null> => {
  try {
    const data = await get<StoredVideoHandle>(getVideoKey(roomId))
    if (!data) return null

    if (Date.now() > data.expiresAt) {
      await del(getVideoKey(roomId))
      return null
    }
    return data.handle
  } catch (e) {
    console.error('Failed to get video handle from IndexedDB:', e)
    return null
  }
}

export const clearVideoHandle = async (roomId: string) => {
  await del(getVideoKey(roomId))
}
