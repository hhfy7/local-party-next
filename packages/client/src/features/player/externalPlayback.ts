import type { StreamAddress } from '@local-party/shared'
import { browserMediaFile } from './browserMediaFile'
import { MediaError, type MediaFailure } from './publicRequest'
import { publicMediaUrl } from '@local-party/shared/videoLinks'
import { hasDecodedFrame } from './localMedia'
import { verifiedFiles, type PlaybackFiles } from './directContentId'

type Session = { dispose: () => void; resume?: () => void }
const sessions = new WeakMap<HTMLVideoElement, Session>()
// The host can reuse the exact bytes from confirmation for this publication.
// A new stream object (including every retry) must verify its own response.
export const confirmedFiles = new WeakMap<StreamAddress, PlaybackFiles>()

export function resumeMedia(video: HTMLVideoElement) {
  const session = sessions.get(video)
  if (!session) video.load()
  else session.resume?.()
}

export function releaseManagedMedia(video: HTMLVideoElement) {
  sessions.get(video)?.dispose()
  sessions.delete(video)
}

export function attachDirectMedia(
  video: HTMLVideoElement,
  stream: StreamAddress,
  files = confirmedFiles.get(stream),
) {
  releaseManagedMedia(video)
  const controller = new AbortController()
  const { signal } = controller
  const session: Session = { dispose: () => controller.abort() }
  sessions.set(video, session)
  const fail = (detail: MediaFailure) => {
    if (!signal.aborted)
      video.dispatchEvent(new CustomEvent('error', { detail }))
  }
  async function load() {
    const { url, contentId } = stream
    const target = publicMediaUrl(url)
    if (!target) return fail('load')
    const checked =
      files ??
      (contentId ? await verifiedFiles(url, contentId, signal) : undefined)
    if (signal.aborted) return
    if (/\.m3u8$/i.test(target.pathname)) {
      const { playHls } = await import('./hlsPlayback')
      if (signal.aborted) return
      const player = playHls(video, url, fail, checked)
      if (player) {
        session.resume = player.resume
        signal.addEventListener('abort', player.dispose, { once: true })
      }
      return
    }
    const proof = checked?.get(url)
    if (checked && !proof) return fail('unverified')
    const src = await browserMediaFile(url, signal, proof)
    if (signal.aborted) return
    session.resume = () => {
      if (video.networkState !== HTMLMediaElement.NETWORK_LOADING) video.load()
    }
    video.src = src
    video.load()
  }
  // A React mount can be retired immediately. Let cleanup cancel it
  // before the first request observes a possibly mutable URL.
  const start = setTimeout(() => {
    void load().catch(error =>
      fail(error instanceof MediaError ? error.reason : 'load'),
    )
  }, 0)
  signal.addEventListener('abort', () => clearTimeout(start), { once: true })
}

// Probe only on the host's explicit confirmation. Seek an offscreen muted
// element so errors cannot stop the current film or send playback commands.
export async function probePublicVideo(
  url: string,
  signal: AbortSignal,
  timeout: number,
  files?: PlaybackFiles,
) {
  if (!publicMediaUrl(url)) throw new MediaError('load')
  signal.throwIfAborted()
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<number>((resolve, reject) => {
      const fail = (reason: MediaFailure) => reject(new MediaError(reason))
      let target: number | undefined
      const check = () => {
        if (video.duration === Infinity) return fail('seek')
        if (
          !hasDecodedFrame(video) ||
          !Number.isFinite(video.duration) ||
          video.duration <= 0 ||
          target !== undefined
        )
          return
        const point = video.duration * 0.65
        for (let i = 0; i < video.seekable.length; i++) {
          if (
            video.seekable.start(i) <= point &&
            point <= video.seekable.end(i)
          ) {
            target = point
            video.currentTime = point
            break
          }
        }
      }
      video.addEventListener(
        'seeked',
        () => {
          if (target === undefined) return
          if (
            hasDecodedFrame(video) &&
            Math.abs(video.currentTime - target) < 0.5
          )
            resolve(video.duration)
          else fail('seek')
        },
        options,
      )
      for (const event of [
        'loadeddata',
        'canplay',
        'durationchange',
        'resize',
        'progress',
      ])
        video.addEventListener(event, check, options)
      video.addEventListener(
        'error',
        event =>
          fail(
            event instanceof CustomEvent
              ? event.detail
              : video.error?.code === 3
                ? 'decode'
                : 'load',
          ),
        options,
      )
      signal.addEventListener('abort', () => reject(signal.reason), options)
      timer = setTimeout(
        () =>
          fail(
            hasDecodedFrame(video) && target === undefined ? 'seek' : 'load',
          ),
        timeout,
      )
      attachDirectMedia(video, { url, version: 1 }, files)
    })
  } finally {
    clearTimeout(timer)
    listeners.abort()
    releaseManagedMedia(video)
    video.removeAttribute('src')
    video.load()
  }
}
