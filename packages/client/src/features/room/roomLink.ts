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
        token: url.searchParams.get('token') || undefined,
      }
  } catch {
    // Incomplete links are expected while typing.
  }
  return null
}
