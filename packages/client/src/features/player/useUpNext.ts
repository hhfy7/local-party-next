import { useState } from 'react'
import {
  formatDuration,
  type VideoPart,
  type VideoCandidate,
} from '@local-party/shared'
import type { VideoLink } from '@local-party/shared/videoLinks'
import toast from 'react-hot-toast'
import { formatFileSize } from '@/utils/fileHelpers'

export interface QueuedFile {
  kind: 'file'
  file: File
  handle: FileSystemFileHandle | undefined
}

// A saved preview can display the catalogue, never authorize a selection.
export type VideoPreview = Omit<
  VideoCandidate,
  'candidateId' | 'selectedPartId'
> & {
  incomplete?: boolean
}

interface QueuedLink {
  kind: 'online'
  video: VideoPreview
  part: VideoPart
}

export type QueuedMovie = QueuedFile | QueuedLink

// For a different episode, only the part advertised by the collection is
// known. Keep its own BV and index, not the link that opened the collection.
export function selectedMovie(
  video: VideoPreview,
  part: VideoPart,
  index: number,
): QueuedLink {
  const { collection } = video
  const episode = collection?.episodes[index]
  if (!collection || !episode || index === collection.index)
    return { kind: 'online', video, part }
  return {
    kind: 'online',
    part,
    video: {
      provider: video.provider,
      videoId: episode.videoId,
      title: episode.title,
      ...(episode.coverUrl && { coverUrl: episode.coverUrl }),
      partLabel: video.partLabel,
      parts: episode.videoId === video.videoId ? video.parts : [part],
      collection: { ...collection, index },
    },
  }
}

export function movieLink({ video, part }: QueuedLink): VideoLink {
  return { provider: video.provider, videoId: video.videoId, partId: part.id }
}

function sameVideo(item: QueuedMovie, link: VideoLink): item is QueuedLink {
  return (
    item.kind === 'online' &&
    item.video.provider.id === link.provider.id &&
    item.video.videoId === link.videoId
  )
}

export function queuedEntry(items: QueuedMovie[], link: VideoLink) {
  return items.find(
    item => sameVideo(item, link) && item.part.id === link.partId,
  )
}

export function queuedPreview(items: QueuedMovie[], link: VideoLink) {
  // A known part of the same BV may be selected even if only another P
  // is queued. A collection entry alone may lack the other parts.
  for (const item of items) {
    if (
      sameVideo(item, link) &&
      !item.video.incomplete &&
      item.video.parts.some(p => p.id === link.partId)
    )
      return item.video
  }
  return undefined
}

export function describeMovie(item: QueuedMovie) {
  if (item.kind === 'file')
    return {
      title: item.file.name,
      detail: '本地视频 · ' + formatFileSize(item.file.size),
    }
  return {
    title: item.video.title,
    detail: [
      item.video.provider.name,
      item.part.label,
      formatDuration(item.part.durationSeconds),
    ].join(' · '),
  }
}

// Only this room's host page holds file references. Never store a temporary
// candidate, a CDN address or a blob URL in the list.
export function useUpNext(isHost: boolean, publishedFile: File | null) {
  const [items, setItems] = useState<QueuedMovie[]>([])
  const remove = (item: QueuedMovie) =>
    setItems(current => current.filter(entry => entry !== item))
  const first = (item: QueuedMovie) =>
    setItems(current => [item, ...current.filter(entry => entry !== item)])
  const add = (item: QueuedMovie) => {
    if (!isHost) return
    if (item.kind === 'online' && queuedEntry(items, movieLink(item))) {
      toast('这部影片已在待播列表中')
      return
    }
    setItems(current => [...current, item])
    toast.success('已加入待播')
  }
  if (!isHost && items.length) setItems([])
  // The local preview is visible before verification and publication. Leave
  // the entry available for retry until that exact File matches the room.
  else if (publishedFile) {
    const playing = items.find(
      entry => entry.kind === 'file' && entry.file === publishedFile,
    )
    if (playing) remove(playing)
  }
  return { items, add, remove, first }
}
