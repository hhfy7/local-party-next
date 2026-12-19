import type { CollectionEpisode } from '@local-party/shared'
import type { VideoPreview } from './useUpNext'

function sameEpisode(a: CollectionEpisode, b: CollectionEpisode) {
  return a.videoId === b.videoId && a.cid === b.cid
}

// Only the linked video has a full list of parts. Its selected P survives
// browsing other episodes, whose P numbers are local to their own BV.
export function matchEpisode(
  video: VideoPreview | undefined,
  chosen: CollectionEpisode | undefined,
  partId: string,
) {
  const collection = video?.collection
  const index = collection
    ? chosen
      ? collection.episodes.findIndex(item => sameEpisode(item, chosen))
      : collection.index
    : (video?.parts.findIndex(item => item.id === partId) ?? 0)
  const episode =
    collection && index !== collection.index
      ? collection.episodes[index]
      : undefined
  return {
    index,
    episode,
    part: episode?.part ?? video?.parts.find(item => item.id === partId),
    missing: !!video && !!chosen && (!collection || index < 0),
  }
}

// A single episode can move. Continuous playback also promises the order
// and end of the range the host saw, so a changed range needs confirmation.
export function queuedStart(
  preview: VideoPreview,
  latest: VideoPreview,
  start: number,
  continuous: boolean,
) {
  const previous = preview.collection
  const next = latest.collection
  if (!previous) {
    if (!continuous) return start
    if (next || preview.parts.length !== latest.parts.length) return -1
    return preview.parts.every(
      (part, i) => i < start || part.id === latest.parts[i]?.id,
    )
      ? start
      : -1
  }
  if (!next) return -1
  const matches = (episode: CollectionEpisode, index: number) => {
    const fresh = next.episodes[index]
    return (
      !!fresh &&
      sameEpisode(episode, fresh) &&
      episode.part.id === fresh.part.id
    )
  }
  if (!continuous) {
    const target = previous.episodes[start]
    if (!target) return -1
    if (start === previous.index)
      return matches(target, next.index) ? next.index : -1
    return next.episodes.findIndex((_, i) => matches(target, i))
  }

  if (
    previous.index !== next.index ||
    previous.episodes.length !== next.episodes.length
  )
    return -1
  return previous.episodes.every(
    (episode, i) => i < start || matches(episode, i),
  )
    ? start
    : -1
}
