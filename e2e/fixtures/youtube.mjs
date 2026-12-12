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
  return Response.json({
    items: [
      {
        id,
        snippet: { title: '同步测试 ' + id, liveBroadcastContent: 'none' },
        status: {
          privacyStatus: 'public',
          embeddable: true,
          madeForKids: false,
        },
        contentDetails: { duration: 'PT30S' },
      },
    ],
  })
}
