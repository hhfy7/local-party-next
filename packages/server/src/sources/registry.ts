import {
  parseVideoLink,
  type VideoSiteId,
} from '@local-party/shared/videoLinks'
import { identifyYouTube } from './youtube'
import { identifyBilibili } from './bilibili'
import { SourceError, type IdentifiedVideo, type VideoResolver } from './types'

const resolvers: Record<VideoSiteId, VideoResolver> = {
  bilibili: identifyBilibili,
  youtube: identifyYouTube,
}

export async function identifyVideo(input: string): Promise<IdentifiedVideo> {
  const link = parseVideoLink(input)
  if (!link.success) throw new SourceError(link.code, link.error)
  const { provider, url } = link
  const details = await resolvers[provider.id](url)
  return { ...details, provider }
}
