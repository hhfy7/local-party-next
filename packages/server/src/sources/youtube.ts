import { SourceError, type VideoDetails } from './types'

interface Video {
  id?: string
  snippet?: {
    title?: string
    liveBroadcastContent?: string
    thumbnails?: { medium?: { url?: string } }
  }
  status?: {
    privacyStatus?: string
    embeddable?: boolean
    madeForKids?: boolean
  }
  contentDetails?: { duration?: string; contentRating?: { ytRating?: string } }
}

const unavailable = '暂不支持 YouTube 播放，请换用哔哩哔哩或本地视频'

function previewUrl(id: string, value?: string) {
  const url = typeof value === 'string' && URL.parse(value)
  if (
    url &&
    url.origin === 'https://i.ytimg.com' &&
    !url.username &&
    !url.password &&
    url.pathname.startsWith('/vi/' + id + '/')
  )
    return url.href
  return undefined
}

// YouTube returns ISO 8601 durations, including day components for long VODs.
function duration(value?: string) {
  const match = value?.match(
    /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/,
  )
  if (!match) return 0
  const [, days = 0, hours = 0, minutes = 0, seconds = 0] = match.map(value =>
    Number(value ?? 0),
  )
  return days * 86400 + hours * 3600 + minutes * 60 + seconds
}

export async function identifyYouTube(
  link: URL,
  onRequest?: () => void,
): Promise<VideoDetails> {
  // parseVideoLink canonicalizes watch, embed, Shorts and youtu.be links.
  const videoId = link.searchParams.get('v')!
  const key = process.env.YOUTUBE_API_KEY?.trim()
  if (!key)
    throw new SourceError('source_unavailable', unavailable, {
      reason: 'missing_api_key',
    })
  const params = new URLSearchParams({
    id: videoId,
    part: 'id,snippet,status,contentDetails',
    fields:
      'items(id,snippet(title,liveBroadcastContent,thumbnails/medium/url),status(privacyStatus,embeddable,madeForKids),contentDetails(duration,contentRating/ytRating))',
  })
  onRequest?.()
  const response = await fetch(
    'https://youtube.googleapis.com/youtube/v3/videos?' + params,
    {
      headers: { 'X-Goog-Api-Key': key },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    },
  )
  if (!response.ok)
    throw new SourceError(
      'source_unavailable',
      [400, 401, 403, 429].includes(response.status)
        ? unavailable
        : '暂时无法连接 YouTube，请稍后重试',
      { reason: 'upstream_http', status: response.status },
    )
  const { items } = (await response.json()) as { items?: Video[] }
  const item = items?.[0]
  if (item?.id !== videoId || item.status?.privacyStatus !== 'public')
    throw new SourceError(
      'source_unavailable',
      '未找到公开的 YouTube 视频，请检查链接或可见性',
    )
  if (
    item.status.embeddable !== true ||
    item.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted'
  )
    throw new SourceError(
      'unsupported_source',
      '此视频限制站外播放或观看年龄，请更换视频',
    )
  if (item.status.madeForKids !== false)
    throw new SourceError(
      'unsupported_source',
      '暂不支持儿童向或未能确认受众设置的视频',
    )
  const seconds = duration(item.contentDetails?.duration)
  if (
    item.snippet?.liveBroadcastContent !== 'none' ||
    !Number.isFinite(seconds) ||
    seconds <= 0
  )
    throw new SourceError(
      'unsupported_source',
      '仅支持已发布的 YouTube 点播视频，暂不支持直播或预告',
    )
  const title = item.snippet.title
  if (typeof title !== 'string' || !title.trim())
    throw new Error('Invalid YouTube title')
  const coverUrl = previewUrl(videoId, item.snippet.thumbnails?.medium?.url)
  return {
    videoId,
    title: title.slice(0, 300),
    ...(coverUrl && { coverUrl }),
    partLabel: '视频',
    selectedPartId: 'main',
    parts: [
      {
        player: 'youtube',
        part: { id: 'main', label: '点播', durationSeconds: seconds },
      },
    ],
  }
}
