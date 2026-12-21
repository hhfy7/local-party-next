import type { VideoSummary } from '@local-party/shared'
import {
  parseVideoLink,
  type ShortLink,
  type VideoLink,
} from '@local-party/shared/videoLinks'
import type { RoomState } from '../state/RoomState'
import { identifyVideo } from './registry'
import { SourceError } from './types'

// A room object belongs to exactly one screening. Entries, including pending
// lookups, must never be shared with another room that reuses the number.
class Lookups<T> {
  private entries = new Map<string, { expires: number; value: Promise<T> }>()

  read(key: string, load: () => Promise<T>) {
    const cached = this.entries.get(key)
    if (cached && cached.expires > Date.now()) return cached.value
    this.entries.delete(key)
    const value = load().catch((error: unknown) => {
      if (this.entries.get(key)?.value === value) this.entries.delete(key)
      throw error
    })
    this.entries.set(key, { expires: Date.now() + 5 * 60_000, value })
    if (this.entries.size > 32)
      this.entries.delete(this.entries.keys().next().value!)
    return value
  }
}

// A home-page preview has no screening and retains neither a short code
// nor a catalogue. Normal in-room requests still share one pending lookup.
function lookup<T>(
  rooms: WeakMap<RoomState, Lookups<T>>,
  room: RoomState | null,
  key: string,
  load: () => Promise<T>,
) {
  if (!room) return load()
  let cache = rooms.get(room)
  if (!cache) rooms.set(room, (cache = new Lookups()))
  return cache.read(key, load)
}

const mappings = new WeakMap<RoomState, Lookups<VideoLink>>()
export function expandShortLink(room: RoomState | null, link: ShortLink) {
  return lookup(mappings, room, link.host + '/' + link.code, async () => {
    const response = await fetch('https://' + link.host + '/' + link.code, {
      method: 'HEAD',
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.timeout(4000),
    })
    if (response.status >= 500 || response.status === 429)
      throw new SourceError(
        'source_unavailable',
        '无法展开短链，请重试或改发完整链接',
      )
    const target = response.headers.get('location')
    if (
      [301, 302, 303, 307, 308].includes(response.status) &&
      target &&
      /^https:\/\/(?:(?:www|m)\.)?bilibili\.com\/video\/BV[a-z0-9]{10}\/?(?:[?#]\S*)?$/i.test(
        target,
      )
    ) {
      const parsed = parseVideoLink(target)
      if (parsed.success && parsed.provider.id === 'bilibili') return parsed
    }
    throw new SourceError(
      'unsupported_source',
      '短链未指向有效的哔哩哔哩视频，请改用完整链接',
    )
  })
}

// Keep just the display fields. A cached summary can never authorize playback.
async function catalogue(link: VideoLink) {
  const video = await identifyVideo({
    ...link,
    partId: link.provider.id === 'bilibili' ? 'p1' : 'main',
  })
  return {
    videoId: video.videoId,
    title: video.title,
    ...(video.coverUrl && { coverUrl: video.coverUrl }),
    multiple: !!video.collection || video.parts.length > 1,
    multiPart: video.parts.length > 1,
    parts: video.parts.map(p => p.part),
  }
}
const catalogues = new WeakMap<
  RoomState,
  Lookups<Awaited<ReturnType<typeof catalogue>>>
>()
export async function recommendationSummary(
  room: RoomState | null,
  link: VideoLink,
): Promise<VideoSummary> {
  const { parts, ...summary } = await lookup(
    catalogues,
    room,
    link.provider.id + '/' + link.videoId,
    () => catalogue(link),
  )
  const part =
    link.partId === 'main' && parts.length === 1
      ? parts[0]
      : parts.find(p => p.id === link.partId)
  if (!part) throw new SourceError('part_missing', '未找到这个分 P，请检查链接')
  return { ...summary, part }
}
