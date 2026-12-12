import type { VideoLink, VideoSiteId } from '@local-party/shared/videoLinks'
import { identifyYouTube } from './youtube'
import { identifyBilibili } from './bilibili'
import type { IdentifiedVideo, VideoResolver } from './types'

const resolvers: Record<VideoSiteId, VideoResolver> = {
  bilibili: identifyBilibili,
  youtube: identifyYouTube,
}

export async function identifyVideo(
  { provider, url }: VideoLink,
  onRequest?: () => void,
): Promise<IdentifiedVideo> {
  const details = await resolvers[provider.id](url, onRequest)
  return { ...details, provider }
}
