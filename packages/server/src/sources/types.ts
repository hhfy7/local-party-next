import type { Failure, VideoCandidate, VideoPart } from '@local-party/shared'

export class SourceError extends Error {
  constructor(
    readonly code: Failure['code'],
    message: string,
  ) {
    super(message)
  }
}

// Each part owns its resolver. Only public part metadata is sent to the picker.
export interface VideoDetails {
  coverUrl?: string
  videoId: string
  title: string
  partLabel: string
  selectedPartId: string
  parts: { part: VideoPart; resolve: () => Promise<string> }[]
}

export type VideoResolver = (
  url: URL,
  onRequest?: () => void,
) => Promise<VideoDetails>

export interface IdentifiedVideo extends VideoDetails {
  provider: VideoCandidate['provider']
}
