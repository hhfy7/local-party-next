import type { VideoLink } from '@local-party/shared/videoLinks'
import type { Failure, VideoPart, VideoCollection } from '@local-party/shared'

export class SourceError extends Error {
  constructor(
    readonly code: Failure['code'],
    message: string,
    readonly diagnostic?:
      | { reason: 'missing_api_key' }
      | { reason: 'upstream_http'; status: number },
  ) {
    super(message)
  }
}

// Only native streams need a server-side address (and renewal).
type SourcePart = { part: VideoPart } & (
  | { player: 'native'; cid: number; resolve: () => Promise<string> }
  | { player: 'youtube' }
)
export interface VideoDetails {
  collection?: VideoCollection
  coverUrl?: string
  videoId: string
  title: string
  partLabel: string
  selectedPartId: string
  parts: SourcePart[]
}

export type VideoResolver = (
  link: VideoLink,
  onRequest?: () => void,
) => Promise<VideoDetails>

export interface IdentifiedVideo extends VideoDetails {
  provider: VideoLink['provider']
}
