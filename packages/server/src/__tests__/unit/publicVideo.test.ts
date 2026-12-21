import { afterEach, expect, it, vi } from 'vitest'
import {
  chatContent,
  inputUrl,
  pickerLink,
  versionFailure,
} from '@local-party/shared/videoLinks'
import {
  identifyPublicVideo,
  restorePublicVideo,
} from '../../sources/publicVideo'

function link(text: string) {
  const parsed = pickerLink(text)
  if (!parsed.success || !('videoId' in parsed))
    throw new Error('expected video link')
  return parsed
}

afterEach(() => vi.unstubAllGlobals())
it.each([
  ['mp4', 'https://cinema.oss-cn-hangzhou.aliyuncs.com/film.mp4'],
  ['webm', 'https://films.example.org/share.webm'],
  ['hls', 'https://media.example.net/show.m3u8'],
  ['archive', 'https://archive.org/details/Sintel'],
  ['commons', 'https://commons.wikimedia.org/wiki/File:Trailer.ogv'],
  ['mp4', 'https://media.w3.org/same.mp4'],
  ['webm', 'https://media.w3.org/same.webm'],
  ['hls', 'https://test-streams.mux.dev/film.m3u8'],
  ['mp4', 'https://cinema.b-cdn.net/shows/film.mp4'],
  ['mp4', 'https://d2zihajmogu5jn.cloudfront.net/elephantsdream/ed_hd.mp4'],
  ['webm', 'https://pub-0123456789abcdef.r2.dev/film.webm'],
  ['mp4', 'https://storage.googleapis.com/public-videos/film.mp4'],
  ['hls', 'https://raw.githubusercontent.com/owner/repo/main/film.m3u8'],
])('分享文字保留单个 %s 身份', (provider, url) => {
  const parsed = link('一起看 ' + url + ' 这个版本')
  expect(parsed.provider.id).toBe(provider)
  expect(inputUrl(parsed)).toBe(url)
})
it.each([
  'https://media.w3.org/same.mp4.html',
  'https://media.w3.org.example/clip.mp4',
  'http://media.w3.org/clip.mp4',
  'https://127.0.0.1/film.mp4',
  'https://example.local/film.mp4',
  'https://router.home.arpa/film.mp4',
  'https://localhost/film.mp4',
  'https://[::1]/film.mp4',
  'https://media.w3.org:442/clip.webm',
  'javascript:alert(1)',
])('不识别 %s', url => {
  expect(pickerLink(url).success).toBe(false)
})
it.each([
  'https://media.w3.org/f.mp4?signature=private',
  'https://user:pass@media.w3.org/f.mp4',
  'https://media.w3.org/f.webm#secret',
  'https://other.example/download?X-Amz-Signature=private',
  'https://archive.org/details/Movie?ticket=private',
])('带凭据的地址不能降为普通文字', url => {
  expect(chatContent('推荐 ' + url + ' 和 https://example.org')).toBeNull()
  expect(chatContent('https://example.org，' + url)).toBeNull()
  expect(pickerLink(url).success).toBe(false)
})
it('普通站内搜索和章节链接仍可发文字', () => {
  for (const url of [
    'https://archive.org/search?query=Sintel',
    'https://commons.wikimedia.org/wiki/Commons:Help#Video',
  ]) {
    expect(chatContent(url)).toBe(url)
    expect(pickerLink(url).success).toBe(false)
  }
})

it('通用文件在没有原版标识时要求重选', async () => {
  const network = vi.fn()
  vi.stubGlobal('fetch', network)
  await expect(
    restorePublicVideo(link('https://media.w3.org/same.mp4')),
  ).rejects.toThrow(versionFailure)
  expect(network).not.toHaveBeenCalled()
})
it('作品只向固定接口取资料，原版在目录调序、增加文件后仍可恢复，同名替换需重选', async () => {
  const main = { name: 'Film.mp4', sha1: 'a'.repeat(40), length: '120' }
  const files = [main, { ...main, name: 'Film-trailer.mp4', length: '30' }]
  const network = vi.fn(async () =>
    Response.json({
      metadata: { identifier: 'Film', mediatype: 'movies', title: '作品' },
      files,
    }),
  )
  vi.stubGlobal('fetch', network)
  const page = link('https://archive.org/details/Film')
  const identified = await identifyPublicVideo(page)
  const version = { ...page, partId: identified.selectedPartId }
  expect(identified.parts[0]).toMatchObject({
    probeUrl: 'https://archive.org/download/Film/Film.mp4',
  })
  files.unshift({ ...main, name: 'Other.mp4' })
  await expect(identifyPublicVideo(page)).rejects.toThrow('多个视频')
  expect(await restorePublicVideo(version)).toBe(
    'https://archive.org/download/Film/Film.mp4',
  )
  main.sha1 = 'b'.repeat(40)
  await expect(restorePublicVideo(version)).rejects.toThrow(versionFailure)
  expect(network).toHaveBeenCalledWith(
    new URL('https://archive.org/metadata/Film'),
    expect.objectContaining({ redirect: 'error', credentials: 'omit' }),
  )
})
it('通过条目资料确认无扩展名的下载文件', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        metadata: { identifier: 'Movie', mediatype: 'movies' },
        files: [{ name: 'cut', format: 'MPEG4', sha1: 'a'.repeat(40) }],
      }),
    ),
  )
  const input = link('https://archive.org/download/Movie/cut')
  const page = link('https://archive.org/details/Movie')
  expect((await identifyPublicVideo(page)).parts[0]).toMatchObject({
    probeUrl: inputUrl(input),
  })
  expect(inputUrl(input)).toBe('https://archive.org/download/Movie/cut')
  expect((await identifyPublicVideo(input)).parts[0]).toMatchObject({
    probeUrl: inputUrl(input),
  })
})
it.each(['image/png', 'audio/ogg', 'application/ogg'])(
  '拒绝 Commons 图片、音频或没有画面的 Ogg',
  async mime => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          query: {
            pages: [
              {
                ns: 6,
                videoinfo: [
                  { mime, width: 0, height: 0, sha1: 'a'.repeat(40) },
                ],
              },
            ],
          },
        }),
      ),
    )
    await expect(
      identifyPublicVideo(
        link('https://commons.wikimedia.org/wiki/File:Test.ogg'),
      ),
    ).rejects.toThrow()
  },
)

it('作品页首次不存在提示换链接，恢复时确认原版已移除，诊断只保留 HTTP 状态', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 410 })),
  )
  const page = link('https://archive.org/details/Removed')
  await expect(identifyPublicVideo(page)).rejects.toMatchObject({
    code: 'source_unavailable',
    diagnostic: { reason: 'upstream_http', status: 410 },
  })
  await expect(
    restorePublicVideo({ ...page, partId: 'v-pinned' }),
  ).rejects.toThrow(versionFailure)
})
it('资料响应需要 JSON 并限制长度', async () => {
  const page = link('https://archive.org/details/Large')
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response('media', { headers: { 'Content-Type': 'video/mp4' } }),
    ),
  )
  await expect(identifyPublicVideo(page)).rejects.toMatchObject({
    code: 'source_unavailable',
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ title: 'x'.repeat(2 * 1024 * 1024) })),
  )
  await expect(identifyPublicVideo(page)).rejects.toMatchObject({
    code: 'source_unavailable',
  })
})

function archiveFiles(
  files: {
    name: string
    original?: string
    length?: string
    format?: string
  }[],
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        metadata: { identifier: 'Film', mediatype: 'movies' },
        files: files.map(f => ({ sha1: 'a'.repeat(40), ...f })),
      }),
    ),
  )
  return link('https://archive.org/details/Film')
}

it.each([undefined, '120.6'])(
  '同一原件的转码时长为 %s 时仍是同一部正片',
  async length => {
    const page = archiveFiles([
      { name: 'cut.webm', original: 'master.mkv', length: '120' },
      {
        name: 'cut_512kb.mp4',
        original: 'master.mkv',
        ...(length && { length }),
      },
    ])
    expect((await identifyPublicVideo(page)).parts[0]).toMatchObject({
      probeUrl: 'https://archive.org/download/Film/cut_512kb.mp4',
      part: { durationSeconds: Number(length ?? 120) },
    })
  },
)

it('保留独立纪录片，也不因另一部电影存在就排除无关纪录片', async () => {
  const files = [{ name: 'Ocean Documentary.mp4' }]
  const page = archiveFiles(files)
  expect((await identifyPublicVideo(page)).parts[0]).toMatchObject({
    probeUrl: 'https://archive.org/download/Film/Ocean%20Documentary.mp4',
  })
  files.push({ name: 'Desert.mp4' })
  await expect(identifyPublicVideo(page)).rejects.toThrow('多个视频')
})

it('确认旧候选优先找原文件，新转码仍是新粘贴时的首选', async () => {
  const files = [{ name: 'Cut.mp4', original: 'Master.mkv' }]
  const page = archiveFiles(files)
  const original = await identifyPublicVideo(page)
  const pinned = { ...page, partId: original.selectedPartId }
  files.push({ name: 'Cut_512kb.mp4', original: 'Master.mkv' })
  expect((await identifyPublicVideo(page)).selectedPartId).not.toBe(
    pinned.partId,
  )
  expect((await identifyPublicVideo(pinned)).selectedPartId).toBe(pinned.partId)
  files.shift()
  await expect(identifyPublicVideo(pinned)).rejects.toThrow(versionFailure)
})

it('同一作品的多级派生、附带纪录片和预告只留下正片', async () => {
  const page = archiveFiles([
    { name: 'Ocean.mkv' },
    { name: 'Ocean.webm', original: 'Ocean.mkv' },
    { name: 'Ocean_512kb.mp4', original: 'Ocean.webm' },
    { name: 'Ocean Documentary.mp4' },
    { name: 'Ocean Trailer.mp4' },
  ])
  expect((await identifyPublicVideo(page)).parts[0]).toMatchObject({
    probeUrl: 'https://archive.org/download/Film/Ocean_512kb.mp4',
  })
})

it('独立母版只在片名、编码后缀和时长同时吻合时合并', async () => {
  const files = [
    { name: 'Ocean-stereo.mp4', length: '120.2' },
    { name: 'Ocean-surround.mp4', length: '120.8' },
  ]
  const page = archiveFiles(files)
  expect((await identifyPublicVideo(page)).parts[0]).toMatchObject({
    probeUrl: 'https://archive.org/download/Film/Ocean-stereo.mp4',
  })
  files[1]!.length = '91'
  await expect(identifyPublicVideo(page)).rejects.toThrow('多个视频')
})

it('没有扩展名且平台标为音频的文件不能作为正片', async () => {
  const page = archiveFiles([{ name: 'sound', format: 'MP3' }])
  await expect(identifyPublicVideo(page)).rejects.toMatchObject({
    code: 'source_unavailable',
  })
})

it('首次回退只用同一影片的转码，旧候选只返回已锁定的一版', async () => {
  const page = archiveFiles([
    { name: 'Feature.mkv', length: '120' },
    { name: 'Feature_512kb.mp4', original: 'Feature.mkv' },
    { name: 'Feature.webm', original: 'Feature.mkv', length: '120' },
    { name: 'Feature Trailer.mp4', original: 'Feature.mkv', length: '12' },
    { name: 'Cut.mp4', original: 'Feature.mkv', length: '60' },
  ])
  const film = await identifyPublicVideo(page)
  expect(film.parts).toHaveLength(1)
  expect(film.alternatives).toMatchObject([
    { probeUrl: expect.stringContaining('/Feature.webm') },
  ])
  expect(
    (await identifyPublicVideo({ ...page, partId: film.selectedPartId }))
      .alternatives,
  ).toBeUndefined()
})

it('单一作品及其转码可使用含 Trailer 的片名', async () => {
  const main = {
    name: 'Trailer Park Boys.mp4',
    length: '5400',
    sha1: 'a'.repeat(40),
  }
  const files = [
    main,
    { ...main, name: 'Trailer Park Boys_512kb.mp4', original: main.name },
  ]
  vi.stubGlobal('fetch', async () =>
    Response.json({
      metadata: { identifier: 'Film', mediatype: 'movies' },
      files,
    }),
  )
  const movie = await identifyPublicVideo(
    link('https://archive.org/details/Film'),
  )
  expect(movie.parts.length + (movie.alternatives?.length ?? 0)).toBe(2)
})
