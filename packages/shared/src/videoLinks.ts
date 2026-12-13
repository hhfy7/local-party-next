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

export type VideoSiteId = (typeof sites)[number]['id']
export const videoSiteNames = sites.map(site => site.name).join('、')
export const MAX_VIDEO_LINK_LENGTH = 2048

export interface VideoLink {
  provider: { id: VideoSiteId; name: string }
  videoId: string
  partId: string
}

export function videoUrl({ provider, videoId, partId }: VideoLink) {
  if (provider.id === 'youtube')
    return 'https://www.youtube.com/watch?v=' + videoId
  const base = 'https://www.bilibili.com/video/' + videoId + '/'
  return partId === 'p1' ? base : base + '?p=' + partId.slice(1)
}

// Chat previews require a single standalone URL. Keep this check stricter
// than URL(), which also accepts spaces and nested links in query strings.
export function chatVideoLink(text: string) {
  if (
    text.length > MAX_VIDEO_LINK_LENGTH ||
    !/^https?:\/\/\S+$/i.test(text) ||
    text.match(/https?:\/\//gi)?.length !== 1
  )
    return
  const link = parseVideoLink(text)
  return link.success ? link : undefined
}

// Never cut a URL at the chat limit: p or v can come after sharing parameters.
export function chatContent(input: string) {
  const text = input.trim()
  if (text.length <= MAX_CONTENT_LEN) return text
  const link = chatVideoLink(text)
  return link ? videoUrl(link) : null
}

export function parseVideoLink(input: unknown): Reply<VideoLink> {
  const invalid = {
    success: false,
    code: 'invalid_input',
    error: '请粘贴完整的视频链接',
  } as const
  if (typeof input !== 'string' || input.length > MAX_VIDEO_LINK_LENGTH)
    return invalid
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return invalid
  }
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
      error: '暂不支持这个来源，请使用' + videoSiteNames + '的视频详情页链接',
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
