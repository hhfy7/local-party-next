// Only loaded by Playwright's test server, never by a normal dev or production server.
const originalFetch = globalThis.fetch
process.env.YOUTUBE_API_KEY = 'youtube-test-key'
globalThis.fetch = async (input, init) => {
  const url = new URL(input)
  if (url.hostname !== 'youtube.googleapis.com')
    return originalFetch(input, init)
  if (
    url.pathname !== '/youtube/v3/videos' ||
    init.headers['X-Goog-Api-Key'] !== process.env.YOUTUBE_API_KEY
  )
    return new Response(null, { status: 403 })
  const id = url.searchParams.get('id')
  const status = { BadKey00001: 400, OverQuota01: 403, RateLimit01: 429 }[id]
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
