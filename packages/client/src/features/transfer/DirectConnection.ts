import {
  ICE_OVERLAP_MS,
  MAX_ICE_RESTARTS,
  startDeadline,
  type TransferDescription,
  type TransferIceCandidate,
} from '@local-party/shared'
import { IceNegotiation } from './IceNegotiation'
import { MEMORY_TRANSFER_LIMIT } from './FileReceiver'
import { readOffset } from './resumeProtocol'
import { RTC_CONFIG } from './rtcConfig'
import type { TransferSocket } from './TransferSession'

interface Path {
  ice: IceNegotiation
  channel?: RTCDataChannel
}

interface Callbacks {
  canSelect: () => boolean
  onSelected: () => void
  onReady: (channel: RTCDataChannel, offset?: number) => void
  fileSize: number
  offset: number | undefined
  onRecovery: (recovering: boolean) => void
  onFailure: (reason: string) => void
  onStunError: (event: RTCPeerConnectionIceErrorEvent) => void
}

// One invitation and one byte stream. Only the sender selects a channel.
// The receiver may observe the channels opening in the opposite order.
export class DirectConnection {
  private current: Path
  private previous: Path | undefined
  private expiry: ReturnType<typeof startDeadline> | undefined
  private selected = false
  private raced = false
  private retiredRejections = 0
  private closed = false
  private suspended = false

  constructor(
    private socket: TransferSocket,
    private id: string,
    private sender: boolean,
    private callbacks: Callbacks,
  ) {
    this.current = this.createPath(false)
  }

  get ice() {
    return this.current.ice
  }

  get attempts() {
    return this.previous ? [this.previous.ice, this.ice] : [this.ice]
  }

  get overlapped() {
    return this.raced
  }

  get channel() {
    return this.current.channel
  }

  get rejectedCandidates() {
    return Math.min(
      999,
      this.retiredRejections +
        this.ice.rejectedCandidates +
        (this.previous?.ice.rejectedCandidates ?? 0),
    )
  }

  private live(path: Path) {
    this.expiry?.expireIfDue()
    return !this.closed && (this.current === path || this.previous === path)
  }

  private createPath(parallel: boolean): Path {
    const pc = new RTCPeerConnection(RTC_CONFIG)
    const path: Path = {
      ice: new IceNegotiation(
        pc,
        this.socket,
        this.id,
        this.sender,
        recovering => {
          if (this.current === path && !this.closed)
            this.callbacks.onRecovery(recovering)
        },
        reason => this.failed(path, reason),
        () => this.overlap(),
        parallel,
      ),
    }
    pc.onicecandidateerror = this.callbacks.onStunError
    if (this.sender) {
      try {
        this.watch(path, pc.createDataChannel('file', { ordered: true }))
      } catch (error) {
        this.dispose(path)
        throw error
      }
    } else {
      pc.ondatachannel = ({ channel }) => {
        if (!this.live(path) || path.channel) channel.close()
        else this.watch(path, channel)
      }
    }
    return path
  }

  private watch(path: Path, channel: RTCDataChannel) {
    path.channel = channel
    channel.binaryType = 'arraybuffer'
    channel.onclose = channel.onerror = () =>
      this.failed(path, '文件传输中断，请重新分享')
    if (this.sender) {
      channel.onopen = () => {
        if (!this.live(path) || this.selected || !this.callbacks.canSelect())
          return
        try {
          channel.send('select')
          this.select(path)
          this.callbacks.onSelected()
        } catch {
          this.failed(path, '无法确认文件通道，请重新分享')
        }
      }
    }
    channel.onmessage = ({ data }) => {
      if (!this.live(path) || !this.callbacks.canSelect()) return
      const offset = this.sender
        ? this.callbacks.fileSize > MEMORY_TRANSFER_LIMIT
          ? readOffset(data, this.callbacks.fileSize)
          : undefined
        : this.callbacks.offset
      if (
        this.sender
          ? !this.selected || (data !== 'ready' && offset === undefined)
          : data !== 'select'
      ) {
        this.failed(path, '文件通道确认无效，请重新分享')
        return
      }
      if (!this.sender) {
        this.select(path)
        try {
          channel.send(offset === undefined ? 'ready' : 'ready:' + offset)
        } catch {
          this.failed(path, '无法确认文件通道，请重新分享')
          return
        }
      }
      // TransferSession takes ownership of subsequent ordered messages.
      this.callbacks.onReady(channel, offset)
    }
  }

  private select(path: Path) {
    this.selected = true
    this.keep(path)
    path.ice.channelReady()
  }

  private keep(path: Path) {
    this.expiry?.cancel()
    this.expiry = undefined
    const loser = path === this.previous ? this.current : this.previous
    this.current = path
    this.previous = undefined
    if (loser) {
      this.retiredRejections += loser.ice.rejectedCandidates
      this.dispose(loser)
    }
  }

  private failed(path: Path, reason: string) {
    if (!this.live(path)) return
    if (this.previous) {
      this.keep(path === this.current ? this.previous : this.current)
      return
    }
    this.callbacks.onFailure(reason)
  }

  private overlap() {
    if (
      this.closed ||
      this.selected ||
      this.raced ||
      this.suspended ||
      this.ice.currentRound !== MAX_ICE_RESTARTS - 1
    )
      return false
    let next: Path
    try {
      next = this.createPath(true)
    } catch {
      // The offerer can still restart its existing transport.
      return false
    }
    this.raced = true
    this.ice.exhaustRetries()
    this.previous = this.current
    this.current = next
    this.callbacks.onRecovery(true)
    this.expiry = startDeadline(ICE_OVERLAP_MS, () => {
      // Only the sender decides at the boundary. A selection already sent
      // over an open channel may still be in flight to the receiver.
      if (!this.sender && this.previous?.channel?.readyState === 'open') return
      this.keep(this.current)
    })
    if (this.sender)
      void next.ice
        .sendDescription('offer', 'recheck')
        .catch(() => this.failed(next, '无法协商备用直连，请重新分享'))
    return true
  }

  applyDescription(description: TransferDescription) {
    if (this.closed || this.suspended) return
    if (description.overlap) {
      if (
        this.sender ||
        description.type !== 'offer' ||
        description.round !== MAX_ICE_RESTARTS ||
        !this.overlap()
      )
        return
    }
    if (this.raced && description.round !== this.ice.currentRound) return
    return this.ice.applyDescription(description)
  }

  addCandidate(candidate: TransferIceCandidate) {
    if (this.closed) return
    if (this.previous?.ice.currentRound === candidate.round)
      return this.previous.ice.addCandidate(candidate)
    if (this.raced && candidate.round !== this.ice.currentRound) return
    return this.ice.addCandidate(candidate)
  }

  suspend() {
    this.suspended = true
    this.ice.suspend()
    this.previous?.ice.suspend()
  }

  resume() {
    this.suspended = false
    // A brief signaling outage need not discard already negotiated paths.
    const checking = this.raced && !this.selected
    this.ice.resume(checking)
    this.previous?.ice.resume(checking)
  }

  private dispose({ ice, channel }: Path) {
    ice.close()
    if (channel) {
      channel.onopen =
        channel.onclose =
        channel.onerror =
        channel.onmessage =
          null
      channel.close()
    }
    ice.pc.onicecandidateerror = ice.pc.ondatachannel = null
    ice.pc.close()
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.keep(this.current)
    this.dispose(this.current)
  }
}
