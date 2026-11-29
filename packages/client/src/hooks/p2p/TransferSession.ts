import type { Socket } from 'socket.io-client'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  TransferDescription,
  TransferFileInfo,
  TransferIceCandidate,
  TransferResult,
} from '@local-party/shared/src/types'
import { RTC_CONFIG } from '@/utils/p2pConstants'
import { P2P_CONNECTION_TIMEOUT } from '@/utils/timingConstants'
import { FileSender } from '@/utils/p2p/FileSender'
import { FileReceiver } from '@/utils/p2p/FileReceiver'

export type TransferSocket = Socket<ServerToClientEvents, ClientToServerEvents>
export type TransferPhase =
  | 'invited'
  | 'waiting'
  | 'connecting'
  | 'transferring'
  | 'confirming'
  | TransferResult['status']
export interface TransferView {
  id: string
  direction: 'send' | 'receive'
  file: TransferFileInfo
  peer: string
  phase: TransferPhase
  bytes: number
  reason?: string
}

export class TransferSession {
  private pc?: RTCPeerConnection
  private channel?: RTCDataChannel
  private sender?: FileSender
  private timer?: ReturnType<typeof setTimeout>
  private pendingCandidates: TransferIceCandidate[] = []
  private stopped = false
  private finished = false
  private receivedFile?: File
  private lastUpdate = 0

  constructor(
    private socket: TransferSocket,
    public view: TransferView,
    private sendSource: File | null,
    private onChange: (view: TransferView) => void,
    private onReceived: (file: File) => void,
    private onEnd: () => void,
  ) {}

  invite() {
    this.socket.emit('send_transfer_offer', this.view.id, this.view.file)
  }

  accept() {
    if (this.view.phase !== 'invited' || this.stopped) return
    try {
      this.openPeer()
      this.socket.emit('accept_transfer', this.view.id)
    } catch {
      this.fail('无法建立浏览器连接')
    }
  }

  async startSending() {
    if (this.view.phase !== 'waiting' || this.stopped) return
    try {
      const pc = this.openPeer()
      const channel = pc.createDataChannel('file', { ordered: true })
      this.watchChannel(channel)
      channel.onmessage = ({ data }) => {
        if (this.stopped) return
        const bytes = typeof data === 'string' ? Number(data) : NaN
        if (
          !Number.isSafeInteger(bytes) ||
          bytes <= this.view.bytes ||
          bytes >= this.view.file.size
        ) {
          this.fail('收到的文件进度无效，请重新分享')
          return
        }
        this.update({ bytes })
        this.watchProgress()
      }
      channel.onopen = () => {
        if (this.stopped || !this.sendSource) return
        this.connected()
        this.sender = new FileSender(
          this.sendSource,
          channel,
          pc.sctp?.maxMessageSize,
          reason => this.fail(reason),
        )
        this.sender.start()
      }
      await this.sendDescription(pc, 'offer')
    } catch {
      this.fail('无法发起 WebRTC 连接')
    }
  }

  private openPeer() {
    this.update({ phase: 'connecting' })
    this.startTimer(
      P2P_CONNECTION_TIMEOUT,
      '双方未能建立直连。可以重新分享，或各自选择同一文件继续观看。',
    )
    const pc = new RTCPeerConnection(RTC_CONFIG)
    this.pc = pc
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate || this.stopped) return
      const {
        candidate: address,
        sdpMid,
        sdpMLineIndex,
        usernameFragment,
      } = candidate
      this.socket.emit('send_ice_candidate', this.view.id, {
        candidate: address,
        sdpMid,
        sdpMLineIndex,
        usernameFragment,
      })
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed')
        this.connectionLost('P2P 连接中断，请重新分享')
    }
    if (this.view.direction === 'receive') {
      pc.ondatachannel = ({ channel }) => {
        if (this.stopped) return
        this.watchChannel(channel)
        const receiver = new FileReceiver(this.view.file)
        channel.binaryType = 'arraybuffer'
        channel.onopen = () => this.connected()
        if (channel.readyState === 'open') this.connected()
        channel.onmessage = event => {
          if (this.stopped) return
          try {
            const file = receiver.append(event.data)
            if (file) {
              this.receivedFile = file
              this.update({ bytes: file.size, phase: 'confirming' })
              this.requestEnd({ status: 'completed' })
            } else {
              this.reportProgress(channel, receiver.bytesReceived)
            }
          } catch (error) {
            this.fail(error instanceof Error ? error.message : '接收文件失败')
          }
        }
      }
    }
    return pc
  }

  private connected() {
    this.update({ phase: 'transferring' })
    this.watchProgress()
  }

  private watchChannel(channel: RTCDataChannel) {
    this.channel = channel
    channel.onclose = channel.onerror = () => {
      this.connectionLost('文件传输中断，请重新分享')
    }
  }

  private connectionLost(reason: string) {
    if (this.stopped) return
    // 最后一片入队后，对端可能已收齐并关闭通道，房间的完成通知仍在路上。
    if (this.sender?.allQueued) this.update({ phase: 'confirming' })
    else this.fail(reason)
  }

  private async sendDescription(
    pc: RTCPeerConnection,
    type: 'offer' | 'answer',
  ) {
    const description =
      type === 'offer' ? await pc.createOffer() : await pc.createAnswer()
    if (this.stopped) return
    await pc.setLocalDescription(description)
    if (!this.stopped && pc.localDescription) {
      this.socket.emit('send_transfer_description', this.view.id, {
        type,
        sdp: pc.localDescription.sdp,
      })
    }
  }

  async applyDescription(description: TransferDescription) {
    const pc = this.pc
    if (!pc || this.stopped) return
    try {
      await pc.setRemoteDescription(description)
      if (this.stopped) return
      for (const candidate of this.pendingCandidates.splice(0))
        await pc.addIceCandidate(candidate)
      if (!this.stopped && description.type === 'offer')
        await this.sendDescription(pc, 'answer')
    } catch {
      this.fail('双方未能协商连接，请重新分享')
    }
  }

  async addCandidate(candidate: TransferIceCandidate) {
    if (this.stopped) return
    if (!this.pc?.remoteDescription) {
      this.pendingCandidates.push(candidate)
      return
    }
    try {
      await this.pc.addIceCandidate(candidate)
    } catch {
      this.fail('无法应用对端的网络地址，请重新分享')
    }
  }

  private startTimer(ms: number, message: string) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.fail(message), ms)
  }

  private watchProgress() {
    this.startTimer(60_000, '传输长时间没有进展，请重新分享')
  }

  private reportProgress(channel: RTCDataChannel, bytes: number) {
    const now = performance.now()
    if (this.view.bytes > 0 && now - this.lastUpdate < 150) return
    this.lastUpdate = now
    channel.send(String(bytes))
    this.update({ bytes })
    this.watchProgress()
  }

  private update(change: Partial<TransferView>) {
    this.view = { ...this.view, ...change }
    this.onChange(this.view)
  }

  private fail(reason: string) {
    this.requestEnd({ status: 'failed', reason })
  }

  requestEnd(result: TransferResult) {
    if (this.stopped) return
    this.stopped = true
    clearTimeout(this.timer)
    this.sender?.stop()
    if (this.socket.connected) {
      this.socket.emit('end_transfer', this.view.id, result)
    } else {
      this.settle({ status: 'failed', reason: '房间连接已断开，请重新分享' })
    }
  }

  settle(result: TransferResult) {
    if (this.finished) return
    this.finished = this.stopped = true
    clearTimeout(this.timer)
    this.sender?.stop()
    if (this.channel) {
      this.channel.onclose =
        this.channel.onerror =
        this.channel.onopen =
        this.channel.onmessage =
          null
    }
    if (this.pc) {
      this.pc.onicecandidate =
        this.pc.onconnectionstatechange =
        this.pc.ondatachannel =
          null
      this.pc.close()
    }
    if (result.status === 'completed' && this.receivedFile)
      this.onReceived(this.receivedFile)
    this.receivedFile = undefined
    this.update({
      phase: result.status,
      bytes:
        result.status === 'completed' ? this.view.file.size : this.view.bytes,
      reason: result.status === 'failed' ? result.reason : undefined,
    })
    this.onEnd()
  }
}
