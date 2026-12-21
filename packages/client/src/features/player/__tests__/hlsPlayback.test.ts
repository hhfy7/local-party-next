import { expect, it } from 'vitest'
import { checkPlaylist } from '../hlsPlayback'
const base = 'https://test-streams.mux.dev/movie/master.m3u8'
const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=123456\n'
const vod = '#EXTM3U\n#EXTINF:10,\n'
it('共享 CDN 域名也只向本片所在的租户取分片', () => {
  const root = 'https://cinema.b-cdn.net/show/main.m3u8'
  expect(checkPlaylist(vod + 'scene.ts\n#EXT-X-ENDLIST', root)).toBeUndefined()
  expect(
    checkPlaylist(
      vod + 'https://other.b-cdn.net/scene.ts\n#EXT-X-ENDLIST',
      root,
    ),
  ).toBe('playlist')
})
it('多码率清单和有结尾的同源媒体清单可加载', () => {
  expect(checkPlaylist(master + 'low/list.m3u8', base)).toBeUndefined()
  expect(
    checkPlaylist(vod + '../segment.ts\n#EXT-X-ENDLIST', base),
  ).toBeUndefined()
  expect(checkPlaylist(vod + 'segment.ts', base)).toBe('seek')
})
it.each([
  master + 'http://localhost/list.m3u8',
  vod + 'https://127.0.0.1/x\n#EXT-X-ENDLIST',
  master + '//other.example/low.m3u8',
  master + '#EXT-X-MEDIA:TYPE=AUDIO,URI="http://192.168.1.2/audio.m3u8"',
  master + '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
  master + '  #EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="key.bin"',
  master + '#EXTINF:10,\nsegment.ts',
  master + 'segment.ts?token=private',
  master + 'segment.ts?sign=private&expires=123',
  master + '202612210930/0123456789abcdef0123456789abcdef/clip.ts',
  master + '#EXT-X-CONTENT-STEERING:SERVER-URI="redirect"',
])('拒绝不安全或受保护的播放列表', text => {
  expect(checkPlaylist(text, base)).toBe('playlist')
})
