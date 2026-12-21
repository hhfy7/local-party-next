// Keep range streaming in the browser. The local URL contains only an opaque
// ticket. The owning page revokes its blob when switching films or leaving.
const prefix = new URL('media-file/', globalThis.registration.scope).pathname
globalThis.addEventListener('install', event =>
  event.waitUntil(globalThis.skipWaiting()),
)
globalThis.addEventListener('activate', event =>
  event.waitUntil(globalThis.clients.claim()),
)
globalThis.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (
    url.origin !== globalThis.location.origin ||
    !url.pathname.startsWith(prefix)
  )
    return
  event.respondWith(
    streamFile(event.request, url.pathname.slice(prefix.length)),
  )
})

async function streamFile(request, ticket) {
  const video = request.destination === 'video'
  if (
    (!video && request.destination !== '') ||
    request.method !== 'GET' ||
    !/^[a-f0-9-]{36}$/.test(ticket)
  )
    return Response.error()
  const descriptor = await fetch(
    'blob:' + globalThis.location.origin + '/' + ticket,
  )
  const file = await descriptor.json()
  const url = new URL(file.url)
  if (
    url.origin === globalThis.location.origin ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    (video && !/\.(mp4|webm)$/i.test(url.pathname))
  )
    return Response.error()
  const range = request.headers.get('range')
  // Set the address-space constraint on fetch itself, including every range
  // request and fallback. Some browsers drop it when reconstructing a Request.
  const options = {
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    targetAddressSpace: 'public',
    signal: request.signal,
  }
  if (new Request(url, options).targetAddressSpace !== 'public')
    return Response.error()
  // Compare the validator on the exact response before passing on any bytes.
  // A conditional request alone is insufficient if the origin ignores it.
  const matches = response =>
    !file.etag || file.etag === response.headers.get('etag')
  async function readMedia(headers) {
    const response = await fetch(url, { ...options, headers })
    if (!response.ok || matches(response)) return response
    void response.body?.cancel().catch(() => {})
    return new Response(null, {
      status: response.headers.has('etag') ? 412 : 428,
    })
  }
  let response = await readMedia(range ? { range } : {})
  if (!video) {
    if (!response.ok) return new Response(null, { status: response.status })
    return new Response(response.body, { status: response.status })
  }
  // Content-Range is often hidden by CORS even on public static hosts.
  // Verify the size of this single byte range against the full object length.
  let contentRange = response.headers.get('Content-Range')
  if (response.status === 206 && !contentRange) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range ?? '')
    const info = await fetch(url, { ...options, method: 'HEAD' })
    const total = Number(info.headers.get('Content-Length'))
    if (
      match &&
      info.status === 200 &&
      matches(info) &&
      Number.isSafeInteger(total) &&
      total > 0
    ) {
      const start = Number(match[1])
      const end = Math.min(match[2] ? Number(match[2]) : total - 1, total - 1)
      if (
        end >= start &&
        Number(response.headers.get('Content-Length')) === end - start + 1
      )
        contentRange = 'bytes ' + start + '-' + end + '/' + total
    }
    if (!contentRange) {
      void response.body?.cancel().catch(() => {})
      response = await readMedia({})
      if (response.status !== 200) return Response.error()
    }
  }
  if (response.status !== 200 && response.status !== 206)
    return Response.error()
  const headers = new Headers({
    'Content-Type': /\.webm$/i.test(url.pathname) ? 'video/webm' : 'video/mp4',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  for (const name of ['Content-Length', 'Content-Range', 'Accept-Ranges']) {
    const value = response.headers.get(name)
    if (value) headers.set(name, value)
  }
  if (response.status === 206 && contentRange) {
    headers.set('Content-Range', contentRange)
    headers.set('Accept-Ranges', 'bytes')
  }
  return new Response(response.body, { status: response.status, headers })
}
