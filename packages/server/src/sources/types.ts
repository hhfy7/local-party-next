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

export function sourceFailure(error: unknown): Failure {
  return error instanceof SourceError
    ? { success: false, code: error.code, error: error.message }
    : {
        success: false,
        code: 'source_unavailable',
        error: '暂时无法获取视频信息，请稍后重试',
      }
}

// Only native streams need a server-side address (and renewal).
type SourcePart = { part: VideoPart } & (
  | {
      player: 'native'
      cid?: number
      probeUrl?: string
      resolve: () => Promise<string>
    }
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
  alternatives?: SourcePart[]
}

export type VideoResolver = (
  link: VideoLink,
  onRequest?: () => void,
) => Promise<VideoDetails>

export interface IdentifiedVideo extends VideoDetails {
  provider: VideoLink['provider']
}
