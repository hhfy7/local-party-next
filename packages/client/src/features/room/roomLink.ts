import type { RoomRef } from '@local-party/shared'

export function roomQuery(sessionId: string, token?: string) {
  const params = new URLSearchParams()
  if (token) params.set('token', token)
  params.set('session', sessionId)
  return params.toString()
}

export function roomPath({ roomId, sessionId }: RoomRef) {
  return `/room/${roomId}?${roomQuery(sessionId)}`
}

export function invitationParams(params: URLSearchParams) {
  return {
    sessionId: params.get('session') ?? undefined,
    token: params.get('token') || undefined,
  }
}

export function parseRoomLink(value: string): {
  roomId: string
  sessionId?: string
  token?: string
} | null {
  const input = value.trim()
  if (/^[a-z0-9]{5}$/i.test(input)) return { roomId: input.toUpperCase() }
  try {
    const url = new URL(input)
    const base = new URL(import.meta.env.BASE_URL, location.href)
    if (!url.pathname.startsWith(base.pathname)) return null
    const id = url.pathname
      .slice(base.pathname.length)
      .match(/^room\/([a-z0-9]{5})\/?$/i)?.[1]
    if (url.origin === location.origin && !url.username && !url.password && id)
      return {
        roomId: id.toUpperCase(),
        ...invitationParams(url.searchParams),
      }
  } catch {
    // Incomplete links are expected while typing.
  }
  return null
}
