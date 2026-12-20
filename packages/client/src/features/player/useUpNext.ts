import { useLayoutEffect, useRef, useState } from 'react'
import {
  formatDuration,
  type VideoPart,
  type VideoCandidate,
} from '@local-party/shared'
import type { VideoLink } from '@local-party/shared/videoLinks'
import { playFeedback } from '@/components/ui/motion'
import { useAppStore } from '@/stores/useAppStore'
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

// Even two different local files with the same name must keep their own row.
export type QueueEntry = QueuedMovie & { queueId: number }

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
  const { collection, provider } = item.video
  return {
    title: item.video.title,
    detail: [
      provider.name,
      collection && '第 ' + (collection.index + 1) + ' 集',
      item.part.label,
      item.part.durationSeconds > 0 &&
        formatDuration(item.part.durationSeconds),
    ]
      .filter(Boolean)
      .join(' · '),
  }
}

// Only this room's host page holds file references. Never store a temporary
// candidate, a CDN address or a blob URL in the list.
export function useUpNext(isHost: boolean, publishedFile: File | null) {
  const nextId = useRef(0)
  const [items, setItems] = useState<QueueEntry[]>([])
  // A handover and its reversal can be batched into a single render.
  useLayoutEffect(() => {
    if (!isHost) return
    return useAppStore.subscribe((state, previous) => {
      if (
        previous.currentUser?.id === previous.hostId &&
        state.currentUser?.id !== state.hostId
      )
        setItems([])
    })
  }, [isHost])
  // The button remounts when the stage becomes a player. Only a new
  // addition to the host's actual list should draw attention to it.
  const trigger = useRef<HTMLButtonElement>(null)
  const count = useRef(0)
  useLayoutEffect(() => {
    const added = items.length > count.current
    count.current = items.length
    if (!added) return
    return playFeedback(
      trigger.current,
      [{ scale: '0.93' }, { scale: '1.07', offset: 0.45 }, { scale: '1' }],
      { id: 'queue-added', duration: 360, easing: 'ease-in-out' },
    )
  }, [items.length])
  const remove = (item: QueuedMovie) =>
    setItems(current => current.filter(entry => entry !== item))
  const first = (item: QueueEntry) =>
    setItems(current =>
      current.indexOf(item) > 0
        ? [item, ...current.filter(entry => entry !== item)]
        : current,
    )
  const add = (item: QueuedMovie) => {
    if (!isHost) return
    const entry = { ...item, queueId: nextId.current++ }
    setItems(current =>
      item.kind === 'online' && queuedEntry(current, movieLink(item))
        ? current
        : [...current, entry],
    )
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
  return { items, add, remove, first, trigger }
}
