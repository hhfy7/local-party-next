import {
  publicRequestOptions,
  supportsPublicDestination,
} from './publicRequest'
import { createSHA256 } from 'hash-wasm'
import {
  isGoogleStorageHls,
  nativeMediaHost,
  loadFailure,
  publicMediaUrl,
  versionFailure,
  versionUnverified,
} from '@local-party/shared/videoLinks'
import { boundedBytes } from './mediaResponse'

// An address and a duration do not identify the bytes behind them. Record a
// strong validator, or read a small resource in full. Never scan a long film.
const byteBudget = 4 * 1024 * 1024
const resourceBudget = 32
const encoder = new TextEncoder()
const unverified = new Error('No complete version evidence')
// This host serves the exact file at a full commit. A branch, a tag, or a
// similar-looking path at another host can be overwritten.
const pinnedFile =
  /^https:\/\/raw\.githubusercontent\.com\/[a-z\d-]+\/[\w.-]+\/[a-f\d]{40}\//i
function resourceKey(url: string, playlist: boolean) {
  return (playlist ? 'playlist ' : 'file ') + url
}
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

export type FileProof =
  { bytes: Blob } | { etag: string } | { generation: string } | 'immutable'
export type VerifiedFiles = ReadonlyMap<string, FileProof>
type Edition = { id: string; root: string; files: VerifiedFiles }
// A running decoder owns its plan. Keep one bounded handoff for the next decoder.
let recent: Edition | undefined

async function googleEdition(root: URL, signal: AbortSignal) {
  const { googleHlsGenerations } = await import('./googleStorageHls')
  const files = await googleHlsGenerations(root, signal)
  if (!files) return
  const evidence = [...files.keys()].sort().map(url => [url, files.get(url)])
  const id =
    'gcs-' +
    (await digest(encoder.encode(JSON.stringify([root.href, evidence]))))
  return {
    id,
    root: root.href,
    files: new Map(
      [...files].map(([url, generation]) => [url, { generation }]),
    ),
  }
}

async function readEdition(
  raw: string,
  signal: AbortSignal,
  expected?: string,
): Promise<Edition | undefined> {
  const base = publicMediaUrl(raw)
  if (!base) return
  const origin = base.origin
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, 4000)
  const files = new Map<string, FileProof>()
  let remaining = byteBudget
  const readings = new Map<string, string>()
  async function read(url: URL, playlist: boolean): Promise<void> {
    if (url.origin !== origin || !publicMediaUrl(url.href)) throw unverified
    const key = resourceKey(url.href, playlist)
    if (readings.has(key)) return
    if (readings.size >= resourceBudget) throw unverified
    readings.set(key, '')
    const response = await fetch(url, {
      ...publicRequestOptions(url),
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(loadFailure)
    // An unsolicited partial response cannot attest to the entire file.
    if (response.status !== 200 || !response.body) throw unverified
    const tag = response.headers.get('etag')
    const etag = tag && /^"[^"\s]{1,512}"$/.test(tag) ? tag : undefined
    const immutable = pinnedFile.test(url.href)
    const length = Number(response.headers.get('content-length'))
    if (
      !playlist &&
      (immutable || (etag && !(length > 0 && length <= remaining)))
    ) {
      void response.body.cancel().catch(() => {})
      readings.set(key, immutable ? 'commit' : 'etag ' + etag)
      files.set(url.href, immutable ? 'immutable' : { etag: etag! })
      return
    }
    const bytes = await boundedBytes(response, remaining)
    if (!bytes) throw unverified
    remaining -= bytes.length
    readings.set(key, !playlist && etag ? 'etag ' + etag : await digest(bytes))
    const type =
      response.headers.get('content-type') ||
      (/\.webm$/i.test(url.pathname) ? 'video/webm' : 'video/mp4')
    files.set(url.href, { bytes: new Blob([bytes], { type }) })
    if (!playlist) return
    const text = new TextDecoder().decode(bytes)
    const { checkPlaylist } = await import('./hlsPlayback')
    const children = new Map<string, 'playlist' | 'media'>()
    if (checkPlaylist(text, url.href, children) || !children.size)
      throw unverified
    // Pinned segment URLs are already covered by this manifest's digest.
    // A pinned child playlist can still reference mutable segments. Read it.
    for (const [child, kind] of children) {
      if (kind === 'media' && pinnedFile.test(child))
        files.set(child, 'immutable')
    }
    const pending = [...children].filter(
      ([child, kind]) =>
        (kind === 'playlist' || !pinnedFile.test(child)) &&
        !readings.has(resourceKey(child, kind === 'playlist')),
    )
    if (pending.length > resourceBudget - readings.size) throw unverified
    for (const [child, kind] of pending)
      await read(new URL(child), kind === 'playlist')
  }

  try {
    signal.throwIfAborted()
    if (isGoogleStorageHls(raw) && (!expected || expected.startsWith('gcs-'))) {
      try {
        const edition = await googleEdition(base, controller.signal)
        if (edition || expected) return edition
      } catch (error) {
        // A bucket may allow media downloads without exposing its object
        // metadata. Keep the ordinary byte/ETag check on first publication.
        if (expected || controller.signal.aborted) throw error
      }
    }
    await read(base, /\.m3u8$/i.test(base.pathname))
    return {
      root: base.href,
      id: await digest(encoder.encode(JSON.stringify([...readings]))),
      files,
    }
  } catch (error) {
    // An unavailable proof needs reselection. A failed request for an
    // existing proof can be retried by just this member.
    if (error === unverified) return undefined
    throw error
  } finally {
    abort()
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

export async function directContentId(
  raw: string,
  signal: AbortSignal,
  expected?: string,
) {
  const edition = await readEdition(raw, signal, expected)
  if (
    edition &&
    !expected &&
    nativeMediaHost(new URL(raw).hostname) &&
    [...edition.files.values()].some(
      proof => proof !== 'immutable' && 'etag' in proof,
    ) &&
    (!navigator.serviceWorker || !supportsPublicDestination(new URL(raw)))
  ) {
    // This device can play trusted native sources, but cannot bind large range
    // responses to a validator. Publish without promising automatic admission.
    return undefined
  }
  if (edition) recent = edition
  return edition?.id
}

export async function verifiedFiles(
  raw: string,
  id: string,
  signal: AbortSignal,
) {
  if (recent?.root === raw && recent.id === id) return recent.files
  const edition = await readEdition(raw, signal, id)
  if (!edition) throw new Error(versionUnverified)
  if (edition.id !== id) throw new Error(versionFailure)
  recent = edition
  return edition.files
}
