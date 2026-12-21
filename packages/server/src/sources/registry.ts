import type { VideoLink, VideoSiteId } from '@local-party/shared/videoLinks'
import { identifyPublicVideo } from './publicVideo'
import { identifyYouTube } from './youtube'
import { identifyBilibili } from './bilibili'
import type { IdentifiedVideo, VideoResolver } from './types'

const resolvers: Record<VideoSiteId, VideoResolver> = {
  bilibili: identifyBilibili,
  youtube: identifyYouTube,
  archive: identifyPublicVideo,
  mp4: identifyPublicVideo,
  webm: identifyPublicVideo,
  hls: identifyPublicVideo,
  commons: identifyPublicVideo,
}

export async function identifyVideo(
  link: VideoLink,
  onRequest?: () => void,
): Promise<IdentifiedVideo> {
  const details = await resolvers[link.provider.id](link, onRequest)
  return { ...details, provider: link.provider }
}
