import { ResumeUnavailable, type ResumeRequest } from './resumeSink'
import { payload } from './resumeProtocol'
import { report } from '@/features/room/diagnostics'
import type { Socket } from 'socket.io-client'
import {
  ICE_LAN_HINT,
  startDeadline,
  STUN_SERVERS,
  TRANSFER_OFFER_TIMEOUT,
  TRANSFER_REJOIN_MS,
  type IceStatus,
  type IceReceipt,
} from '@local-party/shared'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  TransferDescription,
  TransferFileInfo,
  TransferIceCandidate,
  TransferResult,
  Diagnostic,
  FailureKind,
  TransferStep,
} from '@local-party/shared'
import { createRandomId } from '@/utils/randomId'
import { FileSender } from '@/features/transfer/FileSender'
import { SAMPLE_PERIOD, TransferSamples } from './transferSamples'
import { transferOutcome } from './transferOutcome'
import { DirectConnection } from './DirectConnection'
import { inspectTransfer } from './transferDiagnostics'
import { IceTraceRecorder } from './iceTrace'
import { channelLabel, iceReport } from './iceReport'
import type { IceNegotiation } from './IceNegotiation'
import {
  canChooseDestination,
  FileReceiver,
  ReceiveError,
  type ReceivedVideo,
} from '@/features/transfer/FileReceiver'

const P2P_CONNECTION_TIMEOUT = 45_000
const CONFIRMATION_TIMEOUT = 8_000
const STAGING_TIMEOUT = 30_000
const SLOW_AFTER = 15_000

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
  | 'awaiting'
  | 'discarded'
  | 'saved'
  | TransferResult['status']
export interface TransferView {
  id: string
  direction: 'send' | 'receive'
  file: TransferFileInfo
  peerId?: string
  revision: number
  phase: TransferPhase
  bytes: number
  reused?: number
  // Display only until both sides agree on an offset.
  staged?: number | undefined
  bytesPerSecond?: number | undefined
  localDetails?: string | undefined
  iceDetails?: string | undefined
  fileError?: string
  wakeLock?: string
  reason?: string | undefined
  details?: string | undefined
  delay?: string | undefined
  recovery?: 'ice' | 'room' | undefined
}

export class TransferSession {
  private connection: DirectConnection | undefined

  private get ice() {
    return this.connection?.ice
  }

  private get pc() {
    return this.ice?.pc
  }

  private sender?: FileSender
  private deadline: ReturnType<typeof startDeadline> | undefined
  private roomTimer: ReturnType<typeof startDeadline> | undefined
  private awaitingTimer?: ReturnType<typeof setTimeout>
  private disconnected = false
  private discardPartial = false
  private readonly receiveLife = new AbortController()
  private receiver?: FileReceiver
  private receivedFile: ReceivedVideo | undefined
  private finalized = false
  private renderTimer: ReturnType<typeof setTimeout> | undefined
  private lastRender = 0
  private samples: TransferSamples | undefined

  private progressReport?: ReturnType<typeof setInterval>
  private stallTimer: ReturnType<typeof setTimeout> | undefined
  private lastProgressAt = 0
  private lastWritten = 0
  private stunErrors: IceStatus['errors'] = []
  private trace?: IceTraceRecorder
  private lastTrace = ''
  private overlap = false
  private lastChecks:
    (Pick<IceStatus, 'round' | 'checks'> & { at: number }) | undefined

  private reportIce() {
    const { ice, pc, socket } = this
    if (
      !ice ||
      !pc ||
      this.stopped ||
      this.roomTimer ||
      !socket.connected ||
      this.disconnected
    )
      return
    const round = ice.currentRound
    const sample =
      this.lastChecks?.round === round ? this.lastChecks : undefined
    socket.emit('report_ice_status', this.view.id, {
      round,
      ice: pc.iceConnectionState,
      rejected: this.connection?.rejectedCandidates ?? 0,
      errors: [...this.stunErrors],
      ...(sample?.checks && {
        checks: sample.checks,
        sampleAgeMs: Math.round(performance.now() - sample.at),
      }),
    })
  }

  private sendTrace(rejoin = false) {
    if (
      !this.trace ||
      this.stopped ||
      this.roomTimer ||
      !this.socket.connected ||
      this.disconnected
    )
      return
    // Both live paths can finish sampling in the same tick. Share only
    // changed evidence, except after rejoining when a report may be lost.
    if (this.connection)
      this.trace.data.rejected = this.connection.rejectedCandidates
    const snapshot = JSON.stringify(this.trace.data)
    if (!rejoin && snapshot === this.lastTrace) return
    this.lastTrace = snapshot
    this.socket.emit('report_ice_trace', this.view.id, this.trace.data)
  }

  private samplePaths(report: boolean) {
    if (!this.connection || this.roomTimer) return
    for (const ice of this.connection.attempts) {
      if (ice.descriptionsReady) void this.sampleIce(ice, report)
      else if (report && this.ice === ice) this.reportIce()
    }
  }

  private async sampleIce(ice: IceNegotiation, report: boolean) {
    const { trace } = this
    if (!trace) return
    const pc = ice.pc
    const round = ice.currentRound
    const ready = !!trace.data.ready
    trace.candidates(round, pc.localDescription?.sdp ?? '')
    const at = performance.now()
    try {
      const stats = await pc.getStats()
      if (
        round !== ice.currentRound ||
        this.stopped ||
        !this.connection?.attempts.includes(ice) ||
        ready !== !!trace.data.ready
      )
        return
      const checks = trace.sample(round, stats)
      // Overlapping getStats calls may resolve out of order. Keep their
      // evidence in the trace, but report the newest usable observation.
      if (
        checks &&
        this.ice === ice &&
        (this.lastChecks?.round !== round || this.lastChecks.at <= at)
      )
        this.lastChecks = { round, checks, at }
    } catch {
      // Some browsers do not provide WebRTC stats. Keep the ICE observations.
    }
    if (
      this.stopped ||
      round !== ice.currentRound ||
      !this.connection?.attempts.includes(ice)
    )
      return
    this.sendTrace()
    if (report && this.ice === ice && this.view.phase === 'connecting')
      this.reportIce()
  }

  private mark(mark: Extract<Diagnostic, { kind: 'send' }>['mark']) {
    report({ kind: 'send', transferId: this.view.id, mark }, this.view.revision)
  }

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
    const wait =
      this.view.delay && phase === 'transferring' ? this.inspect() : undefined
    report(
      {
        kind: 'receive',
        ...(this.view.reused && { reused: this.view.reused }),
        ...(this.receiver &&
          this.receiver.bytesQueued > (this.receiver.initialOffset ?? 0) && {
            arrived: true,
          }),
        ...(this.receivedFile && { committed: true }),
        ...(wait && {
          noWriteMs: Math.round(performance.now() - this.lastProgressAt),
          checkpoint: wait.checkpoint,
        }),
        transferId: id,
        step: phase as TransferStep,
        bytes: phase === 'connecting' ? 0 : (this.receiver?.bytesReceived ?? 0),
        stalled: phase === 'transferring' && !!this.view.delay,
      },
      revision,
    )
  }

  private inspect() {
    if (!this.pc) return
    return inspectTransfer(
      this.view,
      this.pc,
      this.connection?.channel,
      this.sender,
      this.receiver,
      this.stunErrors,
    )
  }

  private watchDelay() {
    this.lastProgressAt = performance.now()
    if (this.view.delay) {
      this.update({ delay: undefined })
      if (this.view.phase === 'transferring') this.observeStep()
    }
    if (this.stallTimer) return
    const check = () => {
      const remaining = SLOW_AFTER - (performance.now() - this.lastProgressAt)
      if (remaining > 0) {
        // Get evidence before an ICE restart can replace the first pairs.
        const connecting = this.view.phase === 'connecting'
        if (connecting) this.samplePaths(false)
        this.stallTimer = setTimeout(
          check,
          connecting ? Math.min(remaining, 5_000) : remaining,
        )
        return
      }
      if (this.stopped) return
      const snapshot = this.inspect()
      if (!snapshot) return
      if (this.view.delay !== snapshot.observation) {
        const started = !this.view.delay
        this.update({ delay: snapshot.observation })
        if (started && this.view.phase === 'transferring') this.observeStep()
      }
      if (this.view.phase === 'connecting') {
        this.ice?.retryInitialCheck(
          performance.now() - this.lastProgressAt,
          snapshot,
        )
        this.samplePaths(true)
      }
      // ICE gathering or a pending write can advance without an acknowledgement.
      this.stallTimer = setTimeout(check, 5_000)
    }
    this.stallTimer = setTimeout(
      check,
      this.view.phase === 'connecting' ? 5_000 : SLOW_AFTER,
    )
  }

  private get stopped() {
    return (
      this.finalized ||
      this.view.phase === 'settling' ||
      this.view.phase === 'awaiting'
    )
  }

  // A channel event or a file operation can finish ahead of a delayed timer.
  // Check both windows before sending bytes, renewing progress or committing.
  private canProgress = () =>
    !this.stopped &&
    !this.roomTimer?.expireIfDue() &&
    !this.deadline?.expireIfDue()

  constructor(
    private socket: TransferSocket,
    public view: TransferView,
    private sendSource: File | null,
    private onChange: (view: TransferView) => void,
    private onReceived: (video: ReceivedVideo) => boolean,
    private onEnd: () => void,
    private rebind?: () => boolean,
    private scope?: ResumeRequest['scope'],
  ) {}

  waitForAcceptance() {
    this.startTimer(TRANSFER_OFFER_TIMEOUT, '分享邀请已超时')
  }

  async accept(
    chooseDestination = false,
    decision?: ResumeRequest['decision'],
  ) {
    if (this.view.phase !== 'invited' || !this.canProgress()) return
    this.update({
      phase: 'preparing',
      staged: decision?.action === 'continue' ? decision.bytes : undefined,
      reason:
        decision?.action === 'continue' ? '正在校验已接收的部分…' : undefined,
    })
    try {
      if (decision && !this.scope)
        throw new ResumeUnavailable('无法确认本次分享，请房主重新邀请。')
      let destination: FileSystemFileHandle | undefined
      if (chooseDestination) {
        if (!window.showSaveFilePicker)
          throw new Error('当前浏览器无法选择保存位置，可使用普通接收')
        try {
          destination = await window.showSaveFilePicker({
            suggestedName: this.view.file.name,
          })
        } catch (error) {
          if (this.canProgress()) {
            const name =
              error instanceof DOMException || error instanceof Error
                ? error.name
                : 'UnknownError'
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
      if (!this.canProgress()) return
      const receiver = await FileReceiver.open(
        this.view.file,
        createRandomId(),
        destination,
        this.receiveLife.signal,
        this.scope && {
          scope: this.scope,
          transferId: this.view.id,
          ...(decision && {
            decision,
            onVerified: (percent: number) => {
              if (this.view.phase === 'preparing' && this.canProgress())
                this.update({
                  reason: '正在校验已接收的部分 · ' + percent + '%',
                })
            },
          }),
        },
      )
      if (!this.canProgress()) {
        await receiver.dispose(!this.discardPartial)
        return
      }
      if (receiver.resumeExpired) {
        await receiver.dispose()
        throw new ResumeUnavailable('本机暂存已到期，请从头接收。')
      }
      this.receiver = receiver
      this.lastWritten = receiver.bytesReceived
      this.socket.emit('accept_transfer', this.view.id)
    } catch (error) {
      if (!this.canProgress()) return
      if (decision?.action === 'continue' && error instanceof ReceiveError) {
        this.update({
          phase: 'invited',
          reason:
            error.category === 'quota'
              ? '暂存空间不足，请释放空间后重试。'
              : '无法读取本机暂存，请重试或从头接收。',
        })
        return
      }
      if (error instanceof ResumeUnavailable) {
        this.update({ phase: 'invited', reason: error.message })
        return
      }
      if (
        error instanceof ReceiveError &&
        (chooseDestination || canChooseDestination(this.view.file.size))
      ) {
        // No acceptance was sent. The original invitation and its deadline still apply.
        this.update({
          phase: 'invited',
          reason: chooseDestination
            ? error.message + '也可以点“接受”使用浏览器存储。'
            : error.category === 'quota'
              ? '浏览器临时存储空间不足，请释放空间后重试，或点“选择保存位置并接收”。'
              : '无法使用浏览器临时存储，可点“选择保存位置并接收”。',
        })
        return
      }
      this.fail(
        error instanceof Error ? error.message : '无法准备接收文件',
        error instanceof ReceiveError ? error.category : 'storage',
      )
    }
  }

  queue() {
    if (
      this.stopped ||
      (this.view.direction === 'receive'
        ? this.view.phase !== 'preparing' || !this.receiver
        : this.view.phase !== 'waiting')
    )
      return
    if (this.deadline?.expireIfDue()) return
    this.deadline?.cancel()
    this.deadline = undefined
    this.update({
      phase: 'queued',
      staged: this.receiver?.initialOffset || undefined,
      reason: undefined,
    })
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
      await this.openPeer().ice.sendDescription('offer')
    } catch {
      this.fail('无法发起 WebRTC 连接')
    }
  }

  private openPeer() {
    this.trace = new IceTraceRecorder()
    this.update({ phase: 'connecting' })
    this.startTimer(P2P_CONNECTION_TIMEOUT, '建立直连超时')
    this.watchDelay()
    this.connection = new DirectConnection(
      this.socket,
      this.view.id,
      this.view.direction === 'send',
      {
        canSelect: this.canProgress,
        onStunError: ({ errorCode: code, url, errorText }) => {
          if (
            this.stopped ||
            !Number.isInteger(code) ||
            code < 300 ||
            code > 799
          )
            return
          const server = STUN_SERVERS.findIndex(entry => entry === url)
          if (
            this.stunErrors.length >= 8 ||
            this.stunErrors.some(e => e.server === server && e.code === code)
          )
            return
          this.stunErrors.push({
            server,
            code,
            ...(errorText && { text: errorText.slice(0, 512) }),
          })
          this.reportIce()
        },
        onSelected: () => this.mark('selectedAt'),
        fileSize: this.view.file.size,
        offset: this.receiver?.initialOffset,
        onReady: (channel, offset) => this.connected(channel, offset),
        onRecovery: recovering => {
          if (this.stopped || this.roomTimer) return
          this.sender?.setPaused(recovering)
          this.update({ recovery: recovering ? 'ice' : undefined })
        },
        onFailure: reason => this.connectionLost(reason),
      },
    )
    return this.connection
  }

  private connected(channel: RTCDataChannel, offset?: number) {
    if (this.stopped || this.view.phase !== 'connecting') return
    const { ice, trace } = this
    if (ice && trace) {
      trace.candidates(ice.currentRound, ice.pc.localDescription?.sdp ?? '')
      trace.ready(ice.currentRound)
      this.sendTrace()
      void this.sampleIce(ice, false)
    }
    this.update({
      phase: 'transferring',
      iceDetails:
        ice && channelLabel(ice.currentRound, !!this.connection?.overlapped),
      ...(offset && { bytes: offset, reused: offset }),
      recovery: this.roomTimer ? 'room' : undefined,
    })
    this.watchProgress()
    if (this.view.direction === 'receive') {
      this.receiveOn(channel)
      return
    }
    this.mark('readyAt')
    if (!this.sendSource) return this.fail('无法读取视频文件')
    channel.onmessage = ({ data }) => {
      if (!this.canProgress()) return
      const bytes =
        typeof data === 'string' && /^[1-9]\d{0,9}$/.test(data)
          ? Number(data)
          : NaN
      if (
        !Number.isSafeInteger(bytes) ||
        bytes <= this.view.bytes ||
        bytes > this.view.file.size ||
        !this.sender?.acknowledge(bytes)
      ) {
        this.fail('收到的文件进度无效，请重新分享')
        return
      }
      if (this.view.bytes === (offset ?? 0)) this.mark('acknowledgedAt')
      this.samples?.progress()
      this.update({
        bytes,
        phase: bytes === this.view.file.size ? 'confirming' : 'transferring',
      })
      this.watchProgress()
    }

    this.sender = new FileSender(
      this.sendSource,
      channel,
      this.pc?.sctp?.maxMessageSize,
      (reason, kind) => this.fail(reason, kind),
      () => this.mark('submittedAt'),
      offset,
    )
    this.startSamples(this.sender)
    this.sender.setPaused(!!this.view.recovery)
    this.sender.start(this.canProgress)
  }

  private receiveOn(channel: RTCDataChannel) {
    const receiver = this.receiver
    if (!receiver) {
      this.fail('接收准备未完成')
      return
    }
    this.startSamples(receiver)
    channel.onmessage = event => {
      if (!this.canProgress()) return
      const first = receiver.bytesQueued === (receiver.initialOffset ?? 0)
      const data =
        receiver.initialOffset === undefined
          ? event.data
          : payload(event.data, receiver.bytesQueued)
      if (!data) return this.fail('收到的分片位置无效，请重新分享', 'protocol')
      receiver.enqueue(
        data,
        () => {
          if (!this.canProgress()) return
          this.ice?.close()
          this.samples?.progress()
          this.update({
            bytes: receiver.bytesReceived,
            phase: 'confirming',
            recovery: this.roomTimer ? 'room' : undefined,
          })
          this.watchProgress()
        },
        video => {
          // IndexedDB can buffer several chunks before committing a batch.
          if (!video && receiver.bytesReceived > this.lastWritten) {
            if (this.lastWritten === (receiver.initialOffset ?? 0))
              this.observeStep()
            this.lastWritten = receiver.bytesReceived
            this.samples?.progress()
            this.watchProgress()
          }
          if (video) {
            this.receivedFile = video
            this.observeStep()
            if (!this.roomTimer) this.requestEnd({ status: 'completed' })
          } else {
            receiver.acknowledge(bytes => {
              if (!this.canProgress() || receiver.allQueued) return
              try {
                channel.send(String(bytes))
                this.update({ bytes })
              } catch {
                this.fail('无法确认接收进度')
              }
            })
          }
        },
        (reason, kind) => this.fail(reason, kind ?? 'protocol'),
        this.canProgress,
      )
      if (first && receiver.bytesQueued > 0) {
        this.trace?.firstChunk()
        this.sendTrace()
        this.observeStep()
      }
    }
  }

  private connectionLost(reason: string) {
    if (this.stopped) return
    if (this.connection?.channel?.readyState === 'closed')
      this.samples?.sample('closed')
    // 最后一片入队后，对端可能已收齐并关闭通道，房间的完成通知仍在路上。
    if (this.receiver?.allQueued) return
    if (this.sender?.allQueued) {
      this.ice?.close()
      if (this.view.phase !== 'confirming') {
        this.update({
          phase: 'confirming',
          recovery: this.roomTimer ? 'room' : undefined,
        })
        this.watchDelay()
      }
      return
    }
    if (this.view.phase === 'connecting') this.fail(reason, 'connection', true)
    else this.fail(reason, 'connection')
  }

  applyDescription(description: TransferDescription) {
    return this.connection?.applyDescription(description)
  }

  addCandidate(candidate: TransferIceCandidate) {
    return this.connection?.addCandidate(candidate)
  }

  restartIce(round: number) {
    if (this.view.direction === 'send') this.ice?.restart(round, 'peer')
  }

  interruptRoom(local: boolean) {
    if (this.finalized) return
    if (
      this.stopped ||
      !this.ice ||
      (local && this.view.phase === 'confirming')
    ) {
      if (local)
        this.settle({ status: 'failed', reason: '房间连接已断开，请重新分享' })
      return
    }
    if (local) this.disconnected = true
    if (this.roomTimer) return
    this.sender?.setPaused(true)
    this.connection?.suspend()
    this.update({ recovery: 'room' })
    // The server holds the slot for five seconds. Allow for notification latency.
    this.roomTimer = startDeadline(TRANSFER_REJOIN_MS + 3_000, () => {
      this.fail('未能及时恢复房间连接，请重新分享', 'disconnected')
    })
  }

  // A writer close cannot be aborted. The network session can already be
  // over while the local saved/discarded outcome is still pending.
  get awaitingLocalCommit() {
    return this.finalized && this.view.phase === 'settling'
  }

  rejoinRoom(peerId: string) {
    if (this.stopped || !this.roomTimer || !this.socket.connected) return
    if (this.roomTimer.expireIfDue()) return
    if (this.disconnected && this.rebind && !this.rebind()) {
      this.disconnected = false
      this.requestEnd({ status: 'cancelled' })
      return
    }
    this.roomTimer.cancel()
    this.roomTimer = undefined
    this.disconnected = false
    this.update({ peerId, recovery: undefined })
    if (this.trace?.data.attempts.length) this.sendTrace(true)
    if (this.receivedFile) this.requestEnd({ status: 'completed' })
    else this.connection?.resume()
  }

  private stopRecovery() {
    this.roomTimer?.cancel()
    this.roomTimer = undefined
    if (this.view.phase === 'connecting') this.closePeer()
    else this.ice?.close()
  }

  private startTimer(ms: number, message: string) {
    this.deadline?.cancel()
    this.deadline = startDeadline(ms, () =>
      this.fail(message, 'timeout', !!this.pc),
    )
  }

  private watchProgress() {
    this.watchDelay()
    this.startTimer(60_000, '传输超时')
  }

  private render = () => {
    this.renderTimer = undefined
    this.lastRender = performance.now()
    this.onChange(this.view)
  }

  private startSamples(stream: FileSender | FileReceiver) {
    this.samples = new TransferSamples(stream)
    if (this.view.recovery)
      this.samples.sample(this.disconnected ? 'offline' : 'peerOffline')
    document.addEventListener('visibilitychange', this.visibilityChanged)
    this.progressReport = setInterval(() => {
      this.samples?.sample()
      this.update({})
      this.observeStep()
    }, SAMPLE_PERIOD)
  }

  private visibilityChanged = () => {
    this.samples?.sample(document.hidden ? 'hidden' : 'visible')
    this.update({})
  }

  private update(change: Partial<TransferView>) {
    const progressOnly =
      this.view.phase === 'transferring' &&
      (!change.phase || change.phase === this.view.phase)
    const changed = change.phase && change.phase !== this.view.phase
    if (changed) {
      if (
        change.phase !== 'preparing' &&
        change.phase !== 'queued' &&
        change.phase !== 'connecting'
      )
        change.staged = undefined
      clearTimeout(this.stallTimer)
      this.stallTimer = undefined
      change.delay = undefined
      if (this.stopped || change.phase === 'settling' || this.finalized)
        change.recovery = undefined
    }
    const previous = this.view.recovery
    this.view = { ...this.view, ...change }
    if (this.samples) {
      const { recovery } = this.view
      if (changed) {
        clearInterval(this.progressReport)
        document.removeEventListener('visibilitychange', this.visibilityChanged)
        this.samples.sample('end')
      } else if (previous !== recovery) {
        if (recovery === 'room')
          this.samples.sample(this.disconnected ? 'offline' : 'peerOffline')
        else if (recovery === 'ice') this.samples.sample('recovering')
        else this.samples.sample(previous === 'room' ? 'rejoined' : 'recovered')
      }
      this.view.localDetails = this.samples.details
      this.view.bytesPerSecond = this.samples.speed
      if (changed) this.samples = undefined
    }
    if (changed && this.view.direction === 'receive') this.observeStep()
    const remaining = 150 - (performance.now() - this.lastRender)
    if (progressOnly && remaining > 0) {
      this.renderTimer ??= setTimeout(this.render, remaining)
    } else {
      clearTimeout(this.renderTimer)
      this.render()
    }
  }

  private fail(
    reason: string,
    failure: FailureKind = this.view.phase === 'connecting'
      ? 'connection'
      : 'unknown',
    explainWait = false,
  ) {
    if (this.stopped) return
    const stages: Partial<Record<TransferPhase, string>> = {
      invited: '邀请',
      waiting: '等待接受',
      preparing: '准备存储',
      queued: '排队',
      connecting: '建立直连',
      transferring: '传输',
      confirming: this.sender ? '等待接收结果' : '校验与保存',
    }
    const side = this.view.direction === 'receive' ? '接收端' : '发送端'
    const bytes = this.receiver?.bytesReceived ?? this.view.bytes
    const first = this.receiver?.firstChunk ?? this.sender?.firstChunk
    const limit = this.pc?.sctp?.maxMessageSize
    const snapshot = this.inspect()
    const diagnostic = [
      `${side} · ${stages[this.view.phase] ?? '传输'} · 已确认 ${bytes} / ${this.view.file.size} B`,
      `首片 ${first === undefined ? '未观察到' : first + ' B'} · 通道上限 ${limit ? limit + ' B' : '未知'}`,
    ]
    if (snapshot) diagnostic.push(snapshot.details)
    if (
      this.view.phase === 'connecting' &&
      (this.view.delay ||
        this.stunErrors.length ||
        this.connection?.rejectedCandidates)
    )
      this.reportIce()
    if (explainWait && snapshot) {
      const action =
        this.view.phase === 'connecting'
          ? snapshot.missingMapping
            ? `可先让${snapshot.missingMapping}换网络重试，或各自打开同一文件。`
            : '可换网络重试，或各自打开同一文件。'
          : '请检查两端网络和接收设备的可用空间后重新分享。'
      if (this.view.phase === 'connecting') {
        diagnostic.splice(2, 0, reason + '。' + snapshot.observation + '。')
        const hint =
          failure === 'timeout' &&
          (snapshot.checkpoint === 'ice' || snapshot.checkpoint === 'host_only')
            ? ICE_LAN_HINT
            : ''
        reason = '两台设备暂时无法直连，视频还没开始传。' + hint + action
      } else reason = `${reason}。${snapshot.observation}。${action}`
    }
    this.requestEnd({
      status: 'failed',
      reason,
      failure,
      ...(explainWait && snapshot && { checkpoint: snapshot.checkpoint }),
      step:
        this.view.phase === 'waiting'
          ? 'invited'
          : (this.view.phase as TransferStep),
      details: diagnostic.join('\n'),
    })
  }

  private stopReceiving(result: TransferResult) {
    if (result.status === 'completed') return
    if (
      result.status === 'cancelled' ||
      (result.status === 'failed' && result.failure === 'integrity')
    )
      this.discardPartial = true
    this.receiveLife.abort(this.discardPartial ? 'discard' : 'interrupted')
  }

  requestEnd(result: TransferResult) {
    if (this.stopped) return
    this.stopReceiving(result)
    // Revoke immediately on local cancellation. A room acknowledgement may
    // take seconds or never arrive. Receiver disposal is idempotent.
    if (this.discardPartial && this.receiver?.initialOffset !== undefined)
      void this.receiver.dispose().catch(() => {}) // finish() reports any failed cleanup
    this.stopRecovery()
    this.update({ phase: 'settling' })
    this.deadline?.cancel()
    this.sender?.stop()
    if (this.socket.connected && !this.disconnected) {
      const verified = result.status === 'completed' && !!this.receivedFile
      if (verified) this.closePeer()
      const timeout = () =>
        this.settle({
          status: 'failed',
          reason: '未收到房间的结束确认，请重新分享',
        })
      // A verified temporary file has no other owner until the player takes it.
      const staged = verified && !this.receivedFile?.savedToDevice
      this.deadline = startDeadline(
        staged ? STAGING_TIMEOUT : CONFIRMATION_TIMEOUT,
        timeout,
      )
      if (staged)
        this.awaitingTimer = setTimeout(() => {
          if (!this.deadline?.expireIfDue()) this.update({ phase: 'awaiting' })
        }, CONFIRMATION_TIMEOUT)
      this.socket.emit('end_transfer', this.view.id, result)
    } else {
      this.settle(
        result.status === 'failed' || result.status === 'cancelled'
          ? result
          : { status: 'failed', reason: '房间连接已断开，请重新分享' },
      )
    }
  }

  settle(result: TransferResult, receipt?: IceReceipt) {
    if (this.finalized) return
    if (
      result.status === 'completed' &&
      this.stopped &&
      this.deadline?.expireIfDue()
    )
      return
    if (
      result.status === 'completed' &&
      (this.view.direction === 'receive'
        ? !this.receivedFile
        : !this.sender?.allQueued)
    )
      return
    this.finalized = true
    this.deadline?.cancel()
    if (
      this.trace &&
      (result.status === 'completed' || result.status === 'failed')
    ) {
      const details = iceReport(
        this.trace.data,
        this.view.direction === 'send',
        receipt?.overlap ?? this.connection?.overlapped ?? this.overlap,
        receipt,
        result.status === 'completed',
      )
      this.view = { ...this.view, iceDetails: details }
    }
    this.stopRecovery()
    this.stopReceiving(result)
    clearTimeout(this.awaitingTimer)
    this.sender?.stop()
    this.closePeer()
    // close() cannot be cancelled once started. A disconnect is not evidence
    // of a failed local save. Wait for the writer's actual commit result.
    if (this.receiver?.committing) {
      this.update({ phase: 'settling' })
      void this.receiver.whenIdle.then(() => this.finish(result))
    } else this.finish(result)
  }

  private closePeer() {
    this.overlap ||= !!this.connection?.overlapped
    this.trace?.clearMappings()
    this.connection?.close()
    this.connection = undefined
  }

  private finish(result: TransferResult) {
    const received = this.receivedFile
    this.receivedFile = undefined
    const delivered =
      !!received && result.status === 'completed' && this.onReceived(received)
    this.update(
      transferOutcome(
        this.view,
        result,
        this.receiver?.deviceResult,
        delivered ? 'delivered' : received ? 'declined' : 'none',
      ),
    )
    this.onEnd()
    if (!delivered) {
      const cleanup = received
        ? received.release()
        : this.receiver?.dispose(
            !this.discardPartial && result.status === 'failed',
          )
      void cleanup?.catch(error => console.warn('清理接收暂存失败', error))
    }
  }
}
