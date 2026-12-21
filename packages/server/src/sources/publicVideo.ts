import { createHash } from 'node:crypto'
import {
  isVersionedSite,
  loadFailure,
  parseVideoLink,
  publicMediaUrl,
  versionFailure,
  videoUrl,
  type VideoLink,
} from '@local-party/shared/videoLinks'
import { SourceError, type VideoResolver } from './types'

type Movie = {
  title: string
  url: string
  version: string
  duration?: number
  cover?: string
}
const unavailable = () => new SourceError('source_unavailable', loadFailure)

async function metadata<T>(url: URL, expected?: string) {
  const response = await fetch(url, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(8000),
    headers: {
      Accept: 'application/json',
      'User-Agent': 'LocalPartyNext/1.0 (public video metadata)',
    },
  })
  if (!response.ok) {
    await response.body?.cancel()
    const removed =
      !!expected && (response.status === 404 || response.status === 410)
    throw new SourceError(
      removed ? 'part_missing' : 'source_unavailable',
      removed ? versionFailure : loadFailure,
      {
        reason: 'upstream_http',
        status: response.status,
      },
    )
  }
  const limit = 2 * 1024 * 1024
  if (
    !response.headers.get('content-type')?.includes('application/json') ||
    Number(response.headers.get('content-length')) > limit ||
    !response.body
  ) {
    await response.body?.cancel()
    throw unavailable()
  }
  // Item catalogues are user-controlled and need not advertise their size.
  const reader = response.body.getReader()
  let size = 0
  const chunks: Uint8Array[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) {
      await reader.cancel()
      throw unavailable()
    }
    chunks.push(value)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T
}

type ArchiveFile = {
  name: string
  format?: string
  original?: string
  sha1?: string
  length?: string
  private?: string
}
type ArchiveItem = {
  is_dark?: boolean
  metadata?: {
    identifier?: string
    title?: string
    mediatype?: string
    'access-restricted-item'?: string | boolean
  }
  files?: ArchiveFile[]
}
function fileTitle(name: string) {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim()
}

// Archive records the exact parent filename even when a derivative has no
// duration of its own. Follow that lineage before comparing separate masters.
function featureFiles(
  files: ArchiveFile[],
  playable: ArchiveFile[],
  pinned?: ArchiveFile,
  itemTitle?: string,
) {
  const byName = new Map(files.map(f => [f.name, f]))
  const roots = new Map<string, string>()
  function root(name: string) {
    const path = new Set<string>()
    while (!roots.has(name)) {
      const parent = byName.get(name)?.original
      if (!parent || parent === name) break
      if (path.has(name)) throw unavailable()
      path.add(name)
      name = parent
    }
    const result = roots.get(name) ?? name
    for (const entry of path) roots.set(entry, result)
    return result
  }
  const withDuration = (file: ArchiveFile, duration: number) =>
    Number(file.length) > 0 || !Number.isFinite(duration) || duration <= 0
      ? file
      : { ...file, length: String(duration) }
  if (pinned) {
    if (Number(pinned.length) > 0) return [pinned]
    const original = byName.get(root(pinned.name))
    return [withDuration(pinned, Number(original?.length))]
  }
  const groups = new Map<string, ArchiveFile[]>()
  for (const file of playable) {
    const name = root(file.name)
    const group = groups.get(name)
    if (group) group.push(file)
    else groups.set(name, [file])
  }
  const versions = [...groups].map(([name, encodes]) => {
    const stem = fileTitle(name).toLowerCase()
    const title = stem.replace(
      /(?:\s(?:stereo|surround|2160p|1080p|720p|480p|360p|240p))+$/,
      '',
    )
    return {
      stem,
      title,
      encodes,
      duration:
        Number(byName.get(name)?.length) ||
        encodes.map(f => Number(f.length)).find(n => n > 0) ||
        0,
    }
  })
  const extra = /\b(trailer|teaser|sample|making of|behind the scenes)\b/i
  const features =
    versions.length === 1
      ? versions
      : versions.filter(
          f =>
            f.title === itemTitle?.trim().toLowerCase() || !extra.test(f.stem),
        )
  const titles = new Set(features.map(f => f.title))
  const main = features.filter(f => {
    const companion = /^(.+?)\s+documentary\b/.exec(f.title)
    return !companion || !titles.has(companion[1]!)
  })
  if (main.length > 1) {
    const first = main[0]!
    const times = main.map(f => f.duration)
    // A similar filename or runtime alone cannot identify two originals.
    if (
      !main.every(f => f.title === first.title) ||
      main.filter(f => f.title === f.stem).length > 1 ||
      !times.every(n => Number.isFinite(n) && n > 0) ||
      Math.max(...times) - Math.min(...times) > 1
    )
      throw new SourceError(
        'unsupported_source',
        '这个页面有多个视频，请粘贴其中一个视频的直链',
      )
  }
  return main.flatMap(f =>
    f.encodes
      .filter(file => {
        const seconds = Number(file.length)
        const stem = fileTitle(file.name).toLowerCase()
        const suffix = stem.startsWith(f.stem)
          ? stem.slice(f.stem.length)
          : stem
        return (
          !extra.test(suffix) &&
          !(f.duration > 0 && seconds > 0 && Math.abs(seconds - f.duration) > 1)
        )
      })
      .map(file => withDuration(file, f.duration)),
  )
}

async function archive(identity: string, expected?: string): Promise<Movie[]> {
  const [id, filename] = identity.split('/')
  const item = await metadata<ArchiveItem>(
    new URL('https://archive.org/metadata/' + id),
    expected,
  )
  const info = item.metadata
  if (
    !id ||
    !info ||
    info.identifier !== id ||
    info.mediatype !== 'movies' ||
    item.is_dark ||
    String(info['access-restricted-item']) === 'true' ||
    !Array.isArray(item.files)
  )
    throw unavailable()
  const files = item.files.filter(
    f =>
      typeof f?.name === 'string' && !f.private && !/[\\/\p{Cc}]/u.test(f.name),
  )
  const playable = files.filter(
    f =>
      (/\.(mp4|webm)$/i.test(f.name) ||
        ((filename || !f.name.includes('.')) &&
          /^(?:MPEG4|512Kb MPEG4|WebM)$/i.test(f.format ?? ''))) &&
      f.sha1 &&
      /^[a-f\d]{40}$/i.test(f.sha1),
  )
  const pinned = playable.find(
    f =>
      (!filename || filename === f.name) &&
      (!expected || versionId(f.name + ':' + f.sha1) === expected),
  )
  if ((expected || filename) && !pinned)
    throw expected
      ? new SourceError('part_missing', versionFailure)
      : unavailable()
  const candidates = featureFiles(
    files,
    playable,
    expected || filename ? pinned : undefined,
    typeof info.title === 'string' ? info.title : undefined,
  )
  const rank = (f: ArchiveFile) =>
    (/\.mp4$/i.test(f.name) ? 0 : 4) +
    (/surround/i.test(f.name) ? 2 : 0) +
    (/_512kb\.mp4$/i.test(f.name) ? 0 : 1)
  candidates.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  if (!candidates.length) throw unavailable()
  const base = 'https://archive.org/download/' + id + '/'
  return candidates.slice(0, 3).map(file => ({
    title:
      (typeof info.title === 'string' && info.title.trim()) ||
      fileTitle(file.name) ||
      'Internet Archive 视频',
    url: base + encodeURIComponent(file.name),
    version: file.name + ':' + file.sha1,
    duration: Number(file.length),
    ...(files.some(f => f.name === '__ia_thumb.jpg') && {
      cover: base + '__ia_thumb.jpg',
    }),
  }))
}

type WikiInfo = {
  url: string
  mime: string
  sha1: string
  width: number
  height: number
  duration?: number
  thumburl?: string
  derivatives?: { src: string; type: string; height?: number }[]
}
function wikiAsset(raw: string | undefined, thumbnail = false) {
  if (!raw) return
  const url = URL.parse(raw)
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !(
      url.hostname === 'upload.wikimedia.org' ||
      (thumbnail && url.hostname === 'thumb.wikimedia.org')
    ) ||
    !url.pathname.startsWith('/wikipedia/commons/') ||
    [...url.searchParams.keys()].some(k => !k.startsWith('utm_'))
  )
    return
  url.search = ''
  return url.href
}
async function commons(name: string, expected?: string): Promise<Movie[]> {
  const url = new URL('https://commons.wikimedia.org/w/api.php')
  url.search = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    titles: 'File:' + name,
    prop: 'videoinfo',
    viprop: 'url|size|sha1|mime|derivatives',
    viurlwidth: '320',
  }).toString()
  const result = await metadata<{
    query?: { pages?: { ns: number; title: string; videoinfo?: WikiInfo[] }[] }
  }>(url, expected)
  const page = result.query?.pages?.[0]
  const info = page?.videoinfo?.[0]
  if (expected && (!info || page?.ns !== 6))
    throw new SourceError('part_missing', versionFailure)
  if (
    page?.ns !== 6 ||
    !info ||
    !(info.mime?.startsWith('video/') || info.mime === 'application/ogg') ||
    !(info.width > 0 && info.height > 0) ||
    !/^[a-z0-9]{31,40}$/i.test(info.sha1)
  )
    throw unavailable()
  const derivatives = (info.derivatives ?? [])
    .filter(d => /^video\/(webm|mp4)\b/.test(d.type))
    .sort(
      (a, b) =>
        Math.abs((a.height ?? 480) - 480) - Math.abs((b.height ?? 480) - 480) ||
        a.src.localeCompare(b.src),
    )
  const streams = [
    ...new Set([
      ...derivatives.map(d => wikiAsset(d.src)),
      ...(info.mime.startsWith('video/') ? [wikiAsset(info.url)] : []),
    ]),
  ].filter(
    (src): src is string =>
      !!src && (!expected || versionId(info.sha1 + ':' + src) === expected),
  )
  if (!streams.length)
    throw expected
      ? new SourceError('part_missing', versionFailure)
      : unavailable()
  const cover = wikiAsset(info.thumburl, true)
  return streams.slice(0, 3).map(stream => ({
    title: fileTitle(page.title.slice(5)) || 'Wikimedia Commons 视频',
    url: stream,
    version: info.sha1 + ':' + stream,
    duration: Number(info.duration),
    ...(cover && { cover }),
  }))
}

async function movies(link: VideoLink): Promise<Movie[]> {
  const expected = link.partId === 'main' ? undefined : link.partId
  const id = link.videoId
  if (link.provider.id === 'archive') return archive(id, expected)
  if (link.provider.id === 'commons') return commons(id, expected)
  const url = publicMediaUrl(id)
  if (!url) throw unavailable()
  let name = url.pathname.split('/').at(-1) ?? ''
  try {
    name = decodeURIComponent(name)
  } catch {
    /* keep the literal filename */
  }
  return [
    {
      title: fileTitle(name) || url.hostname + ' 视频',
      url: url.href,
      version: 'main',
    },
  ]
}

function versionId(version: string) {
  return version === 'main'
    ? 'main'
    : 'v-' + createHash('sha256').update(version).digest('hex')
}

export async function restorePublicVideo(link: VideoLink) {
  const checked = parseVideoLink(videoUrl(link))
  if (
    !checked.success ||
    checked.provider.id !== link.provider.id ||
    checked.videoId !== link.videoId
  )
    throw unavailable()
  // A bare URL provides no immutable file version after a server restart.
  if (link.partId !== 'main' && isVersionedSite(checked.provider.id))
    return (await movies({ ...checked, partId: link.partId }))[0]!.url
  throw new SourceError('part_missing', versionFailure)
}

export const identifyPublicVideo: VideoResolver = async (link, onRequest) => {
  if (isVersionedSite(link.provider.id)) onRequest?.()
  const results = await movies(link)
  const primary = results[0]!
  const [first, ...alternatives] = results.map(result => {
    const id = versionId(result.version)
    return {
      player: 'native' as const,
      probeUrl: result.url,
      part: {
        id,
        label: '视频',
        durationSeconds:
          result.duration &&
          Number.isFinite(result.duration) &&
          result.duration > 0
            ? result.duration
            : 0,
      },
      resolve: async () =>
        id === 'main'
          ? result.url
          : restorePublicVideo({ ...link, partId: id }),
    }
  })
  return {
    videoId: link.videoId,
    title: primary.title.slice(0, 300),
    partLabel: '视频',
    selectedPartId: first!.part.id,
    ...(primary.cover && { coverUrl: primary.cover }),
    parts: [first!],
    ...(alternatives.length && { alternatives }),
  }
}
