import { useState } from 'react'
import {
  formatDuration,
  type VideoPart,
  type VideoCandidate,
} from '@local-party/shared'
import toast from 'react-hot-toast'
import { formatFileSize } from '@/utils/fileHelpers'

export interface QueuedFile {
  kind: 'file'
  file: File
  handle: FileSystemFileHandle | undefined
}

export interface QueuedLink {
  kind: 'online'
  link: string
  title: string
  provider: VideoCandidate['provider']
  part: VideoPart
}

export type QueuedMovie = QueuedFile | QueuedLink

export function describeMovie(item: QueuedMovie) {
  if (item.kind === 'file')
    return {
      title: item.file.name,
      detail: '本地视频 · ' + formatFileSize(item.file.size),
    }
  return {
    title: item.title,
    detail: [
      item.provider.name,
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
    if (item.kind === 'online' && item.provider.id === 'bilibili') {
      const url = new URL(item.link)
      url.searchParams.set('p', item.part.id.slice(1))
      item = { ...item, link: url.href }
    }
    if (
      item.kind === 'online' &&
      items.some(
        entry =>
          entry.kind === 'online' &&
          entry.link === item.link &&
          entry.part.id === item.part.id,
      )
    ) {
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
