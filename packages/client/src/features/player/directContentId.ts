import {
  MediaError,
  publicRequestOptions,
  responseFailure,
} from './publicRequest'
import { createSHA256 } from 'hash-wasm'
import { publicMediaUrl } from '@local-party/shared/videoLinks'
import type { PlaylistFiles } from './hlsPlayback'
import { boundedBytes } from './mediaResponse'

// An address and a duration do not identify the bytes behind them. Record a
// strong validator, or read a small resource in full. Never scan a long film.
const MiB = 1024 * 1024
const byteBudget = 4 * MiB
const resourceBudget = 32
const concurrency = 6
const encoder = new TextEncoder()
const unverified = new Error('Insufficient version evidence')
async function digest(bytes: Uint8Array<ArrayBuffer>) {
  // LAN HTTP rooms lack SubtleCrypto. Use the existing local-file hasher there.
  if (!globalThis.crypto?.subtle) {
    const hash = await createSHA256()
    hash.update(bytes)
    return hash.digest()
  }
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), n =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}

export type FileProof = { bytes: Blob } | { etag: string }
// An entry without a proof is a declared segment of a sampled VOD.
// A URL absent from the map must never be loaded.
export type PlaybackFiles = ReadonlyMap<string, FileProof | undefined>
export type Edition = { id: string; files: PlaybackFiles }

// Start the next file as soon as a slot frees up. read() registers each URL
// before awaiting the network, so the digest stays in playlist order.
async function parallel<T, R>(items: T[], read: (item: T) => Promise<R>) {
  const results: R[] = []
  const queue = items.entries()
  async function worker() {
    for (const [i, item] of queue) results[i] = await read(item)
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, worker),
  )
  return results
}

function strongETag(response: Response) {
  const tag = response.headers.get('etag')
  return tag && /^"[^"\s]{1,512}"$/.test(tag) ? tag : undefined
}

export async function readEdition(
  raw: string,
  signal: AbortSignal,
  required = false,
): Promise<Edition | undefined> {
  const base = publicMediaUrl(raw)
  if (!base) return
  const hls = /\.m3u8$/i.test(base.pathname)
  const { origin, href } = base
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  // HLS reads the playlist chain before the first segment can even start.
  // Keep the extra time within the host's existing 25-second probe deadline.
  const timer = setTimeout(abort, hls ? 6000 : 4000)
  const files = new Map<string, FileProof | undefined>()
  const budget = { remaining: byteBudget }
  const readings = new Map<string, string>()
  let exposesTags = false
  async function read(url: URL, mode: number | 'playlist' | 'validator') {
    if (url.origin !== origin || !publicMediaUrl(url.href)) throw unverified
    if (readings.has(url.href)) throw unverified
    if (readings.size >= resourceBudget) throw unverified
    readings.set(url.href, '')
    // A one-byte response can carry a strong validator for the whole
    // representation. Never hash that byte or use it for playback.
    let range = mode === 'validator'
    const request = (partial: boolean) =>
      fetch(url, {
        ...publicRequestOptions(url),
        cache: 'no-store',
        signal: controller.signal,
        ...(partial && { headers: { Range: 'bytes=0-0' } }),
      })
    let response = await request(range)
    if (
      range &&
      (response.status === 416 ||
        (response.status === 206 && !strongETag(response)))
    ) {
      void response.body?.cancel().catch(() => {})
      range = false
      response = await request(false)
    }
    if (!response.ok) throw new MediaError(responseFailure(response.status))
    const etag = strongETag(response)
    if (!response.body) throw unverified
    if (response.status !== 200 && !(range && response.status === 206 && etag))
      throw unverified
    if (url.href === href && mode === 'playlist') exposesTags = !!etag
    const length = Number(response.headers.get('content-length'))
    if (
      mode !== 'playlist' &&
      etag &&
      (mode === 'validator' || !(length > 0 && length <= mode))
    ) {
      void response.body.cancel().catch(() => {})
      readings.set(url.href, 'etag ' + etag)
      files.set(url.href, { etag })
      return
    }
    // When a medium MP4 has no exposed validator, keep the entire file
    // for the probe and playback. Never treat partial bytes as a proof.
    if (!hls && length > byteBudget && length <= 32 * MiB)
      budget.remaining = length
    const bytes = await boundedBytes(response, budget)
    if (!bytes || (!hls && length > byteBudget && bytes.length !== length))
      throw unverified
    readings.set(url.href, await digest(bytes))
    const type = response.headers.get('content-type') || 'video/mp4'
    files.set(url.href, { bytes: new Blob([bytes], { type }) })
    return bytes
  }

  async function playlist(url: string) {
    const bytes = await read(new URL(url), 'playlist')
    if (!bytes) throw unverified
    const text = new TextDecoder().decode(bytes)
    const { checkPlaylist } = await import('./hlsPlayback')
    const children: PlaylistFiles = {
      variants: new Map(),
      init: new Set(),
      segments: new Set(),
    }
    const failure = checkPlaylist(text, url, children)
    if (failure) throw new MediaError(failure)
    // ENDLIST is mandatory in checkPlaylist. PLAYLIST-TYPE is optional.
    const type = /^#EXT-X-PLAYLIST-TYPE:(.*)$/m.exec(text)?.[1]?.trim()
    const vod =
      (!type || type === 'VOD') &&
      (text.match(/^#EXTINF:/gm)?.length ?? 0) >= children.segments.size
    return { ...children, vod }
  }

  async function readHls(url: string) {
    const root = await playlist(url)
    const variants = [...root.variants]
    if (variants.length >= resourceBudget) throw unverified
    const lists = variants.length
      ? await parallel(variants, ([url]) => playlist(url))
      : [root]
    const lowest = Math.min(...[...root.variants.values()].filter(Boolean))
    const samples = new Set<string>()
    const media = new Set<string>()
    for (const [i, list] of lists.entries()) {
      if (list.variants.size || !list.segments.size) throw unverified
      for (const init of list.init) {
        media.add(init)
        samples.add(init)
      }
      for (const segment of list.segments) media.add(segment)
      const rate = variants[i]?.[1]
      if (rate && rate !== lowest) continue
      // Include the startup rendition and separate audio. These fragments
      // also cover the probe positions for equally spaced segments.
      const parts = [...list.segments]
      samples.add(parts[0]!)
      samples.add(parts[Math.floor(parts.length * 0.65)]!)
      samples.add(parts[parts.length - 1]!)
    }
    const sampled = media.size + readings.size > resourceBudget
    if (sampled && !lists.every(list => list.vod)) throw unverified
    // Long VOD can have several MiB per sampled fragment.
    if (sampled) budget.remaining += 4 * MiB
    const selected = sampled ? samples : media
    if (selected.size + readings.size > resourceBudget) throw unverified
    for (const url of media) {
      if (readings.has(url)) throw unverified
      files.set(url, undefined)
    }
    // Choose bytes vs ETag independently of the network completion order.
    const mode =
      exposesTags && selected.size > concurrency
        ? 'validator'
        : budget.remaining / selected.size
    await parallel([...selected], url => read(new URL(url), mode))
  }

  try {
    signal.throwIfAborted()
    if (hls) await readHls(base.href)
    else await read(base, byteBudget)
    return {
      id: await digest(encoder.encode(JSON.stringify([...readings]))),
      files,
    }
  } catch (error) {
    // An unavailable proof needs reselection. A failed request for an
    // existing proof can be retried by just this member.
    if (
      error === unverified ||
      (!required && !signal.aborted && controller.signal.aborted)
    )
      return undefined
    throw error
  } finally {
    abort()
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

export async function verifiedFiles(
  raw: string,
  id: string,
  signal: AbortSignal,
) {
  const edition = await readEdition(raw, signal, true)
  if (!edition) throw new MediaError('unverified')
  if (edition.id !== id) throw new MediaError('removed')
  return edition.files
}
