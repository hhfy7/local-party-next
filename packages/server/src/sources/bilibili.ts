import type { VideoCollection, CollectionEpisode } from '@local-party/shared'
import type { VideoLink } from '@local-party/shared/videoLinks'
import { SourceError, type VideoDetails } from './types'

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

interface SeasonEntry {
  bvid: string
  title: string
  cid: number
  page?: { page: number; duration: number; cid: number }
  arc?: { pic?: string; duration?: number }
}

interface View {
  bvid?: string
  ugc_season?: {
    title: string
    ep_count?: number
    sections: { episodes: SeasonEntry[] }[]
  }

  pic?: string
  title: string
  aid: number
  pages: { page: number; cid: number; duration: number; part: string }[]
  rights?: { pay?: number; is_stein_gate?: number }
}

// A malformed or truncated catalogue must not turn into a shorter "whole"
// series. The linked video remains selectable independently.
function collectionFor(
  season: View['ugc_season'],
  bvid: string,
  cid: number,
): VideoCollection | undefined {
  if (
    !season ||
    !Array.isArray(season.sections) ||
    typeof season.title !== 'string'
  )
    return
  const episodes: CollectionEpisode[] = []
  for (const section of season.sections) {
    if (!Array.isArray(section?.episodes)) return
    for (const entry of section.episodes) {
      const page = entry?.page?.page ?? 1
      const duration = entry?.page?.duration ?? entry?.arc?.duration
      if (
        episodes.length >= 1000 ||
        typeof entry?.bvid !== 'string' ||
        !/^BV[0-9A-Za-z]{10}$/.test(entry.bvid) ||
        typeof entry.title !== 'string' ||
        !entry.title.trim() ||
        !Number.isSafeInteger(entry.cid) ||
        entry.cid <= 0 ||
        (entry.page?.cid !== undefined && entry.page.cid !== entry.cid) ||
        !Number.isSafeInteger(page) ||
        page < 1 ||
        !duration ||
        !Number.isFinite(duration) ||
        duration <= 0
      )
        return
      const cover = coverUrl(entry.arc?.pic)
      episodes.push({
        videoId: entry.bvid,
        title: entry.title.slice(0, 200),
        cid: entry.cid,
        ...(cover && cover.length <= 512 && { coverUrl: cover }),
        part: { id: 'p' + page, label: 'P' + page, durationSeconds: duration },
      })
    }
  }
  if (
    episodes.length < 2 ||
    (season.ep_count !== undefined && season.ep_count !== episodes.length)
  )
    return
  const exact = episodes.findIndex(e => e.videoId === bvid && e.cid === cid)
  const index = exact >= 0 ? exact : episodes.findIndex(e => e.videoId === bvid)
  if (index < 0) return
  return { title: season.title.slice(0, 150), index, episodes }
}

export async function identifyBilibili(
  { videoId, partId }: VideoLink,
  onRequest?: () => void,
): Promise<VideoDetails> {
  onRequest?.()
  return loadVideo(videoId, partId)
}

export async function loadEpisode(episode: CollectionEpisode) {
  const video = await loadVideo(episode.videoId, episode.part.id, episode.cid)
  const selected = video.parts.find(
    p => p.player === 'native' && p.cid === episode.cid,
  )
  if (!selected || selected.player !== 'native')
    throw new SourceError('part_missing', '目录已更新，请重新选集')
  return { video, selected }
}

async function loadVideo(
  bvid: string,
  partId: string,
  cid?: number,
): Promise<VideoDetails> {
  const data = await api<View>('web-interface/view', { bvid })
  const { title, aid, pages, rights, pic } = data
  if (data.bvid !== undefined && data.bvid !== bvid)
    throw new Error('Unexpected video')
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
    ) ||
    // The client selects parts by page number, not by CID.
    new Set(pages.map(p => p.page)).size !== pages.length
  )
    throw new Error('Invalid video metadata')
  const selected = pages.find(p =>
    cid === undefined ? 'p' + p.page === partId : p.cid === cid,
  )
  if (!selected)
    throw new SourceError(
      'part_missing',
      cid === undefined
        ? '未找到这个分 P，请修改或移除链接中的 p 参数'
        : '该集已移除或替换，请重新选集',
    )
  const collection =
    cid === undefined
      ? collectionFor(data.ugc_season, bvid, selected.cid)
      : undefined
  const cover = coverUrl(pic)
  return {
    videoId: bvid,
    ...(collection && { collection }),
    ...(cover && { coverUrl: cover }),
    title: title.slice(0, 300),
    partLabel: '分 P',
    selectedPartId: 'p' + selected.page,
    parts: pages.map(p => ({
      player: 'native',
      cid: p.cid,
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
