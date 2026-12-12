import {
  parseVideoLink,
  type VideoSiteId,
} from '@local-party/shared/videoLinks'
import { identifyBilibili } from './bilibili'
import { SourceError, type IdentifiedVideo, type VideoResolver } from './types'

const resolvers: Record<VideoSiteId, VideoResolver> = {
  bilibili: identifyBilibili,
}

export async function identifyVideo(
  input: string,
  onRequest?: () => void,
): Promise<IdentifiedVideo> {
  const link = parseVideoLink(input)
  if (!link.success) throw new SourceError(link.code, link.error)
  const { provider, url } = link
  const details = await resolvers[provider.id](url, onRequest)
  return { ...details, provider }
}
