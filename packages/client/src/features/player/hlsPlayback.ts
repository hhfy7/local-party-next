import type { VerifiedFiles } from './directContentId'
import { browserMediaFile } from './browserMediaFile'
import { nativeMediaHost } from '@local-party/shared/videoLinks'
import Hls, {
  FetchLoader,
  type LoaderConfiguration,
  type LoaderContext,
  type LoaderCallbacks,
} from 'hls.js'
import {
  decodeFailure,
  loadFailure,
  parsedUrl,
  publicMediaUrl,
  seekFailure,
  versionFailure,
  versionUnverified,
} from '@local-party/shared/videoLinks'

// Apply this policy to every playlist before hls.js can schedule a nested
// request. fetchSetup also checks the actual URL for every resource.
export function checkPlaylist(
  text: string,
  base: string,
  dependencies?: Map<string, 'playlist' | 'media'>,
) {
  if (text.length > 2_000_000) return loadFailure
  const lines = text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
  if (lines[0] !== '#EXTM3U') return loadFailure
  const master = lines.some(line => line.startsWith('#EXT-X-STREAM-INF:'))
  if (!master && !lines.includes('#EXT-X-ENDLIST')) return seekFailure
  const origin = new URL(base).origin
  const allowed = (raw: string, kind?: 'playlist' | 'media') => {
    const url = parsedUrl(raw, base)
    if (!url || url.origin !== origin || !publicMediaUrl(url.href)) return false
    if (dependencies) {
      if (
        !kind ||
        raw.includes('{$') ||
        (dependencies.has(url.href) && dependencies.get(url.href) !== kind)
      )
        return false
      dependencies.set(url.href, kind)
    }
    return true
  }
  for (const line of lines) {
    if (
      /^#EXT-X-(?:KEY|SESSION-KEY|DEFINE|DATERANGE|CONTENT-STEERING|SESSION-DATA):/.test(
        line,
      )
    )
      return loadFailure
    if (master && line.startsWith('#EXTINF:')) return loadFailure
    if (!line.startsWith('#') && !allowed(line, master ? 'playlist' : 'media'))
      return loadFailure
    for (const [, uri] of line.matchAll(/\bURI="([^"]+)"/g)) {
      const kind = /^#EXT-X-(MEDIA|I-FRAME-STREAM-INF|IMAGE-STREAM-INF):/.test(
        line,
      )
        ? 'playlist'
        : line.startsWith('#EXT-X-MAP:')
          ? 'media'
          : undefined
      if (!uri || !allowed(uri, kind)) return loadFailure
    }
  }
  return undefined
}

export function playHls(
  video: HTMLVideoElement,
  url: string,
  fail: (message: string) => void,
  files?: VerifiedFiles,
) {
  if (!Hls.isSupported()) {
    fail(decodeFailure)
    return
  }
  // All renditions share this origin. A denied or removed resource requires
  // the room's address recovery before this player can make progress.
  let stopped = false
  function stop(message: string) {
    if (stopped) return
    stopped = true
    hls.stopLoad()
    fail(message)
  }
  const tickets = new Map<LoaderContext, AbortController>()
  function releaseTicket(context: LoaderContext) {
    tickets.get(context)?.abort()
    tickets.delete(context)
  }
  class VodLoader extends FetchLoader {
    override load(
      context: LoaderContext,
      config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>,
    ) {
      super.load(context, config, {
        ...callbacks,
        onError: (error, ctx, details, stats) => {
          releaseTicket(ctx)
          if (error.code === 428) return stop(versionUnverified)
          if (error.code === 412) return stop(versionFailure)
          if ([401, 403, 404, 410].includes(error.code))
            return stop(loadFailure)
          callbacks.onError(error, ctx, details, stats)
        },
        onSuccess: (response, stats, ctx, details) => {
          if (tickets.has(ctx)) {
            // Resolve child playlists relative to the real manifest, not its local ticket.
            response.url = ctx.url
            releaseTicket(ctx)
          }
          if (typeof response.data === 'string') {
            const reason = checkPlaylist(response.data, ctx.url)
            if (reason) {
              stop(reason)
              return
            }
          }
          callbacks.onSuccess(response, stats, ctx, details)
        },
      })
    }
  }
  const origin = new URL(url).origin
  const hls = new Hls({
    loader: VodLoader,
    enableWebVTT: false,
    enableIMSC1: false,
    fetchSetup: async (context, init) => {
      const target = publicMediaUrl(context.url)
      if (!target || target.origin !== origin) throw new Error(loadFailure)
      const proof = files?.get(target.href)
      if (files && !proof) throw new Error(versionFailure)
      if (proof && proof !== 'immutable' && 'generation' in proof)
        target.searchParams.set('generation', proof.generation)
      if (
        (proof && proof !== 'immutable' && !('generation' in proof)) ||
        !nativeMediaHost(target.hostname)
      ) {
        releaseTicket(context)
        const ticket = new AbortController()
        tickets.set(context, ticket)
        const signal = init.signal
          ? AbortSignal.any([init.signal, ticket.signal])
          : ticket.signal
        signal.addEventListener(
          'abort',
          () => {
            if (tickets.get(context) === ticket) tickets.delete(context)
          },
          { once: true },
        )
        const local = await browserMediaFile(target.href, signal, proof)
        return new Request(new URL(local, location.origin), init)
      }
      return new Request(target, {
        ...init,
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      })
    },
  })
  hls.on(Hls.Events.ERROR, (_, error) => {
    if (!error.fatal) return
    const incompatible =
      error.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR ||
      error.details === Hls.ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR
    stop(incompatible ? decodeFailure : loadFailure)
  })
  // A paused follower can seek while the first rendition is still filling
  // its initial buffer. Start fetching at the requested position explicitly.
  const seek = () => {
    if (stopped || !video.paused || !hls.levels.length) return
    const target = video.currentTime
    for (let i = 0; i < video.buffered.length; i++)
      if (video.buffered.start(i) <= target && target < video.buffered.end(i))
        return
    hls.startLoad(target, true)
  }
  video.addEventListener('seeking', seek)
  hls.attachMedia(video)
  hls.loadSource(url)
  return () => {
    stopped = true
    for (const context of tickets.keys()) releaseTicket(context)
    video.removeEventListener('seeking', seek)
    hls.destroy()
  }
}
