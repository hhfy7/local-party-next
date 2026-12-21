import { browserMediaFile, needsBrowserFile } from './browserMediaFile'
import {
  decodeFailure,
  loadFailure,
  publicMediaUrl,
  seekFailure,
  versionFailure,
  versionUnverified,
} from '@local-party/shared/videoLinks'
import { hasDecodedFrame } from './localMedia'
import { verifiedFiles } from './directContentId'

const sessions = new WeakMap<HTMLVideoElement, { dispose?: () => void }>()
export const hasManagedMedia = (video: HTMLVideoElement) => sessions.has(video)
export function releaseManagedMedia(video: HTMLVideoElement) {
  const session = sessions.get(video)
  sessions.delete(video)
  session?.dispose?.()
}
export function attachHls(
  video: HTMLVideoElement,
  url: string,
  contentId?: string,
) {
  releaseManagedMedia(video)
  const controller = new AbortController()
  const session: { dispose?: () => void } = {
    dispose: () => controller.abort(),
  }
  sessions.set(video, session)
  const fail = (reason: string) => {
    if (sessions.get(video) !== session) return
    video.dispatchEvent(new CustomEvent('error', { detail: reason }))
  }
  void import('./hlsPlayback')
    .then(async ({ playHls }) => {
      const files = contentId
        ? await verifiedFiles(url, contentId, controller.signal)
        : undefined
      if (sessions.get(video) !== session) return
      const close = playHls(video, url, fail, files)
      if (close) session.dispose = close
    })
    .catch(error => fail(playbackFailure(error)))
}

function playbackFailure(error: unknown) {
  return error instanceof Error &&
    [versionFailure, versionUnverified, decodeFailure].includes(error.message)
    ? error.message
    : loadFailure
}

export function attachBrowserFile(
  video: HTMLVideoElement,
  url: string,
  contentId?: string,
) {
  releaseManagedMedia(video)
  const controller = new AbortController()
  sessions.set(video, { dispose: () => controller.abort() })
  const load = async () => {
    const files = contentId
      ? await verifiedFiles(url, contentId, controller.signal)
      : undefined
    const proof = files?.get(url)
    if (files && !proof) throw new Error(versionUnverified)
    return browserMediaFile(url, controller.signal, proof)
  }
  void load()
    .then(src => {
      if (controller.signal.aborted) return
      video.src = src
      video.load()
    })
    .catch(error => {
      if (!controller.signal.aborted)
        video.dispatchEvent(
          new CustomEvent('error', {
            detail: playbackFailure(error),
          }),
        )
    })
}

// Probe only on the host's explicit confirmation. Seek an offscreen muted
// element so errors cannot stop the current film or send playback commands.
export async function probePublicVideo(
  url: string,
  signal: AbortSignal,
  timeout: number,
  contentId?: string,
) {
  if (!publicMediaUrl(url)) throw new Error(loadFailure)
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
      const fail = (reason: string) => reject(new Error(reason))
      let target: number | undefined
      const check = () => {
        if (video.duration === Infinity) return fail(seekFailure)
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
          else fail(seekFailure)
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
              ? String(event.detail)
              : video.error?.code === 3
                ? decodeFailure
                : loadFailure,
          ),
        options,
      )
      signal.addEventListener('abort', () => reject(signal.reason), options)
      timer = setTimeout(
        () =>
          fail(
            hasDecodedFrame(video) && target === undefined
              ? seekFailure
              : loadFailure,
          ),
        timeout,
      )
      if (/\.m3u8$/i.test(url)) attachHls(video, url, contentId)
      else if (contentId || needsBrowserFile(url))
        attachBrowserFile(video, url, contentId)
      else {
        video.src = url
        video.load()
      }
    })
  } finally {
    clearTimeout(timer)
    listeners.abort()
    releaseManagedMedia(video)
    video.removeAttribute('src')
    video.load()
  }
}
