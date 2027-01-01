// Only loaded by Playwright's test server, never by a normal dev or production server.
export {} // Node 24's --check needs module syntax in a preload without imports.

const originalFetch = globalThis.fetch
process.env.YOUTUBE_API_KEY = 'youtube-test-key'
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.hostname !== 'youtube.googleapis.com')
    return originalFetch(input, init)
  if (
    url.pathname !== '/youtube/v3/videos' ||
    new Headers(init?.headers).get('X-Goog-Api-Key') !==
      process.env.YOUTUBE_API_KEY
  )
    return new Response(null, { status: 403 })
  const id = url.searchParams.get('id')
  const errors: Record<string, number> = {
    BadKey00001: 400,
    OverQuota01: 403,
    RateLimit01: 429,
  }
  const status = id && errors[id]
  if (status) return new Response(null, { status })
  return Response.json({
    items: [
      {
        id,
        snippet: {
          title: '同步测试 ' + id,
          liveBroadcastContent: 'none',
          thumbnails: {
            medium: { url: 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg' },
          },
        },
        status: {
          privacyStatus: 'public',
          embeddable: true,
          madeForKids: false,
        },
        player:
          id === 'J0SsvMpSXv4'
            ? { embedWidth: '720', embedHeight: '1280' }
            : {
                embedWidth: '1280',
                embedHeight: id === 'z9_DjCApEMQ' ? '800' : '720',
              },
        contentDetails: { duration: 'PT30S' },
      },
    ],
  })
}
