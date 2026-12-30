import { vi } from 'vitest'
import type { Player } from '@/features/player/youtube/api'
import type { RoomMedia, PlaybackSnapshot } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'

export const id = 'M7lc1UVf-VE'
export class Frame implements Player {
  silent = false
  isMuted = () => this.silent
  mute = () => {
    this.silent = true
  }
  getVolume = () => 100
  time = 0
  duration = 100
  rate = 1
  state = 5
  url = 'https://www.youtube.com/watch?v=' + id
  getPlayerState = () => this.state
  getCurrentTime = () => this.time
  getPlaybackRate = () => this.rate
  getAvailablePlaybackRates = () => [0.5, 1, 1.5, 2]
  getDuration = () => this.duration
  getVideoUrl = () => this.url
  seekTo = vi.fn((value: number) => {
    this.time = value
  })
  cueVideoById = vi.fn((_id: string, value: number) => {
    this.time = value
    this.state = 5
  })
  setPlaybackRate = vi.fn((rate: number) => {
    this.rate = rate
  })
  playVideo = vi.fn(() => {
    this.state = 1
  })
  pauseVideo = vi.fn(() => {
    this.state = 2
  })
  destroy = vi.fn()
}

export function youtubeRoom(
  host = false,
  initial: Partial<PlaybackSnapshot> = {},
) {
  const socket = {
    id: 'me',
    connected: true,
    emit: vi.fn(),
    timeout: vi.fn().mockReturnThis(),
    emitWithAck: vi.fn().mockResolvedValue(undefined),
  }
  const playback: PlaybackSnapshot = {
    revision: 1,
    kind: 'restore',
    timestamp: 0,
    rate: 1,
    state: 'paused',
    sequence: 0,
    lastSeek: null,
    sampledAt: Date.now(),
    ...initial,
  }
  const media: RoomMedia = {
    revision: 1,
    subtitle: null,
    playback,
    source: {
      kind: 'online',
      player: 'youtube',
      provider: { id: 'youtube', name: 'YouTube' },
      videoId: id,
      title: '影片',
      part: { id: 'main', label: '点播', durationSeconds: 100 },
    },
  }
  useAppStore.setState({
    media,
    currentUser: {
      id: socket.id,
      username: '我',
      roomId: 'room',
      alias: 'A',
      clientId: 'user',
    },
    connected: true,
    hostId: host ? socket.id : 'host',
    socket: socket as unknown as ReturnType<
      typeof useAppStore.getState
    >['socket'],
    playbackReceivedAt: performance.now(),
  })
  const update = (change: Partial<PlaybackSnapshot>) =>
    useAppStore.setState(s => ({
      media: {
        ...s.media,
        playback: {
          ...s.media.playback!,
          sequence: s.media.playback!.sequence + 1,
          lastSeek:
            change.kind === 'seek'
              ? {
                  sequence: change.sequence ?? s.media.playback!.sequence + 1,
                  timestamp: change.timestamp ?? s.media.playback!.timestamp,
                }
              : s.media.playback!.lastSeek,
          ...change,
        },
      },
      playbackReceivedAt: performance.now(),
    }))
  return { socket, media, update }
}
