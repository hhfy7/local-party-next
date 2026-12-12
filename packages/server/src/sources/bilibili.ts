import type { Failure, VideoCandidate } from '@local-party/shared'

export class SourceError extends Error {
  constructor(
    readonly code: Failure['code'],
    message: string,
  ) {
    super(message)
  }
}

const domains = new Set(['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'])

export function parseBilibili(input: string) {
  const link = URL.parse(input.trim())
  if (!link)
    throw new SourceError('invalid_input', '请粘贴完整的哔哩哔哩视频链接')
  if (
    !/^https?:$/.test(link.protocol) ||
    link.port ||
    link.username ||
    link.password ||
    !domains.has(link.hostname)
  ) {
    throw new SourceError(
      'unsupported_source',
      '暂不支持这个来源，请使用哔哩哔哩视频详情页链接',
    )
  }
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
  if (!response.ok) throw new Error('Bilibili API unavailable')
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

interface View {
  title: string
  aid: number
  pages: { page: number; cid: number; duration: number; part: string }[]
  rights?: { pay?: number; is_stein_gate?: number }
}

export async function identifyVideo(input: string) {
  const { bvid, page } = parseBilibili(input)
  const { title, aid, pages, rights } = await api<View>('web-interface/view', {
    bvid,
  })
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
  const info: Omit<VideoCandidate, 'candidateId'> = {
    provider: { id: 'bilibili', name: '哔哩哔哩' },
    title: title.slice(0, 300),
    parts: pages.map(p => ({
      id: 'p' + p.page,
      label:
        pages.length > 1 ? 'P' + p.page + ' · ' + p.part.slice(0, 150) : 'P1',
      durationSeconds: p.duration,
    })),
    selectedPartId: 'p' + selected.page,
  }
  const streams = new Map(
    pages.map(p => ['p' + p.page, () => resolveStream(aid, p.cid)]),
  )
  return { info, videoId: bvid, streams }
}
