import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import type { Socket } from 'socket.io-client'
import { matchesRoomVideo, type OnlineSession } from '../videoIdentity'
import { report } from '@/features/room/diagnostics'
import { useAppStore } from '@/stores/useAppStore'

export type StreamStatus = 'refreshing' | 'failed' | null

// One automatic replacement per failure. A second error before the new
// stream has stayed playable requires explicit user action.
export class StreamRecovery {
  private version: number
  private automatic = true
  private stableTimer?: ReturnType<typeof setTimeout>
  private status: StreamStatus = null
  private disposed = false
  private loading?: ReturnType<typeof setTimeout>
  private readySocket?: string

  constructor(
    private video: HTMLVideoElement,
    private session: OnlineSession,
    private socket: Socket<ServerToClientEvents, ClientToServerEvents>,
    private notify: (value: StreamStatus) => void,
  ) {
    this.version = session.initialStreamVersion
  }

  get suspended() {
    return this.status !== null
  }

  get readyForPlayback() {
    return (
      !!this.readySocket &&
      this.readySocket === this.socket.id &&
      !this.suspended
    )
  }

  get needsFrame() {
    return this.readySocket !== this.socket.id
  }

  dispose() {
    this.disposed = true
    clearTimeout(this.loading)
    clearTimeout(this.stableTimer)
  }

  private current() {
    const { media, currentUser } = useAppStore.getState()
    return (
      !this.disposed &&
      this.socket.connected &&
      currentUser?.id === this.socket.id &&
      matchesRoomVideo(this.session, media)
    )
  }

  private reportRecovery(state: 'retry' | 'refreshing' | 'decoding') {
    if (!this.current()) return
    const code = this.video.error?.code
    const error =
      code === 2
        ? 'network'
        : code === 3
          ? 'decode'
          : code === 4
            ? 'format'
            : undefined
    report(
      { kind: 'stream', state, error },
      useAppStore.getState().media.revision,
    )
  }

  private setStatus(status: StreamStatus) {
    if (status)
      this.reportRecovery(status === 'failed' ? 'retry' : 'refreshing')
    this.status = status
    if (
      !this.disposed &&
      matchesRoomVideo(this.session, useAppStore.getState().media)
    )
      this.notify(status)
  }

  ready() {
    if (
      !this.current() ||
      this.suspended ||
      this.video.readyState < 2 ||
      !this.needsFrame
    )
      return
    this.readySocket = this.socket.id
    this.socket.emit('online_ready', {
      revision: useAppStore.getState().media.revision,
      duration: this.video.duration,
    })
    clearTimeout(this.stableTimer)
    this.stableTimer = setTimeout(() => {
      this.automatic = true
    }, 5000)
  }

  failed() {
    if (this.status === 'refreshing' && !this.loading) return
    clearTimeout(this.stableTimer)
    this.readySocket = undefined
    clearTimeout(this.loading)
    this.loading = undefined
    if (this.current())
      this.socket.emit('online_ready', {
        revision: useAppStore.getState().media.revision,
        duration: null,
      })
    if (!this.automatic || this.video.error?.code === 3)
      this.setStatus('failed')
    else void this.retry()
  }

  loaded() {
    if (!this.loading || this.video.readyState < 2) return
    clearTimeout(this.loading)
    this.loading = undefined
    this.setStatus(null)
  }

  async retry() {
    if (this.status === 'refreshing') return
    this.automatic = false
    if (!this.current()) return this.setStatus('failed')
    this.setStatus('refreshing')
    const connection = this.socket.id
    const { revision } = useAppStore.getState().media
    try {
      const result = await this.socket
        .timeout(12000)
        .emitWithAck('refresh_stream', { revision, version: this.version })
      if (this.disposed) return
      if (
        !this.current() ||
        connection !== this.socket.id ||
        !result.success ||
        result.stream.version <= this.version
      )
        return this.setStatus('failed')
      this.version = result.stream.version
      // Resolving a URL does not guarantee that the CDN will return any data.
      this.loading = setTimeout(() => {
        this.loading = undefined
        this.setStatus('failed')
      }, 15000)
      this.reportRecovery('decoding')
      this.video.src = result.stream.url
    } catch {
      if (!this.disposed) this.setStatus('failed')
    }
  }
}
