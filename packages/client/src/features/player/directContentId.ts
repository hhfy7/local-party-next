import { MediaError, publicRequestOptions } from './publicRequest'
import { createSHA256 } from 'hash-wasm'
import { publicMediaUrl } from '@local-party/shared/videoLinks'
import type { PlaylistFiles } from './hlsPlayback'
import { boundedBytes } from './mediaResponse'

// An address and a duration do not identify the bytes behind them. Record a
// strong validator, or read a small resource in full. Never scan a long film.
const byteBudget = 4 * 1024 * 1024
const resourceBudget = 32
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

// Limit concurrent work. Promise.all preserves playlist order even when a
// different CDN response wins the race on each device.
async function batches<T, R>(items: T[], read: (item: T) => Promise<R>) {
  const results: R[] = []
  for (let i = 0; i < items.length; i += 6)
    results.push(...(await Promise.all(items.slice(i, i + 6).map(read))))
  return results
}

export async function readEdition(
  raw: string,
  signal: AbortSignal,
  required = false,
): Promise<Edition | undefined> {
  const base = publicMediaUrl(raw)
  if (!base) return
  const origin = base.origin
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, 4000)
  const files = new Map<string, FileProof | undefined>()
  const budget = { remaining: byteBudget }
  const readings = new Map<string, string>()
  async function read(url: URL, playlist: boolean, inlineLimit = byteBudget) {
    if (url.origin !== origin || !publicMediaUrl(url.href)) throw unverified
    if (readings.has(url.href)) throw unverified
    if (readings.size >= resourceBudget) throw unverified
    readings.set(url.href, '')
    const response = await fetch(url, {
      ...publicRequestOptions(url),
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) throw new MediaError('load')
    // An unsolicited partial response cannot attest to the entire file.
    if (response.status !== 200 || !response.body) throw unverified
    const tag = response.headers.get('etag')
    const etag = tag && /^"[^"\s]{1,512}"$/.test(tag) ? tag : undefined
    const length = Number(response.headers.get('content-length'))
    if (!playlist && etag && !(length > 0 && length <= inlineLimit)) {
      void response.body.cancel().catch(() => {})
      readings.set(url.href, 'etag ' + etag)
      files.set(url.href, { etag })
      return
    }
    const bytes = await boundedBytes(response, budget)
    if (!bytes) throw unverified
    readings.set(url.href, await digest(bytes))
    const type = response.headers.get('content-type') || 'video/mp4'
    files.set(url.href, { bytes: new Blob([bytes], { type }) })
    return bytes
  }

  async function playlist(url: string) {
    const bytes = await read(new URL(url), true)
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
      ? await batches(variants, ([url]) => playlist(url))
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
    const selected = sampled ? samples : media
    if (selected.size + readings.size > resourceBudget) throw unverified
    for (const url of media) {
      if (readings.has(url)) throw unverified
      files.set(url, undefined)
    }
    // Choose bytes vs ETag independently of the network completion order.
    const inlineLimit = budget.remaining / selected.size
    await batches([...selected], url => read(new URL(url), false, inlineLimit))
  }

  try {
    signal.throwIfAborted()
    if (/\.m3u8$/i.test(base.pathname)) await readHls(base.href)
    else await read(base, false)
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
