import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readEdition } from '../directContentId'
async function directContentId(url: string, signal: AbortSignal) {
  return (await readEdition(url, signal))?.id
}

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
  playlist =
    '#EXTM3U\n#EXTINF:1,\nhttps://other.example/clip.ts\n#EXT-X-ENDLIST'
  fetch.mockClear()
  await expect(directContentId(hls, signal)).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
  for (const media of [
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

it('固定长点播核对所有清单、初始化文件和起播档的代表分片，按清单顺序生成标识', async () => {
  const master =
    '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\nhd.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=100000\nsd.m3u8'
  const vod = (name: string) =>
    [
      '#EXTM3U',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-MAP:URI="init.mp4"',
      ...Array.from(
        { length: 40 },
        (_, i) => '#EXTINF:10,\n' + name + i + '.m4s',
      ),
      '#EXT-X-ENDLIST',
    ].join('\n')
  let change = ''
  let reverse = false
  const fetch = vi.fn(async (url: URL) => {
    const name = url.pathname.slice(1)
    if (name === (reverse ? 'hd.m3u8' : 'sd.m3u8'))
      await new Promise(resolve => setTimeout(resolve, 10))
    const data =
      url.href === hls
        ? master
        : name.endsWith('.m3u8')
          ? vod(name.slice(0, 2))
          : name
    return new Response(data + (change === name ? '\n' : ''))
  })
  vi.stubGlobal('fetch', fetch)
  const result = await readEdition(hls, signal)
  expect(result?.id).toMatch(/^[0-9a-f]{64}$/)
  expect(fetch.mock.calls.map(([url]) => url.pathname).sort()).toEqual(
    [
      '/test.m3u8',
      '/hd.m3u8',
      '/sd.m3u8',
      '/init.mp4',
      '/sd0.m4s',
      '/sd26.m4s',
      '/sd39.m4s',
    ].sort(),
  )
  reverse = true
  expect(await directContentId(hls, signal)).toBe(result?.id)
  for (change of ['hd.m3u8', 'init.mp4', 'sd0.m4s', 'sd26.m4s', 'sd39.m4s']) {
    const id = await directContentId(hls, signal)
    expect(id).toBeTruthy()
    expect(id).not.toBe(result?.id)
  }
})

it('单文件 HLS 初始化区间和片段共用同一地址时仍只核一次', async () => {
  const list =
    '#EXTM3U\n#EXT-X-MAP:URI="movie.mp4",BYTERANGE="100@0"\n#EXTINF:5,\n#EXT-X-BYTERANGE:100@100\nmovie.mp4\n#EXT-X-ENDLIST'
  const fetch = vi.fn(
    async (url: URL) => new Response(url.href === hls ? list : 'x'.repeat(200)),
  )
  vi.stubGlobal('fetch', fetch)
  expect(await directContentId(hls, signal)).toMatch(/^[0-9a-f]{64}$/)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('并发读取共用总字节上限，强 ETag 可核对大分片', async () => {
  const list = '#EXTM3U\n#EXTINF:5,\nx.ts\n#EXTINF:5,\ny.ts\n#EXT-X-ENDLIST'
  const body = new Uint8Array(2200000)
  let expose = false
  vi.stubGlobal('fetch', async (url: URL) =>
    url.href === hls
      ? new Response(list)
      : new Response(body, {
          headers: {
            'content-length': String(body.length),
            ...(expose && { etag: '"12345"' }),
          },
        }),
  )
  expect(await directContentId(hls, signal)).toBeUndefined()
  expose = true
  expect(await directContentId(hls, signal)).toMatch(/^[0-9a-f]{64}$/)
})

it('长点播可以省略类型标签，保留全部音轨清单，未抽取的私有路径仍被拦截', async () => {
  const master =
    '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=100000,AUDIO="a"\nvideo.m3u8'
  let tag = ''
  let part = '10.ts'
  let audio = 'original'
  const vod = (name: string) =>
    [
      '#EXTM3U',
      tag,
      ...Array.from(
        { length: 40 },
        (_, i) => '#EXTINF:4,\n' + name + (i === 10 ? part : i + '.ts'),
      ),
      '#EXT-X-ENDLIST',
    ].join('\n')
  vi.stubGlobal('fetch', async (url: URL) => {
    if (url.href === hls) return new Response(master)
    if (url.pathname.endsWith('.m3u8'))
      return new Response(vod(url.pathname.split('.')[0]!))
    return new Response(url.pathname === '/audio39.ts' ? audio : 'data')
  })
  const id = await directContentId(hls, signal)
  expect(id).toMatch(/^[0-9a-f]{64}$/)
  audio = 'updated'
  expect(await directContentId(hls, signal)).not.toBe(id)
  tag = '#EXT-X-PLAYLIST-TYPE:EVENT'
  expect(await directContentId(hls, signal)).toBeUndefined()
  tag = ''
  part = '10.ts?token=private'
  await expect(directContentId(hls, signal)).rejects.toThrow()
})

it('有长度且无强 ETag 的中等 MP4 复用完整内容，尾字节变化不能漏检', async () => {
  const data = new Uint8Array(6 * 1024 * 1024)
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(data, {
        headers: { 'content-length': String(data.length) },
      }),
  )
  const first = await readEdition(mp4, signal)
  expect(first?.files.get(mp4)).toHaveProperty('bytes.size', data.length)
  data[data.length - 1] = 1
  expect(await directContentId(mp4, signal)).not.toBe(first!.id)
})

it('30 分钟 HLS 抽中的三段合计超过 4 MiB 时仍核对尾片', async () => {
  const list = [
    '#EXTM3U',
    ...Array.from({ length: 180 }, (_, i) => '#EXTINF:10,\n' + i + '.ts'),
    '#EXT-X-ENDLIST',
  ].join('\n')
  let last = 0
  const fetch = vi.fn(async (url: URL) => {
    if (url.href === hls) return new Response(list)
    const sizes: Record<string, number> = {
      '/0.ts': 3739132,
      '/117.ts': 1150560,
      '/179.ts': 892248,
    }
    const part = new Uint8Array(sizes[url.pathname]!)
    if (url.pathname === '/179.ts') part[part.length - 1] = last
    return new Response(part)
  })
  vi.stubGlobal('fetch', fetch)
  const first = await directContentId(hls, signal)
  expect(first).toBeTruthy()
  expect(fetch).toHaveBeenCalledTimes(4)
  last++
  expect(await directContentId(hls, signal)).not.toBe(first)
})

it.each([
  [401, 'denied'],
  [403, 'denied'],
  [404, 'missing'],
  [410, 'missing'],
  [502, 'load'],
] as const)(
  'HTTP %d 区分访问权限、资源缺失和临时故障',
  async (status, reason) => {
    vi.stubGlobal('fetch', async () => new Response(null, { status }))
    await expect(readEdition(mp4, signal)).rejects.toMatchObject({ reason })
  },
)

it('多段 HLS 只用显式 Range 的强 ETag 作证据，取不到时重新核实完整分片', async () => {
  const manifest = [
    '#EXTM3U',
    ...Array.from({ length: 12 }, (_, i) => '#EXTINF:10,\n' + i + '.ts'),
    '#EXT-X-ENDLIST',
  ].join('\n')
  const ranged: string[] = []
  const full: string[] = []
  let tag = '"v1"'
  vi.stubGlobal('fetch', async (url: URL, options: RequestInit) => {
    if (url.href === hls)
      return new Response(manifest, { headers: { etag: '"manifest"' } })
    if (new Headers(options.headers).get('range') === 'bytes=0-0') {
      ranged.push(url.pathname)
      return new Response('x', {
        status: 206,
        headers: { etag: url.pathname === '/5.ts' ? 'W/"weak"' : tag },
      })
    }
    full.push(url.pathname)
    return new Response('original')
  })
  const first = await readEdition(hls, signal)
  expect(ranged).toHaveLength(12)
  expect(full).toEqual(['/5.ts'])
  expect(first?.files.get(new URL('5.ts', hls).href)).toHaveProperty(
    'bytes.size',
    8,
  )
  expect(first?.files.get(new URL('0.ts', hls).href)).toEqual({ etag: tag })
  tag = '"v2"'
  expect(await directContentId(hls, signal)).not.toBe(first!.id)
})

it('公开 MP4 超过有界读取上限或长度不符时不生成标识', async () => {
  for (const length of [6, 33]) {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response('short', {
          headers: { 'content-length': String(length * 1024 * 1024) },
        }),
    )
    expect(await directContentId(mp4, signal)).toBeUndefined()
  }
})

it('HLS 给清单和分片留出 6 秒，MP4 维持 4 秒，超时不生成版本标识', async () => {
  vi.useFakeTimers()
  try {
    vi.stubGlobal(
      'fetch',
      (_url: URL, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          })
        }),
    )
    const finished = vi.fn()
    const movie = readEdition(mp4, signal)
    const list = readEdition(hls, signal).then(finished)
    await vi.advanceTimersByTimeAsync(4000)
    expect(await movie).toBeUndefined()
    expect(finished).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2000)
    await list
    expect(finished).toHaveBeenCalledWith(undefined)
  } finally {
    vi.useRealTimers()
  }
})
