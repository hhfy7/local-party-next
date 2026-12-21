import { readFileSync } from 'node:fs'
import { expect, type Page, type Route } from '@playwright/test'

export const publicVideos = [
  ['MP4', 'https://media.w3.org/2010/05/sintel/trailer.mp4'],
  ['HLS 主清单', 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'],
  [
    'HLS 媒体清单',
    'https://test-streams.mux.dev/x36xhzz/url_2/193039199_mp4_h264_aac_ld_7.m3u8',
  ],
] as const

function sample(page: Page) {
  return page.locator('video').evaluate((v: HTMLVideoElement) => ({
    time: v.currentTime,
    duration: v.duration,
    paused: v.paused,
    seeking: v.seeking,
    rate: v.playbackRate,
    width: v.videoWidth,
    height: v.videoHeight,
    frames: v.getVideoPlaybackQuality().totalVideoFrames,
    ready: v.readyState,
    audio:
      (v as HTMLVideoElement & { webkitAudioDecodedByteCount?: number })
        .webkitAudioDecodedByteCount ?? 0,
    buffered: Array.from({ length: v.buffered.length }, (_, i) => [
      v.buffered.start(i),
      v.buffered.end(i),
    ]),
  }))
}

export async function observeHostPlayback(host: Page) {
  const observation = await host
    .locator('video')
    .evaluateHandle((video: HTMLVideoElement) => {
      const events: string[] = []
      const listeners = new AbortController()
      for (const type of ['pause', 'emptied', 'seeking'])
        video.addEventListener(type, () => events.push(type), {
          signal: listeners.signal,
        })
      return {
        video,
        listeners,
        events,
        paused: video.paused,
        time: video.currentTime,
        frames: video.getVideoPlaybackQuality().totalVideoFrames,
      }
    })
  return async () => {
    try {
      const result = await observation.evaluate(
        ({ video, listeners, events, paused, time, frames }) => {
          listeners.abort()
          return {
            same:
              document.querySelector('video') === video &&
              video.paused === paused,
            advancing:
              video.currentTime > time &&
              video.getVideoPlaybackQuality().totalVideoFrames > frames,
            paused,
            events,
          }
        },
      )
      expect(result.same).toBe(true)
      expect(result.events).toEqual([])
      if (!result.paused) expect(result.advancing).toBe(true)
    } finally {
      await observation.dispose()
    }
  }
}

// Sample the two actual decoders. Playback badges change when a room starts.
export async function stablePlaybackGap(
  host: Page,
  member: Page,
  after: number,
) {
  let previous = await Promise.all([sample(host), sample(member)])
  const gaps: number[] = []
  await expect
    .poll(
      async () => {
        const [a, b] = await Promise.all([sample(host), sample(member)])
        const diff = Math.abs(a.time - b.time)
        if (
          [a, b].every(
            (v, i) =>
              !v.paused &&
              !v.seeking &&
              v.width > 0 &&
              v.ready >= 3 &&
              v.time > after &&
              Math.abs(v.rate - 1) < 0.08 &&
              v.time > previous[i]!.time &&
              v.frames > previous[i]!.frames,
          ) &&
          diff < 0.5
        )
          gaps.push(diff)
        else gaps.length = 0
        previous = [a, b]
        return gaps.length
      },
      { intervals: [250], timeout: 20000 },
    )
    .toBeGreaterThanOrEqual(3)
  return Math.round(Math.max(...gaps) * 1000)
}

// Read the two decoders, independently of readiness reported by the socket.
export async function verifyPublicPlayback(
  host: Page,
  member: Page,
  started = performance.now(),
) {
  await expect(host.getByText('2/2 可播放')).toBeVisible({ timeout: 30000 })
  const pair = () => Promise.all([sample(host), sample(member)])
  const initial = await pair()
  const firstFrameMs = Math.round(performance.now() - started)
  expect(
    initial.every(
      v =>
        v.paused &&
        v.width > 0 &&
        v.height > 0 &&
        v.duration > 0 &&
        v.time < 0.5,
    ),
  ).toBe(true)
  const hostVideo = host.locator('video')
  const guestVideo = member.locator('video')
  await host
    .getByLabel('选择字幕文件')
    .setInputFiles('e2e/test-assets/test.srt')
  await expect(member.locator('video track')).toHaveCount(1)
  const control = (page: Page, name: string) =>
    page.getByRole('button', { name, exact: true }).click()
  const play = () => control(host, '播放')
  const pause = () => control(host, '暂停')
  await play()
  await expect
    .poll(
      async () =>
        (await pair()).every(
          v => !v.paused && v.time > 0.5 && v.frames > 0 && v.audio > 0,
        ),
      { timeout: 20000 },
    )
    .toBe(true)
  await pause()
  await expect(guestVideo).toHaveJSProperty('paused', true)
  await hostVideo.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 2
  })
  for (const video of [hostVideo, guestVideo]) {
    await expect
      .poll(() =>
        video.evaluate(
          (v: HTMLVideoElement) =>
            (
              v.querySelector<HTMLTrackElement>('track[label="test.srt"]')
                ?.track.activeCues?.[0] as VTTCue | undefined
            )?.text,
        ),
      )
      .toBe('Hello World\n你好，世界')
  }
  const results = []
  for (const fraction of [0.75, 0.2]) {
    const target = initial[0]!.duration * fraction
    const outside = (await pair()).every(
      v => !v.buffered.some(([a, b]) => a! <= target && b! > target),
    )
    const start = performance.now()
    await hostVideo.evaluate((v: HTMLVideoElement, t) => {
      v.currentTime = t
    }, target)
    await expect
      .poll(
        async () =>
          (await pair()).every(
            v =>
              !v.seeking &&
              v.ready >= 2 &&
              Math.abs(v.time - target) < 0.5 &&
              v.paused,
          ),
        { timeout: 30000 },
      )
      .toBe(true)
    results.push({
      fraction,
      outside,
      ms: Math.round(performance.now() - start),
    })
  }
  await hostVideo.evaluate((v: HTMLVideoElement) => {
    v.playbackRate = 1.5
  })
  await play()
  await expect
    .poll(
      async () =>
        (await pair()).every(
          v =>
            !v.paused &&
            v.time > v.duration * 0.2 + 0.5 &&
            Math.abs(v.rate - 1.5) < 0.08,
        ),
      { timeout: 30000, message: '两端应完成跳转并以 1.5 倍速续播' },
    )
    .toBe(true)
  await control(member, '暂停')
  await expect(member.getByText(/临时暂停 ·/)).toBeVisible()
  await hostVideo.evaluate((v: HTMLVideoElement) => {
    v.currentTime = v.duration * 0.4
  })
  await expect
    .poll(
      async () => {
        const v = await sample(member)
        return (
          v.paused &&
          !v.seeking &&
          v.ready >= 2 &&
          Math.abs(v.time - v.duration * 0.4) < 0.5
        )
      },
      { timeout: 30000, message: '临时暂停的成员应能看到新位置的画面' },
    )
    .toBe(true)
  await control(member, '播放')
  await hostVideo.evaluate((v: HTMLVideoElement) => {
    v.playbackRate = 1
  })
  return {
    firstFrameMs,
    duration: initial[0]!.duration,
    widths: initial.map(v => v.width),
    seeks: results,
    maxGapMs: await stablePlaybackGap(
      host,
      member,
      initial[0]!.duration * 0.4 + 1,
    ),
  }
}

export async function publicMediaFixture(page: Page) {
  let requests = 0
  async function file(route: Route, name: string, type: string) {
    requests++
    await serveVersion(
      route,
      readFileSync('e2e/test-assets/' + name),
      undefined,
      type,
    )
  }
  await page.route('https://media.w3.org/**/*.mp4', r =>
    file(r, 'portrait.mp4', 'video/mp4'),
  )
  await page.route('https://test-streams.mux.dev/**/segments.bin', r =>
    file(r, 'segments.bin', 'video/mp2t'),
  )
  await page.route('https://test-streams.mux.dev/**/*.m3u8', r => {
    requests++
    return r.fulfill({
      contentType: 'application/vnd.apple.mpegurl',
      headers: { 'access-control-allow-origin': '*' },
      body: r.request().url().endsWith('/x36xhzz.m3u8')
        ? '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=160000\nsample.m3u8\n'
        : readFileSync('e2e/test-assets/sample.m3u8'),
    })
  })
  return () => requests
}

// Expose a strong validator so the unchanged-file case is independently
// verifiable. Both responses have the same duration, dimensions and URL.
export function serveVersion(
  route: Route,
  bytes: Buffer,
  version: string | undefined,
  contentType = 'video/mp4',
) {
  const request = route.request()
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers().range ?? '')
  const start = Number(range?.[1] || 0)
  const end = Math.min(Number(range?.[2] || bytes.length - 1), bytes.length - 1)
  return route.fulfill({
    status: range ? 206 : 200,
    contentType,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'ETag, Content-Range',
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'content-length': String(end - start + 1),
      ...(version && { etag: '"' + version + '"' }),
      ...(range && {
        'content-range': 'bytes ' + start + '-' + end + '/' + bytes.length,
      }),
    },
    body:
      request.method() === 'HEAD'
        ? Buffer.alloc(0)
        : bytes.subarray(start, end + 1),
  })
}
