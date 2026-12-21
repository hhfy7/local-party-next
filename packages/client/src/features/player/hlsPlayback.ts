import type { PlaybackFiles } from './directContentId'
import { browserMediaFile } from './browserMediaFile'
import {
  MediaError,
  type MediaFailure,
  publicRequestOptions,
  responseFailure,
} from './publicRequest'
import Hls, {
  FetchLoader,
  type LoaderConfiguration,
  type LoaderContext,
  type LoaderCallbacks,
} from 'hls.js'
import { parsedUrl, publicMediaUrl } from '@local-party/shared/videoLinks'

export interface PlaylistFiles {
  // Advertised bandwidth, or zero for tracks such as separate audio.
  variants: Map<string, number>
  init: Set<string>
  segments: Set<string>
}

// Apply this policy to every playlist before hls.js can schedule a nested
// request. fetchSetup also checks the actual URL for every resource.
export function checkPlaylist(
  text: string,
  base: string,
  files?: PlaylistFiles,
) {
  if (text.length > 2_000_000) return 'playlist'
  const lines = text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
  if (lines[0] !== '#EXTM3U') return 'playlist'
  const master = lines.some(line => line.startsWith('#EXT-X-STREAM-INF:'))
  if (!master && !lines.includes('#EXT-X-ENDLIST')) return 'seek'
  const origin = new URL(base).origin
  const allowed = (raw: string, kind?: keyof PlaylistFiles, rate = 0) => {
    const url = parsedUrl(raw, base)
    if (!url || url.origin !== origin || !publicMediaUrl(url.href)) return false
    if (files) {
      if (!kind || raw.includes('{$')) return false
      if (kind === 'variants') files.variants.set(url.href, rate)
      else files[kind].add(url.href)
    }
    return true
  }
  let bandwidth = 0
  for (const line of lines) {
    if (
      /^#EXT-X-(?:KEY|SESSION-KEY|DEFINE|DATERANGE|CONTENT-STEERING|SESSION-DATA):/.test(
        line,
      )
    )
      return 'playlist'
    if (master && line.startsWith('#EXTINF:')) return 'playlist'
    if (line.startsWith('#EXT-X-STREAM-INF:'))
      bandwidth = Number(/[:,]BANDWIDTH=(\d+)/.exec(line)?.[1]) || 0
    if (!line.startsWith('#')) {
      if (!allowed(line, master ? 'variants' : 'segments', bandwidth))
        return 'playlist'
      bandwidth = 0
    }
    for (const [, uri] of line.matchAll(/\bURI="([^"]+)"/g)) {
      const kind = /^#EXT-X-(MEDIA|I-FRAME-STREAM-INF|IMAGE-STREAM-INF):/.test(
        line,
      )
        ? 'variants'
        : line.startsWith('#EXT-X-MAP:')
          ? 'init'
          : undefined
      if (!uri || !allowed(uri, kind)) return 'playlist'
    }
  }
  return undefined
}

export function playHls(
  video: HTMLVideoElement,
  url: string,
  fail: (message: MediaFailure) => void,
  files?: PlaybackFiles,
) {
  if (!Hls.isSupported()) {
    fail('capability')
    return
  }
  // Report a fatal resource failure only once, even during parallel loads.
  let stopped = false
  function stop(message: MediaFailure) {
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
          if (error.code === 428) return stop('unverified')
          if (error.code === 412) return stop('removed')
          const failure = responseFailure(error.code)
          if (failure !== 'load') return stop(failure)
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
    // Use the smallest rendition for the first fragment only. ABR takes
    // over once a frame is available, including after a seek.
    startLevel: 0,
    capLevelToPlayerSize: true,
    enableWebVTT: false,
    enableIMSC1: false,
    fetchSetup: async (context, init) => {
      const target = publicMediaUrl(context.url)
      if (!target || target.origin !== origin) throw new MediaError('load')
      const proof = files?.get(target.href)
      if (files && !files.has(target.href)) {
        stop('removed')
        throw new MediaError('removed')
      }
      const options = publicRequestOptions(target)
      if (proof || options.targetAddressSpace) {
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
        const local = await browserMediaFile(target.href, signal, proof).catch(
          error => {
            if (
              !signal.aborted &&
              error instanceof MediaError &&
              error.reason === 'capability'
            )
              stop('capability')
            throw error
          },
        )
        return new Request(new URL(local, location.origin), init)
      }
      return new Request(target, { ...init, ...options })
    },
  })
  hls.on(Hls.Events.ERROR, (_, error) => {
    if (!error.fatal) return
    const incompatible =
      error.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR ||
      error.details === Hls.ErrorDetails.BUFFER_ADD_CODEC_ERROR ||
      error.details === Hls.ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR
    stop(incompatible ? 'decode' : 'load')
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
  // The detached seek probe has no dimensions. A cached first fragment
  // would otherwise look like unlimited bandwidth and trigger an HD fetch.
  if (!video.isConnected) hls.autoLevelCapping = 0
  return {
    resume: seek,
    dispose: () => {
      stopped = true
      for (const context of tickets.keys()) releaseTicket(context)
      video.removeEventListener('seeking', seek)
      hls.destroy()
    },
  }
}
