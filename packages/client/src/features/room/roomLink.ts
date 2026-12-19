// Fragments stay in the browser, outside request paths and Referer headers.
export function invitationToken(hash: string) {
  if (!hash.startsWith('#token=')) return
  return new URLSearchParams(hash.slice(1)).get('token') || undefined
}

export function roomPath({
  roomId,
  instanceId,
}: {
  roomId: string
  instanceId?: string | undefined
}) {
  return (
    '/room/' +
    roomId +
    (instanceId ? '?session=' + encodeURIComponent(instanceId) : '')
  )
}

export function parseRoomLink(value: string) {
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
        instanceId: url.searchParams.get('session') ?? undefined,
        token: invitationToken(url.hash),
      }
  } catch {
    // Incomplete links are expected while typing.
  }
  return null
}

// Unlike the entry form, a chat message must consist of one complete public
// invitation URL. Never link to text supplied by the sender verbatim.
export function chatInvitation(text: string) {
  if (!/^https?:\/\/[^\s?#\\]+(?:\?session=[\w-]+)?$/i.test(text)) return
  const room = parseRoomLink(text)
  if (!room) return
  const path = import.meta.env.BASE_URL + roomPath(room).slice(1)
  const href = new URL(path, location.href).href
  if (text.replace(/\/(?=\?|$)/, '').toLowerCase() !== href.toLowerCase())
    return
  return { ...room, href }
}
