import { report } from '@/features/room/diagnostics'
import type { Socket } from 'socket.io-client'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  TransferDescription,
  TransferFileInfo,
  TransferIceCandidate,
  TransferResult,
  FailureKind,
  TransferStep,
} from '@local-party/shared'
import { createRandomId } from '@/utils/randomId'
import { RTC_CONFIG } from '@/features/transfer/rtcConfig'
import { FileSender } from '@/features/transfer/FileSender'
import {
  FileReceiver,
  ReceiveError,
  RECEIVE_WINDOW,
  type ReceivedVideo,
} from '@/features/transfer/FileReceiver'

const P2P_CONNECTION_TIMEOUT = 45_000

export type TransferSocket = Socket<ServerToClientEvents, ClientToServerEvents>
export type TransferPhase =
  | 'invited'
  | 'waiting'
  | 'preparing'
  | 'queued'
  | 'connecting'
  | 'transferring'
  | 'confirming'
  | 'settling'
  | TransferResult['status']
export interface TransferView {
  id: string
  direction: 'send' | 'receive'
  file: TransferFileInfo
  peerId?: string
  revision: number
  phase: TransferPhase
  bytes: number
  bytesPerSecond?: number
  reason?: string
  details?: string
}

export class TransferSession {
  private pc?: RTCPeerConnection
  private channel?: RTCDataChannel
  private sender?: FileSender
  private timer?: ReturnType<typeof setTimeout>
  private pendingCandidates: TransferIceCandidate[] = []
  private readonly receiveLife = new AbortController()
  private receiver?: FileReceiver
  private receivedFile?: ReceivedVideo
  private writeQueue = Promise.resolve()
  private firstChunk?: number
  private pendingBytes = 0
  private progressTimer?: ReturnType<typeof setTimeout>
  private lastUpdate = 0
  private rateAt = 0
  private rateBytes = 0
  private progressReport?: ReturnType<typeof setInterval>
  private stallTimer?: ReturnType<typeof setTimeout>
  private stalled = false
  private lastWritten = 0

  private observeStep() {
    const { phase, id, revision } = this.view
    if (this.view.direction !== 'receive') return
    if (
      ![
        'invited',
        'preparing',
        'connecting',
        'transferring',
        'confirming',
      ].includes(phase)
    )
      return
    report(
      {
        kind: 'receive',
        transferId: id,
        step: phase as TransferStep,
        bytes: this.receiver?.bytesReceived ?? 0,
        stalled: this.stalled,
      },
      revision,
    )
  }

  private wrote() {
    this.lastWritten = performance.now()
    if (this.stalled) {
      this.stalled = false
      this.observeStep()
    }
    if (this.stallTimer) return
    const check = () => {
      if (this.view.phase !== 'transferring') return
      const remaining = 15000 - (performance.now() - this.lastWritten)
      if (remaining > 0) this.stallTimer = setTimeout(check, remaining)
      else {
        this.stallTimer = undefined
        this.stalled = true
        this.observeStep()
      }
    }
    this.stallTimer = setTimeout(check, 15000)
  }

  private get terminal() {
    return ['completed', 'rejected', 'cancelled', 'failed'].includes(
      this.view.phase,
    )
  }
  private get stopped() {
    return this.terminal || this.view.phase === 'settling'
  }

  constructor(
    private socket: TransferSocket,
    public view: TransferView,
    private sendSource: File | null,
    private onChange: (view: TransferView) => void,
    private onReceived: (video: ReceivedVideo) => void,
    private onEnd: () => void,
  ) {}

  waitForAcceptance() {
    this.startTimer(120_000, '分享邀请已超时')
  }

  async accept(chooseDestination = false) {
    if (this.view.phase !== 'invited' || this.stopped) return
    this.update({ phase: 'preparing', reason: undefined })
    try {
      let destination: FileSystemFileHandle | undefined
      if (chooseDestination) {
        if (!window.showSaveFilePicker)
          throw new Error('当前浏览器无法选择保存位置，可使用普通接收')
        try {
          destination = await window.showSaveFilePicker({
            suggestedName: this.view.file.name,
          })
        } catch (error) {
          if (!this.stopped) {
            const name = error instanceof Error ? error.name : 'UnknownError'
            this.update({
              phase: 'invited',
              reason:
                name === 'AbortError'
                  ? undefined
                  : `无法选择保存位置（${name}），可点“接受”使用浏览器存储`,
            })
          }
          return
        }
      }
      if (this.stopped) return
      const receiver = await FileReceiver.open(
        this.view.file,
        createRandomId(),
        destination,
        this.receiveLife.signal,
      )
      if (this.stopped) {
        await receiver.dispose()
        return
      }
      this.receiver = receiver
      this.socket.emit('accept_transfer', this.view.id)
    } catch (error) {
      this.fail(
        error instanceof Error ? error.message : '无法准备接收文件',
        error instanceof ReceiveError ? error.category : 'storage',
      )
    }
  }

  queue() {
    if (this.stopped) return
    clearTimeout(this.timer)
    this.update({ phase: 'queued' })
  }

  startReceiving() {
    if (this.stopped || this.view.phase !== 'queued' || !this.receiver) return
    try {
      this.openPeer()
    } catch {
      this.fail(
        '接收设备无法建立 WebRTC 连接，请换用支持直连的浏览器或打开同一影片',
      )
    }
  }

  async startSending() {
    if (this.view.phase !== 'queued' || this.stopped) return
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
          bytes > this.view.file.size ||
          !this.sender?.acknowledge(bytes)
        ) {
          this.fail('收到的文件进度无效，请重新分享')
          return
        }
        this.update({
          bytes,
          phase: bytes === this.view.file.size ? 'confirming' : 'transferring',
        })
        this.watchProgress()
      }
      channel.onopen = () => {
        if (this.stopped || !this.sendSource) return
        this.connected()
        this.sender = new FileSender(
          this.sendSource,
          channel,
          pc.sctp?.maxMessageSize,
          (reason, kind) => this.fail(reason, kind),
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
        const receiver = this.receiver
        if (!receiver) {
          this.fail('接收准备未完成')
          return
        }
        channel.binaryType = 'arraybuffer'
        channel.onopen = () => this.connected()
        if (channel.readyState === 'open') this.connected()
        channel.onmessage = event => {
          if (this.stopped) return
          const chunk = event.data
          if (!(chunk instanceof ArrayBuffer || chunk instanceof Blob)) {
            this.fail('收到非二进制分片，请重新分享')
            return
          }
          const length = chunk instanceof Blob ? chunk.size : chunk.byteLength
          this.firstChunk ??= length
          if (!length || this.pendingBytes + length > RECEIVE_WINDOW) {
            this.fail(
              length
                ? '未写入的分片超过接收窗口，请重新分享'
                : '收到空分片，请重新分享',
            )
            return
          }
          this.pendingBytes += length
          this.writeQueue = this.writeQueue.then(async () => {
            if (this.stopped) return
            try {
              const before = receiver.bytesReceived
              const received = await receiver.append(
                chunk instanceof Blob ? await chunk.arrayBuffer() : chunk,
                () => {
                  if (!this.stopped)
                    this.update({
                      bytes: receiver.bytesReceived,
                      phase: 'confirming',
                    })
                },
              )
              if (this.stopped) {
                if (received) await received.release()
                return
              }
              if (
                receiver.bytesReceived > before &&
                this.view.phase === 'transferring'
              )
                this.wrote()
              this.watchProgress()
              if (received) {
                this.receivedFile = received
                clearTimeout(this.progressTimer)
                this.requestEnd({ status: 'completed' })
              } else this.reportProgress(channel, receiver)
            } catch (error) {
              this.fail(
                error instanceof Error ? error.message : '接收文件失败',
                error instanceof ReceiveError ? error.category : 'protocol',
              )
            } finally {
              this.pendingBytes -= length
            }
          })
        }
      }
    }
    return pc
  }

  private connected() {
    this.rateAt = performance.now()
    this.rateBytes = this.view.bytes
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
    else this.fail(reason, 'connection')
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
    this.timer = setTimeout(() => this.fail(message, 'timeout'), ms)
  }

  private watchProgress() {
    this.startTimer(60_000, '传输长时间没有进展，请重新分享')
  }

  private reportProgress(channel: RTCDataChannel, receiver: FileReceiver) {
    const flush = () => {
      this.progressTimer = undefined
      if (this.stopped || receiver.bytesReceived <= this.view.bytes) return
      const bytes = receiver.bytesReceived
      try {
        channel.send(String(bytes))
        this.lastUpdate = performance.now()
        this.update({ bytes })
      } catch {
        this.fail('无法确认接收进度')
      }
    }
    if (!this.view.bytes || performance.now() - this.lastUpdate >= 150) {
      clearTimeout(this.progressTimer)
      flush()
    } else if (!this.progressTimer) {
      this.progressTimer = setTimeout(
        flush,
        Math.max(0, 150 - (performance.now() - this.lastUpdate)),
      )
    }
  }

  private update(change: Partial<TransferView>) {
    if (
      change.bytes !== undefined &&
      change.bytes > this.view.bytes &&
      this.rateAt
    ) {
      const now = performance.now()
      const elapsed = (now - this.rateAt) / 1000
      if (elapsed > 0.05) {
        const rate = (change.bytes - this.rateBytes) / elapsed
        change.bytesPerSecond = this.view.bytesPerSecond
          ? this.view.bytesPerSecond * 0.65 + rate * 0.35
          : rate
        this.rateAt = now
        this.rateBytes = change.bytes
      }
    }
    const changed = change.phase && change.phase !== this.view.phase
    this.view = { ...this.view, ...change }
    if (changed && this.view.direction === 'receive') {
      clearInterval(this.progressReport)
      clearTimeout(this.stallTimer)
      this.stallTimer = undefined
      this.stalled = false
      if (change.phase === 'transferring') {
        this.wrote()
        this.progressReport = setInterval(() => this.observeStep(), 10000)
      }
      this.observeStep()
    }
    this.onChange(this.view)
  }

  private fail(
    reason: string,
    failure: FailureKind = this.view.phase === 'connecting'
      ? 'connection'
      : 'unknown',
  ) {
    if (this.stopped) return
    const stages: Partial<Record<TransferPhase, string>> = {
      invited: '邀请',
      waiting: '等待接受',
      preparing: '准备存储',
      queued: '排队',
      connecting: '建立直连',
      transferring: '传输',
      confirming: '校验',
    }
    const side = this.view.direction === 'receive' ? '接收端' : '发送端'
    const bytes = this.receiver?.bytesReceived ?? this.view.bytes
    const first = this.firstChunk ?? this.sender?.firstChunk
    const limit = this.pc?.sctp?.maxMessageSize
    const diagnostic = [
      `${side} · ${stages[this.view.phase] ?? '传输'} · 已确认 ${bytes} / ${this.view.file.size} B`,
      `首片 ${first === undefined ? '未观察到' : first + ' B'} · 通道上限 ${limit ? limit + ' B' : '未知'}`,
    ]
    this.requestEnd({
      status: 'failed',
      reason,
      failure,
      step:
        this.view.phase === 'waiting'
          ? 'invited'
          : (this.view.phase as TransferStep),
      details: diagnostic.join('\n'),
    })
  }

  requestEnd(result: TransferResult) {
    if (this.stopped) return
    if (result.status !== 'completed') this.receiveLife.abort()
    this.update({ phase: 'settling' })
    clearTimeout(this.timer)
    clearTimeout(this.progressTimer)
    this.sender?.stop()
    if (this.socket.connected) {
      this.socket.emit('end_transfer', this.view.id, result)
      this.timer = setTimeout(
        () =>
          this.settle({
            status: 'failed',
            reason: '未收到房间的结束确认，请重新分享',
          }),
        8000,
      )
    } else {
      this.settle({ status: 'failed', reason: '房间连接已断开，请重新分享' })
    }
  }

  settle(result: TransferResult) {
    if (this.terminal) return
    if (result.status !== 'completed') this.receiveLife.abort()
    clearTimeout(this.timer)
    clearTimeout(this.progressTimer)
    this.sender?.stop()
    if (this.channel) {
      this.channel.onclose =
        this.channel.onerror =
        this.channel.onopen =
        this.channel.onmessage =
          null
      this.channel.close()
    }
    if (this.pc) {
      this.pc.onicecandidate =
        this.pc.onconnectionstatechange =
        this.pc.ondatachannel =
          null
      this.pc.close()
    }
    const received = this.receivedFile
    this.receivedFile = undefined
    this.pendingCandidates = []
    this.update({
      phase: result.status,
      bytes:
        result.status === 'completed' ? this.view.file.size : this.view.bytes,
      reason: result.status === 'failed' ? result.reason : undefined,
      details: result.status === 'failed' ? result.details : undefined,
    })
    void this.writeQueue.then(() => this.receiver?.dispose()).catch(() => {})
    this.onEnd()
    if (received) {
      if (result.status === 'completed') this.onReceived(received)
      else void received.release()
    }
  }
}
