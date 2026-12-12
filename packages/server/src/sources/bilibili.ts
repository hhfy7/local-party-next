import { SourceError, type VideoDetails } from './types'

function parseBilibili(link: URL) {
  const id = link.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})\/?$/)?.[1]
  if (!id)
    throw new SourceError('invalid_input', '请粘贴哔哩哔哩视频详情页链接')
  const part = link.searchParams.get('p') ?? '1'
  if (!/^[1-9]\d*$/.test(part) || !Number.isSafeInteger(Number(part)))
    throw new SourceError(
      'part_missing',
      '分 P 编号无效，请检查链接中的 p 参数',
    )
  return { bvid: id, page: Number(part) }
}

async function api<T>(
  path: string,
  params: Record<string, string>,
): Promise<T> {
  const response = await fetch(
    'https://api.bilibili.com/x/' + path + '?' + new URLSearchParams(params),
    {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    },
  )
  if (!response.ok)
    throw new SourceError(
      'source_unavailable',
      '暂时无法获取视频信息，请稍后重试',
      {
        reason: 'upstream_http',
        status: response.status,
      },
    )
  const { code, data } = (await response.json()) as { code: number; data: T }
  if (code !== 0 || !data)
    throw new SourceError(
      'source_unavailable',
      '暂时无法获取视频，请确认视频公开且无需登录后重试',
    )
  return data
}

async function resolveStream(aid: number, cid: number) {
  const data = await api<{
    format: string
    durl?: { url: string }[]
    is_preview?: boolean
  }>('player/playurl', {
    avid: String(aid),
    cid: String(cid),
    qn: '80',
    platform: 'html5',
    high_quality: '1',
    fnval: '1',
  })
  const url = data.durl?.[0]?.url
  const cdn = typeof url === 'string' && URL.parse(url)
  if (
    data.is_preview ||
    // Bilibili also uses resolution-qualified MP4 labels such as mp4720.
    !/^mp4(?:\d{3,4})?$/.test(data.format) ||
    data.durl?.length !== 1 ||
    !cdn ||
    cdn.protocol !== 'https:' ||
    cdn.port ||
    cdn.username ||
    cdn.password ||
    !/\.(bilivideo\.com|akamaized\.net)$/.test(cdn.hostname)
  )
    throw new SourceError(
      'unsupported_source',
      '此视频暂不支持直连播放，请选择提供单段 MP4 的公开视频',
    )
  return url
}

function coverUrl(pic?: string) {
  const url = typeof pic === 'string' && URL.parse(pic)
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.port ||
    url.username ||
    url.password ||
    !/^i[0-9]+\.hdslb\.com$/.test(url.hostname)
  )
    return
  url.protocol = 'https:'
  return url.href
}

interface View {
  pic?: string
  title: string
  aid: number
  pages: { page: number; cid: number; duration: number; part: string }[]
  rights?: { pay?: number; is_stein_gate?: number }
}

export async function identifyBilibili(
  link: URL,
  onRequest?: () => void,
): Promise<VideoDetails> {
  const { bvid, page } = parseBilibili(link)
  onRequest?.()
  const { title, aid, pages, rights, pic } = await api<View>(
    'web-interface/view',
    { bvid },
  )
  if (rights?.pay || rights?.is_stein_gate)
    throw new SourceError('unsupported_source', '暂不支持付费或互动视频')
  if (
    !Number.isSafeInteger(aid) ||
    aid <= 0 ||
    typeof title !== 'string' ||
    !title.trim() ||
    !Array.isArray(pages) ||
    !pages.length ||
    pages.length > 1000 ||
    pages.some(
      p =>
        !Number.isSafeInteger(p.cid) ||
        p.cid <= 0 ||
        !Number.isSafeInteger(p.page) ||
        p.page < 1 ||
        !Number.isFinite(p.duration) ||
        p.duration <= 0 ||
        typeof p.part !== 'string',
    )
  )
    throw new Error('Invalid video metadata')
  const selected = pages.find(p => p.page === page)
  if (!selected)
    throw new SourceError(
      'part_missing',
      '未找到这个分 P，请修改或移除链接中的 p 参数',
    )
  const cover = coverUrl(pic)
  return {
    videoId: bvid,
    ...(cover && { coverUrl: cover }),
    title: title.slice(0, 300),
    partLabel: '分 P',
    selectedPartId: 'p' + selected.page,
    parts: pages.map(p => ({
      player: 'native',
      part: {
        id: 'p' + p.page,
        label:
          pages.length > 1 ? 'P' + p.page + ' · ' + p.part.slice(0, 150) : 'P1',
        durationSeconds: p.duration,
      },
      resolve: () => resolveStream(aid, p.cid),
    })),
  }
}
