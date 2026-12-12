import type { Reply } from './types.ts'

// The browser strips sharing identifiers before sending. The server applies
// the same rules again, independently of the client.
const sites = [
  {
    id: 'bilibili',
    name: '哔哩哔哩',
    hosts: ['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'],
    query: ['p'],
  },
  {
    id: 'youtube',
    name: 'YouTube',
    hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'],
  },
] as const

export type VideoSiteId = (typeof sites)[number]['id']
export const videoSiteNames = sites.map(site => site.name).join('、')
export const videoLinkLabel = '视频链接'
export const MAX_VIDEO_LINK_LENGTH = 2048

export function parseVideoLink(input: unknown): Reply<{
  url: URL
  provider: { id: VideoSiteId; name: string }
}> {
  const invalid = {
    success: false,
    code: 'invalid_input',
    error: '请粘贴完整的' + videoLinkLabel,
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
    return {
      success: true,
      provider: { id: site.id, name: site.name },
      url: new URL('https://www.youtube.com/watch?v=' + id),
    }
  }
  const params = new URLSearchParams(url.search)
  url.search = ''
  url.hash = ''
  for (const key of site.query) {
    const value = params.get(key)
    if (value !== null) url.searchParams.set(key, value)
  }
  return { success: true, provider: { id: site.id, name: site.name }, url }
}
