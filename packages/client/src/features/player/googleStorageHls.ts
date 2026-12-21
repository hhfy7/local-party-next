import { loadFailure, publicMediaUrl } from '@local-party/shared/videoLinks'
import { checkPlaylist } from './hlsPlayback'
import { boundedBytes } from './mediaResponse'

// Only the objects named by this VOD are queried. Never enumerate the bucket.
// Bound both the catalogue size and simultaneous reads on mobile connections.
const maxObjects = 80
const maxPlaylists = 16
const incomplete = new Error('Incomplete public object versions')

export async function googleHlsGenerations(root: URL, signal: AbortSignal) {
  const bucket = root.pathname.split('/')[1]!
  const bucketPath = '/' + bucket + '/'
  const versions = new Map<string, string>()
  const objects = new Map<string, 'playlist' | 'media'>([
    [root.href, 'playlist'],
  ])
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, 4000)
  signal.addEventListener('abort', abort, { once: true })
  const options = {
    signal: controller.signal,
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
  } as const
  const decoder = new TextDecoder()
  let playlists = 0
  async function inspect(href: string, kind: 'playlist' | 'media') {
    const url = publicMediaUrl(href)
    if (
      !url ||
      url.origin !== root.origin ||
      !url.pathname.startsWith(bucketPath)
    )
      throw incomplete
    const name = decodeURIComponent(url.pathname.slice(bucketPath.length))
    if (!name || /[\\\p{Cc}]/u.test(name) || /%2f/i.test(url.pathname))
      throw incomplete
    const meta = new URL(
      '/storage/v1/b/' + bucket + '/o/' + encodeURIComponent(name),
      root,
    )
    meta.searchParams.set('fields', 'bucket,name,generation')
    const response = await fetch(meta, options)
    if (!response.ok) throw new Error(loadFailure)
    const bytes = await boundedBytes(response, 4096)
    if (!bytes) throw incomplete
    const record = JSON.parse(decoder.decode(bytes))
    if (
      record?.bucket !== bucket ||
      record.name !== name ||
      typeof record.generation !== 'string' ||
      !/^[1-9]\d{0,19}$/.test(record.generation)
    )
      throw incomplete
    versions.set(href, record.generation)
    if (kind === 'media') return
    if (++playlists > maxPlaylists) throw incomplete
    // Discover children from the exact playlist generation we will play.
    url.searchParams.set('generation', record.generation)
    const manifest = await fetch(url, options)
    if (manifest.status !== 200) throw new Error(loadFailure)
    const body = await boundedBytes(manifest, 256 * 1024)
    const children = new Map<string, 'playlist' | 'media'>()
    if (
      !body ||
      checkPlaylist(decoder.decode(body), href, children) ||
      !children.size
    )
      throw incomplete
    for (const [child, type] of children) {
      if (objects.has(child) && objects.get(child) !== type) throw incomplete
      objects.set(child, type)
      if (objects.size > maxObjects) throw incomplete
    }
  }
  try {
    signal.throwIfAborted()
    // New entries from a playlist form the next batch. Sorting the final
    // evidence separately keeps its identity independent of response order.
    for (;;) {
      const pending = [...objects].filter(([url]) => !versions.has(url))
      if (!pending.length) return versions
      let next = 0
      async function worker() {
        while (next < pending.length) {
          controller.signal.throwIfAborted()
          const [href, kind] = pending[next++]!
          await inspect(href, kind)
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(6, pending.length) }, worker),
      )
    }
  } catch (error) {
    if (error === incomplete) return undefined
    throw error
  } finally {
    abort()
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}
