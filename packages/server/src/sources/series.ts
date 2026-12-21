import type {
  ClientToServerEvents,
  CollectionEpisode,
  SeriesPosition,
} from '@local-party/shared'
import type { IdentifiedVideo, VideoDetails } from './types'

export type Series = {
  entries: CollectionEpisode[]
  index: number
  startRevision: number
}

export function position({
  entries,
  index,
  startRevision,
}: Series): SeriesPosition {
  const next = entries[index + 1]
  return {
    startRevision,
    index,
    total: entries.length,
    ...(next && { nextTitle: next.title }),
  }
}

export type Selection = {
  target:
    | { episode: CollectionEpisode }
    | { video: VideoDetails; selected: VideoDetails['parts'][number] }
  series?: Series
}

// Indices are always relative to the original, server-verified catalogue.
export function selectEntry(
  video: IdentifiedVideo,
  data: Parameters<ClientToServerEvents['select_video']>[0],
): Selection | null {
  const { collection, parts, videoId } = video
  const { partId, episodeIndex, continuous } = data
  if (continuous !== undefined && typeof continuous !== 'boolean') return null
  if (
    episodeIndex !== undefined &&
    (!collection ||
      !Number.isSafeInteger(episodeIndex) ||
      !collection.episodes[episodeIndex])
  )
    return null
  const other = episodeIndex !== undefined && episodeIndex !== collection?.index
  const selected =
    parts.find(item => item.part.id === partId) ??
    video.alternatives?.find(item => item.part.id === partId)
  const episode = other ? collection?.episodes[episodeIndex] : undefined
  if (episode && episode.part.id !== partId) return null
  const target = episode ? { episode } : selected ? { video, selected } : null
  if (!target) return null
  if (!continuous) return { target }
  if (video.provider.id !== 'bilibili') return null
  const entries =
    collection?.episodes ??
    parts.flatMap(item =>
      item.player === 'native' && item.cid !== undefined
        ? [
            {
              videoId,
              cid: item.cid,
              title: item.part.label,
              part: item.part,
            },
          ]
        : [],
    )
  const index = collection
    ? (episodeIndex ?? collection.index)
    : parts.findIndex(item => item === selected)
  if (index < 0 || !entries[index + 1]) return null
  return {
    target,
    series: { entries, index, startRevision: data.revision + 1 },
  }
}
