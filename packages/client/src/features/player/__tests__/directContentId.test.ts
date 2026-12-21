import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { directContentId } from '../directContentId'

const mp4 = 'https://media.w3.org/test.mp4'
const hls = 'https://test-streams.mux.dev/test.m3u8'
const signal = new AbortController().signal
beforeEach(async () => {
  const { webcrypto } = await vi.importActual<{ webcrypto: Crypto }>(
    'node:crypto',
  )
  vi.stubGlobal('crypto', webcrypto)
})
afterEach(() => vi.unstubAllGlobals())

it('同一强 ETag 可以核对大文件，弱 ETag 和超预算资源不能确认原版', async () => {
  vi.stubGlobal('navigator', { serviceWorker: {} })
  vi.stubGlobal(
    'Request',
    class {
      targetAddressSpace = 'public'
    },
  )
  let tag = '"edition-1"'
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response('media', {
          headers: {
            'content-length': String(5 * 1024 * 1024),
            etag: tag,
          },
        }),
    ),
  )
  const first = await directContentId(mp4, signal)
  expect(first).toMatch(/^[0-9a-f]{64}$/)
  expect(await directContentId(mp4, signal)).toBe(first)
  vi.stubGlobal('navigator', {})
  expect(await directContentId(mp4, signal)).toBeUndefined()
  vi.stubGlobal('navigator', { serviceWorker: {} })
  tag = '"edition-2"'
  expect(await directContentId(mp4, signal)).not.toBe(first)
  tag = 'W/' + tag
  expect(await directContentId(mp4, signal)).toBeUndefined()
})

it('小文件比较全部字节，缺少完整响应或读取超限时保留未确认状态', async () => {
  let data = 'aaaa'
  let status = 200
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(data, { status })),
  )
  const original = await directContentId(mp4, signal)
  expect(original).toBeTruthy()
  vi.stubGlobal('crypto', {})
  expect(await directContentId(mp4, signal)).toBe(original)
  data = 'aaab'
  const updated = await directContentId(mp4, signal)
  expect(updated).toBeTruthy()
  expect(updated).not.toBe(original)
  status = 206
  expect(await directContentId(mp4, signal)).toBeUndefined()
  status = 403
  await expect(directContentId(mp4, signal)).rejects.toThrow()
  status = 200
  data = 'a'.repeat(4 * 1024 * 1024 + 1)
  expect(await directContentId(mp4, signal)).toBeUndefined()
})

it('常见短片无需暴露 ETag，全片最后一字节变化也能识别', async () => {
  let last = 'a'
  vi.stubGlobal(
    'fetch',
    async () => new Response('a'.repeat(1024 * 1024) + last),
  )
  const first = await directContentId(mp4, signal)
  expect(first).toMatch(/^[0-9a-f]{64}$/)
  expect(await directContentId(mp4, signal)).toBe(first)
  last = 'b'
  expect(await directContentId(mp4, signal)).not.toBe(first)
})

it('完整提交下的大型 HLS 仅核对清单，引用可变分支的文件仍逐一核对', async () => {
  const repo = 'https://raw.githubusercontent.com/example/films/'
  const pinned = repo + '0'.repeat(40) + '/'
  const playlist =
    '#EXTM3U\n' +
    Array.from({ length: 120 }, (_, i) => '#EXTINF:4,\n' + i + '.ts').join(
      '\n',
    ) +
    '\n#EXTINF:4,\n' +
    repo +
    'main/extra.ts\n#EXT-X-ENDLIST'
  let extra = 'a'
  const fetch = vi.fn(
    async (url: URL) =>
      new Response(url.pathname.endsWith('.m3u8') ? playlist : extra),
  )
  vi.stubGlobal('fetch', fetch)
  const first = await directContentId(pinned + 'film.m3u8', signal)
  expect(first).toMatch(/^[0-9a-f]{64}$/)
  expect(fetch.mock.calls.map(([url]) => url.href)).toEqual([
    pinned + 'film.m3u8',
    repo + 'main/extra.ts',
  ])
  extra = 'b'
  expect(await directContentId(pinned + 'film.m3u8', signal)).not.toBe(first)
})

it('HLS 清单正文相同仍须比较分片，超出核对范围时停止', async () => {
  let fragment = 'first'
  let playlist = '#EXTM3U\n#EXTINF:1,\nclip.ts\n#EXT-X-ENDLIST'
  const fetch = vi.fn(
    async (url: URL) => new Response(url.href === hls ? playlist : fragment),
  )
  vi.stubGlobal('fetch', fetch)
  const first = await directContentId(hls, signal)
  expect(first).toBeTruthy()
  fragment = 'other'
  const updated = await directContentId(hls, signal)
  expect(updated).toBeTruthy()
  expect(updated).not.toBe(first)
  for (const media of [
    'https://other.example/clip.ts',
    Array.from({ length: 40 }, (_, i) => i + '.ts').join('\n'),
  ]) {
    playlist = '#EXTM3U\n#EXTINF:1,\n' + media + '\n#EXT-X-ENDLIST'
    fetch.mockClear()
    expect(await directContentId(hls, signal)).toBeUndefined()
    expect(fetch).toHaveBeenCalledTimes(1)
  }
})

it('多份清单共享的分片只占一次请求预算', async () => {
  const master =
    '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=10000\nfirst.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=20000\nsecond.m3u8'
  const vod =
    '#EXTM3U\n' +
    Array.from({ length: 29 }, (_, i) => '#EXTINF:1,\n' + i + '.ts').join(
      '\n',
    ) +
    '\n#EXT-X-ENDLIST'
  const fetch = vi.fn(
    async (url: URL) =>
      new Response(
        url.href === hls ? master : url.href.endsWith('.m3u8') ? vod : 'media',
      ),
  )
  vi.stubGlobal('fetch', fetch)
  expect(await directContentId(hls, signal)).toMatch(/^[0-9a-f]{64}$/)
  expect(fetch).toHaveBeenCalledTimes(32)
})

it('主清单的音轨与视频分片均参与原版核对', async () => {
  let audio = 'aaa'
  const manifest =
    '#EXTM3U\n #EXT-X-STREAM-INF:BANDWIDTH=80000,AUDIO="a"\nvideo.m3u8\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="audio.m3u8"'
  const vod = (asset: string) =>
    '#EXTM3U\n#EXTINF:3,\n' + asset + '\n#EXT-X-ENDLIST'
  const files: Record<string, string> = {
    '/test.m3u8': manifest,
    '/video.m3u8': vod('video.ts'),
    '/audio.m3u8': vod('audio.aac'),
    '/video.ts': 'vid',
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL) => new Response(files[url.pathname] ?? audio)),
  )
  const first = await directContentId(hls, signal)
  expect(first).toBeTruthy()
  audio = 'bbb'
  const changed = await directContentId(hls, signal)
  expect(changed).toBeTruthy()
  expect(changed).not.toBe(first)
})

it('Google Cloud HLS 核对全部公开对象的不同版本，清单不变但末尾分片替换也有区别', async () => {
  const root = 'https://storage.googleapis.com/party-test/film/'
  const playlist =
    '#EXTM3U\n' +
    Array.from({ length: 40 }, (_, n) => '#EXTINF:1,\nf' + n + '.ts').join(
      '\n',
    ) +
    '\n#EXT-X-ENDLIST'
  let lastGeneration = '700'
  const requests: URL[] = []
  vi.stubGlobal('fetch', async (url: URL) => {
    requests.push(url)
    if (url.pathname.startsWith('/storage/v1/')) {
      const name = decodeURIComponent(url.pathname.split('/o/')[1]!)
      return Response.json({
        bucket: 'party-test',
        name,
        generation: name.endsWith('/f39.ts') ? lastGeneration : '100',
      })
    }
    if (url.pathname.endsWith('/main.m3u8')) return new Response(playlist)
    throw Error('核对时不应下载视频分片')
  })
  const original = await directContentId(root + 'main.m3u8', signal)
  expect(original).toMatch(/^gcs-[a-f0-9]{64}$/)
  expect(
    requests.some(
      u => u.pathname.endsWith('/main.m3u8') && u.search === '?generation=100',
    ),
  ).toBe(true)
  expect(await directContentId(root + 'main.m3u8', signal)).toBe(original)
  lastGeneration = '701'
  expect(await directContentId(root + 'main.m3u8', signal)).not.toBe(original)
})

it('专用核对只接受原桶的公开对象、有效代次与有界清单，不下载越界资源', async () => {
  const root = 'https://storage.googleapis.com/party-test/film.m3u8'
  const id = 'gcs-' + '0'.repeat(64)
  let children = '/other-bucket/clip.ts'
  let generation = '100'
  const requests: string[] = []
  vi.stubGlobal('fetch', async (url: URL) => {
    requests.push(url.href)
    if (url.pathname.includes('/storage/v1/'))
      return Response.json({
        bucket: 'party-test',
        name: 'film.m3u8',
        generation,
      })
    return new Response('#EXTM3U\n#EXTINF:1,\n' + children + '\n#EXT-X-ENDLIST')
  })
  for (const target of [
    '/other-bucket/clip.ts',
    'https://other.example/clip.ts',
    'clip.ts?token=secret',
    Array.from({ length: 80 }, (_, i) => i + '.ts').join('\n'),
  ]) {
    requests.length = 0
    children = target
    expect(await directContentId(root, signal, id)).toBeUndefined()
    expect(requests).toHaveLength(2)
  }
  generation = '1&other=2'
  requests.length = 0
  expect(await directContentId(root, signal, id)).toBeUndefined()
  expect(requests).toHaveLength(1)
})
it('对象资料接口暂时拒绝时原有小清单仍可首播，已发布的代次核对保留单端重试', async () => {
  const root = 'https://storage.googleapis.com/party-test/film.m3u8'
  const fetch = vi.fn(async (url: URL) =>
    url.pathname.includes('/storage/v1/')
      ? new Response(null, { status: 403 })
      : new Response(
          url.pathname.endsWith('.m3u8')
            ? '#EXTM3U\n#EXTINF:1,\nclip.ts\n#EXT-X-ENDLIST'
            : 'media',
        ),
  )
  vi.stubGlobal('fetch', fetch)
  const generic = await directContentId(root, signal)
  expect(generic).toMatch(/^[a-f0-9]{64}$/)
  fetch.mockClear()
  expect(await directContentId(root, signal, generic)).toBe(generic)
  expect(fetch).toHaveBeenCalledTimes(2)
  await expect(
    directContentId(root, signal, 'gcs-' + 'a'.repeat(64)),
  ).rejects.toThrow()
})
