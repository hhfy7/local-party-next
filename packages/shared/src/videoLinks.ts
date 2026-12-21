import directHosts from './publicMediaHosts.json'
import { MAX_CONTENT_LEN, type Reply } from './types'

// The browser strips sharing identifiers before sending. The server applies
// the same rules again, independently of the client.
const sites = [
  {
    id: 'bilibili',
    name: '哔哩哔哩',
    hosts: ['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'],
  },
  {
    id: 'youtube',
    name: 'YouTube',
    hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'],
  },
] as const

export const externalSites = {
  archive: 'Internet Archive',
  mp4: 'MP4',
  webm: 'WebM',
  hls: 'HLS',
  commons: 'Wikimedia Commons',
} as const

export type ExternalSite = keyof typeof externalSites
export type VideoSiteId = (typeof sites)[number]['id'] | ExternalSite
export const videoLinkHint = '可粘贴哔哩哔哩、YouTube 等平台的视频链接'
export const loadFailure = '视频暂时无法加载，请重试或更换链接'
export const seekFailure = '这个视频不能同步跳转，请换一个点播视频'
export const decodeFailure = '当前设备无法播放这个视频，请换个浏览器或设备'
export const versionUnverified = '无法确认原视频版本，请重新选片'
export const versionFailure = '原视频已不可用，请重新选片'
export function isExternalSite(id: VideoSiteId): id is ExternalSite {
  return Object.prototype.hasOwnProperty.call(externalSites, id)
}

export function isDirectSite(id: VideoSiteId) {
  return id === 'mp4' || id === 'webm' || id === 'hls'
}

export function isVersionedSite(id: VideoSiteId) {
  return id === 'archive' || id === 'commons'
}

export function parsedUrl(raw: string, base?: string) {
  try {
    return new URL(raw, base)
  } catch {
    return undefined
  }
}

// These controlled origins also support native playback on older browsers.
export function nativeMediaHost(hostname: string) {
  return directHosts.some(host =>
    host.startsWith('*.')
      ? hostname.endsWith(host.slice(1))
      : hostname === host,
  )
}

export function publicMediaUrl(input: string) {
  const url = parsedUrl(input)
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return
  // A public DNS name is only a candidate. Generic requests must also
  // restrict the actual peer address and redirects in the browser.
  if (
    url.hostname.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i.test(
      url.hostname,
    ) ||
    /\.(?:localhost|local|internal|lan|home|test|invalid|example|arpa|onion)$/i.test(
      url.hostname,
    )
  )
    return
  return url
}

export function isGoogleStorageHls(raw: string) {
  const url = publicMediaUrl(raw)
  return (
    url?.hostname === 'storage.googleapis.com' &&
    /^\/(?!(?:storage|download|upload)\/)[a-z0-9][a-z0-9._-]*\/.+\.m3u8$/i.test(
      url.pathname,
    )
  )
}

function externalLink(url: URL): VideoLink | undefined {
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return
  let id: ExternalSite
  let videoId = url.href
  const archivedFile =
    url.hostname === 'archive.org' &&
    /^\/download\/([a-z0-9][a-z0-9_.-]{0,99}\/[a-z0-9_-]{1,180})$/i.exec(
      url.pathname,
    )
  if (archivedFile) {
    // Archive metadata identifies an extensionless file without probing a webpage.
    id = 'archive'
    videoId = archivedFile[1]!
  } else if (
    url.hostname === 'archive.org' &&
    /^\/details\/[a-z0-9][a-z0-9_.-]{0,99}\/?$/i.test(url.pathname)
  ) {
    id = 'archive'
    videoId = url.pathname.split('/')[2]!
  } else if (
    url.hostname === 'commons.wikimedia.org' &&
    /^\/wiki\/File:[^/]+$/i.test(url.pathname)
  ) {
    id = 'commons'
    try {
      videoId = decodeURIComponent(url.pathname.slice(11)).replace(/ /g, '_')
    } catch {
      return
    }
    if (!videoId || /[\p{Cc}/#?<>|\\]/u.test(videoId) || videoId.length > 255)
      return
  } else {
    if (!publicMediaUrl(url.href)) return
    const ext = /\.(mp4|webm|m3u8)$/i.exec(url.pathname)?.[1]?.toLowerCase()
    if (ext !== 'mp4' && ext !== 'webm' && ext !== 'm3u8') return
    id = ext === 'm3u8' ? 'hls' : ext
  }
  return { provider: { id, name: externalSites[id] }, videoId, partId: 'main' }
}
export const MAX_VIDEO_LINK_LENGTH = 2048

export interface VideoLink {
  provider: { id: VideoSiteId; name: string }
  videoId: string
  partId: string
}

export function videoUrl({ provider, videoId, partId }: VideoLink) {
  if (provider.id === 'archive')
    return (
      'https://archive.org/' +
      (videoId.includes('/') ? 'download/' : 'details/') +
      videoId
    )
  if (provider.id === 'commons')
    return (
      'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(videoId)
    )
  if (isExternalSite(provider.id)) return videoId
  if (provider.id === 'youtube')
    return 'https://www.youtube.com/watch?v=' + videoId
  const base = 'https://www.bilibili.com/video/' + videoId + '/'
  return partId === 'p1' ? base : base + '?p=' + partId.slice(1)
}

export interface ShortLink {
  provider: { id: 'bilibili'; name: '哔哩哔哩' }
  host: 'bili2233.cn' | 'b23.tv'
  code: string
}

export type VideoInput = VideoLink | ShortLink

export function inputUrl(link: VideoInput) {
  return 'code' in link
    ? 'https://' + link.host + '/' + link.code
    : videoUrl(link)
}

const invalid = {
  success: false,
  code: 'invalid_input',
  error: '请粘贴完整的视频链接',
} as const

// Match the literal host and path before URL() can normalize dot segments.
export function parseVideoInput(input: unknown): Reply<VideoInput> {
  if (typeof input !== 'string' || input.length > MAX_VIDEO_LINK_LENGTH)
    return invalid
  const text = input.trim()
  if (
    !/^https?:\/\/[^/]/i.test(text) ||
    /\s|\\/.test(text) ||
    multipleLinks(text)
  )
    return invalid
  const match = text.match(
    /^https:\/\/(bili2233\.cn|b23\.tv)\/([a-z0-9]{1,32})\/?(?:[?#].*)?$/i,
  )
  const host = match?.[1]?.toLowerCase()
  if ((host === 'bili2233.cn' || host === 'b23.tv') && match?.[2])
    return {
      success: true,
      provider: { id: 'bilibili', name: '哔哩哔哩' },
      host,
      code: match[2],
    }
  return parseVideoLink(text)
}

// Pasted URLs choose the current default. Saved work cards also carry the
// file version, which is deliberately absent from the public URL.
export function parseIdentification(input: unknown): Reply<VideoInput> {
  if (typeof input === 'string') return parseVideoInput(input)
  if (
    !input ||
    typeof input !== 'object' ||
    !('url' in input) ||
    !('partId' in input)
  )
    return invalid
  const link = parseVideoInput(input.url)
  if (
    !link.success ||
    !('videoId' in link) ||
    !isVersionedSite(link.provider.id) ||
    typeof input.partId !== 'string' ||
    !/^v-[a-f0-9]{64}$/.test(input.partId)
  )
    return invalid
  return { ...link, partId: input.partId }
}

export function multipleLinks(input: string) {
  return (input.match(/https?:\/\//gi)?.length ?? 0) > 1
}

// The URL must have a clear boundary. Never discard a user's comment, or
// interpret a URL nested in another URL as a standalone recommendation.
export function videoShare(input: string) {
  const text = input.trim()
  if (
    !text ||
    text.length > MAX_VIDEO_LINK_LENGTH + MAX_CONTENT_LEN ||
    multipleLinks(text)
  )
    return
  const match = /https?:\/\/[^\s，。！？、；【】「」“”<>]+/i.exec(text)
  if (!match) return
  const before = text.slice(0, match.index)
  const url = match[0].replace(/[.,!?;:)\]}'"）】》…]+$/u, '')
  const after = text.slice(match.index + url.length)
  if (before && !/[\s:：[(（【「“<】]$/u.test(before)) return
  const link = parseVideoInput(url)
  if (!link.success) return
  const prefix = before
    .trim()
    .replace(/[（(【「“<]$/u, '')
    .trim()
  const suffix = after
    .replace(/^[.,!?;:)\]}'"）】》…，。！？、；」”>]+/u, '')
    .trim()
  const comment = [prefix, suffix].filter(Boolean).join(' ')
  const appTitle =
    link.provider.id === 'bilibili' &&
    /^【.+-哔哩哔哩】$/su.test(prefix) &&
    !suffix
  return { link, comment, appTitle }
}

export function pickerLink(input: string): Reply<VideoInput> {
  if (multipleLinks(input)) return { ...invalid, error: '请只保留一个视频链接' }
  return videoShare(input)?.link ?? parseVideoInput(input)
}

// A passwordless invitation is private even when pasted next to other text.
export function containsInviteToken(text: string) {
  return /\/room\/[a-z0-9]{5}\/?(?:\?[^\s#]{0,2048})?#token=/i.test(text)
}

// Even a failed recognition must not turn a credential into a chat message.
export function containsPrivateLink(text: string) {
  return [
    ...text.matchAll(
      /https?:\/\/(?:(?!https?:\/\/)[^\s<>「」，。！？、；])+/gi,
    ),
  ].some(([raw]) => {
    const url = parsedUrl(raw)
    if (!url) return false
    if (
      url.username ||
      url.password ||
      /(?:^#|[?&#])(?:access_token|id_token|token|signature|credential|password|secret|api[-_]?key)=/i.test(
        url.hash,
      )
    )
      return true
    if (
      [...url.searchParams.keys()].some(k =>
        /token|signature|credential|password|secret|api[-_]?key|^ticket$|^sig$|^policy$|^auth|^x-amz-|^x-goog-/i.test(
          k,
        ),
      )
    )
      return true
    return (
      !!(url.search || url.hash) &&
      (/\.(mp4|webm|m3u8)$/i.test(url.pathname) ||
        (url.hostname === 'archive.org' &&
          /^\/(details|download)\//.test(url.pathname)) ||
        (url.hostname === 'commons.wikimedia.org' &&
          /^\/wiki\/File:/i.test(url.pathname)) ||
        url.hostname === 'upload.wikimedia.org')
    )
  })
}

// Never cut a URL at the chat limit: p or v can come after sharing parameters.
export function chatContent(input: string) {
  const text = input.trim()
  if (containsPrivateLink(text)) return null
  if (text.length <= MAX_CONTENT_LEN) return text
  const link = parseVideoInput(text)
  return link.success ? inputUrl(link) : null
}

export function parseVideoLink(input: unknown): Reply<VideoLink> {
  if (typeof input !== 'string' || input.length > MAX_VIDEO_LINK_LENGTH)
    return invalid
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return invalid
  }
  const external = externalLink(url)
  if (external) return { success: true, ...external }
  const site = sites.find(site =>
    site.hosts.some(host => host === url.hostname),
  )
  if (
    !site ||
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    url.port
  )
    return {
      success: false,
      code: 'unsupported_source',
      error: '暂不支持这个页面，请换一个视频链接',
    }

  const provider = { id: site.id, name: site.name }
  if (site.id === 'youtube') {
    const id =
      url.hostname === 'youtu.be'
        ? url.pathname.match(/^\/([\w-]{11})\/?$/)?.[1]
        : /^\/watch\/?$/.test(url.pathname)
          ? url.searchParams.get('v')
          : url.pathname.match(/^\/(?:shorts|embed)\/([\w-]{11})\/?$/)?.[1]
    if (!id || !/^[\w-]{11}$/.test(id))
      return {
        success: false,
        code: 'invalid_input',
        error: '请粘贴单个 YouTube 视频的完整链接',
      }
    return { success: true, provider, videoId: id, partId: 'main' }
  }
  const videoId = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})\/?$/)?.[1]
  if (!videoId)
    return {
      success: false,
      code: 'invalid_input',
      error: '请粘贴哔哩哔哩视频详情页链接',
    }
  const part = url.searchParams.get('p') ?? '1'
  if (!/^[1-9]\d*$/.test(part) || !Number.isSafeInteger(Number(part)))
    return {
      success: false,
      code: 'part_missing',
      error: '分 P 编号无效，请检查链接中的 p 参数',
    }
  return { success: true, provider, videoId, partId: 'p' + part }
}
