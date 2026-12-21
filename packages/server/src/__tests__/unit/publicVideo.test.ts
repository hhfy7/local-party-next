import { afterEach, expect, it, vi } from 'vitest'
import {
  chatContent,
  inputUrl,
  pickerLink,
  parseVideoInput,
  videoShare,
} from '@local-party/shared/videoLinks'
import { identifyPublicVideo } from '../../sources/publicVideo'

function link(text: string) {
  const parsed = pickerLink(text)
  if (!parsed.success || !('videoId' in parsed))
    throw new Error('expected video link')
  return parsed
}

afterEach(() => vi.unstubAllGlobals())
it.each([
  ['mp4', 'https://cinema.oss-cn-hangzhou.aliyuncs.com/film.mp4?v=1'],
  ['hls', 'https://films-123.cos.ap-shanghai.myqcloud.com/a.M3U8?quality=hd'],
  ['hls', 'https://media.example.net/show.m3u8'],
  ['mp4', 'https://media.w3.org/same.mp4'],
  ['hls', 'https://test-streams.mux.dev/film.m3u8'],
  ['mp4', 'https://cinema.b-cdn.net/shows/film.mp4'],
  ['mp4', 'https://d2zihajmogu5jn.cloudfront.net/elephantsdream/ed_hd.mp4'],
  ['mp4', 'https://storage.googleapis.com/public-videos/film.mp4'],
  ['hls', 'https://raw.githubusercontent.com/owner/repo/main/film.m3u8'],
])('分享文字保留单个 %s 身份', (provider, url) => {
  const parsed = link('一起看 ' + url + ' 这个版本')
  expect(parsed.provider.id).toBe(provider)
  expect(inputUrl(parsed)).toBe(url)
})
it.each([
  'https://media.w3.org/same.mp4.html',
  'https://archive.org/details/Film',
  'https://commons.wikimedia.org/wiki/File:Trailer.ogv',
  'https://films.example.org/share.webm',
  'https://media.w3.org.example/clip.mp4',
  'http://media.w3.org/clip.mp4',
  'https://127.0.0.1/film.mp4',
  'https://example.local/film.mp4',
  'https://router.home.arpa/film.mp4',
  'https://localhost/film.mp4',
  'https://video.oss-cn-hangzhou-internal.aliyuncs.com/film.mp4',
  'https://[::1]/film.mp4',
  'https://media.w3.org:442/clip.webm',
  'javascript:alert(1)',
])('不识别 %s', url => {
  expect(pickerLink(url).success).toBe(false)
})
it.each([
  'https://media.w3.org/f.mp4?signature=private',
  'https://media.w3.org/f.mp4?auth_key=secret',
  'https://media.w3.org/f.m3u8?%73ign=private',
  'https://media.w3.org/f.mp4?v=2&secret=x',
  'https://media.w3.org/f.mp4?cookie=private',
  'https://media.w3.org/f.mp4?other=unrecognized',
  'https://media.w3.org/0123456789abcdef0123456789abcdef%2F202612210930/film.mp4',
  'https://media.w3.org/path?X-OSS-Signature=private',
  'https://media.w3.org/download?q-signature=private',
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

it('带时间戳及路径签名的 CDN 地址不可推荐或自动转成文字', () => {
  // 仅模拟路径结构，不使用真实凭据。
  const url =
    'https://cdn.example.org/202612210930/0123456789abcdef0123456789abcdef/film.mp4'
  expect.soft(parseVideoInput(url).success).toBe(false)
  expect.soft(videoShare(url)).toBeUndefined()
  expect.soft(chatContent(url)).toBeNull()
})
it('普通网页 author 参数仍允许发文字', () => {
  const text = '看看 https://news.example.org/story?author=Jack'
  expect(chatContent(text)).toBe(text)
})
it('带有效期和签名的无扩展名下载地址不能作为文字发出', () => {
  const text = 'https://cdn.example.org/video?sign=dummy&expires=123'
  expect(chatContent(text)).toBeNull()
})

it('仅从文件名生成单一候选，不向来源发送请求', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const parsed = link('https://cdn.example.org/我的_电影.MP4?v=2')
  const video = await identifyPublicVideo(parsed)
  expect(video.title).toBe('我的 电影')
  expect(video.parts).toHaveLength(1)
  const item = video.parts[0]!
  if (item.player !== 'native') throw new Error()
  expect(await item.resolve()).toBe(parsed.videoId)
  expect(fetch).not.toHaveBeenCalled()
})
