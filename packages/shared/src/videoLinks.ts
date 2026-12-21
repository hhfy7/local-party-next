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

export const externalSites = { mp4: 'MP4', hls: 'HLS' } as const

export type ExternalSite = keyof typeof externalSites
export type VideoSiteId = (typeof sites)[number]['id'] | ExternalSite
export const videoLinkHint =
  '可粘贴哔哩哔哩、YouTube 链接或公开 MP4、M3U8 点播直链'
export function isExternalSite(id: VideoSiteId): id is ExternalSite {
  return Object.prototype.hasOwnProperty.call(externalSites, id)
}

export const probeFailures = {
  load: '视频暂时无法加载，请检查网络或代理，并确认链接允许跨域播放',
  denied: '源站拒绝访问，请换用无需登录或授权的公开直链',
  missing: '源站找不到视频或分片，请换一个有效的链接',
  playlist: '不支持此播放清单，请使用未加密、分片同源的公开点播链接',
  seek: '这个视频不能同步跳转，请换一个支持拖动进度的点播视频',
  decode: '当前设备无法播放这个视频，请换用支持该编码的浏览器或 H.264 片源',
  capability: '当前浏览器无法安全加载此直链，请使用 HTTPS 页面和新版浏览器',
} as const
export type ProbeFailure = keyof typeof probeFailures

export function parsedUrl(raw: string, base?: string) {
  try {
    return new URL(raw, base)
  } catch {
    return undefined
  }
}

// Public links can carry a small set of presentation/cache parameters.
// Unknown parameters may convey access, so never forward them to a room.
function publicParameters(url: URL) {
  for (const [name, value] of url.searchParams) {
    if (
      !/^(v|version|quality|format|resolution|lang|t|cache|download)$/i.test(
        name,
      ) ||
      !/^[a-z0-9._-]{1,32}$/i.test(value)
    )
      return false
  }
  return !url.hash
}

function privatePath(url: URL) {
  let path = url.pathname
  try {
    path = decodeURIComponent(path)
  } catch {
    return true
  }
  // Common CDN timestamp/digest pairs, including encoded path separators.
  return /%[a-f0-9]{2}|[?#\\\p{Cc}]|\/(?:[a-f0-9]{8,14}\/[a-f0-9]{32,64}|[a-f0-9]{32,64}\/[a-f0-9]{8,14})(?:\/|$)|\/(?:auth_key|token|signature|sign|private|expires)[=~]/iu.test(
    path,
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
    url.href.length > MAX_VIDEO_LINK_LENGTH ||
    !publicParameters(url) ||
    privatePath(url)
  )
    return
  // A public DNS name is only a candidate. Generic requests must also
  // restrict the actual peer address and redirects in the browser.
  if (
    url.hostname.length > 253 ||
    url.hostname.endsWith('-internal.aliyuncs.com') ||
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

function externalLink(url: URL): VideoLink | undefined {
  const ext = /\.(mp4|m3u8)$/i.exec(url.pathname)?.[1]?.toLowerCase()
  if (!ext || !publicMediaUrl(url.href)) return
  const id = ext === 'm3u8' ? 'hls' : 'mp4'
  return {
    provider: { id, name: externalSites[id] },
    videoId: url.href,
    partId: 'main',
  }
}

export const MAX_VIDEO_LINK_LENGTH = 2048

export interface VideoLink {
  provider: { id: VideoSiteId; name: string }
  videoId: string
  partId: string
}

export function videoUrl({ provider, videoId, partId }: VideoLink) {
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
    if (url.username || url.password || privatePath(url)) return true
    if (/\.(mp4|webm|m3u8)$/i.test(url.pathname) && !publicParameters(url))
      return true
    const names = [
      ...url.searchParams.keys(),
      ...new URLSearchParams(url.hash.slice(1)).keys(),
    ]
    return names.some(k =>
      /token|signature|credential|password|secret|api[-_]?key|^(ticket|sig|sign|policy|expires|auth|authorization|auth_key|wssecret|wstime|txsecret|txtime|ossaccesskeyid|accesskeyid|key-pair-id|cookie|sessionid)$|^x-(amz|goog|oss)-|^q-(sign|ak|key)-?/i.test(
        k,
      ),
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
  if (
    /\.(mp4|m3u8)$/i.test(url.pathname) &&
    (url.username || url.password || privatePath(url) || !publicParameters(url))
  )
    return { ...invalid, error: '请使用公开直链，移除签名、凭据或不支持的参数' }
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
