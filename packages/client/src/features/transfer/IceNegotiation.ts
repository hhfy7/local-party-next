import {
  MAX_ICE_RESTARTS,
  type TransferDescription,
  type TransferIceCandidate,
} from '@local-party/shared'
import type { TransferSocket } from './TransferSession'

const DISCONNECT_GRACE = 3_000
const RECHECK_AFTER = 12_000
const INITIAL_GATHER_LIMIT = 25_000

// Keep one offerer and one ordered channel. An ICE restart changes only the
// network path, never the byte offset, receive sink or hash state.
export class IceNegotiation {
  private round = 0
  private rejected = 0
  private localRound = -1
  private remoteRound = -1
  private applying = -1
  private pending: TransferIceCandidate[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private closed = false
  private suspended = false
  private recovering = false

  constructor(
    private pc: RTCPeerConnection,
    private socket: TransferSocket,
    private id: string,
    private offerer: boolean,
    private onRecovery: (recovering: boolean) => void,
    private onFailure: (reason: string) => void,
  ) {
    pc.oniceconnectionstatechange = pc.onconnectionstatechange = () =>
      this.checkPath()
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate || !this.available || this.localRound !== this.round)
        return
      const {
        candidate: address,
        sdpMid,
        sdpMLineIndex,
        usernameFragment,
      } = candidate
      // An event from the old local transport can arrive after setLocalDescription.
      if (
        this.round > 0 &&
        !this.matches(pc.localDescription, usernameFragment)
      )
        return
      this.socket.emit('send_ice_candidate', id, {
        round: this.round,
        candidate: address,
        sdpMid,
        sdpMLineIndex,
        usernameFragment,
      })
    }
  }

  get currentRound() {
    return this.round
  }

  get rejectedCandidates() {
    return this.rejected
  }

  get descriptionsReady() {
    return this.localRound === this.round && this.remoteRound === this.round
  }

  private matches(
    description: RTCSessionDescription | null,
    fragment: string | null,
  ) {
    const current = description?.sdp.match(/^a=ice-ufrag:(\S+)/m)?.[1]
    return !current || !fragment || fragment === current
  }

  private get available() {
    return !this.closed && !this.suspended && this.socket.connected
  }

  private get connected() {
    const ice = this.pc.iceConnectionState
    return ice === 'connected' || ice === 'completed'
  }

  private clearTimer() {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  private checkPath() {
    if (!this.available) return
    const { iceConnectionState: ice, connectionState: state } = this.pc
    if (this.connected && state !== 'failed' && state !== 'disconnected') {
      // An old path can still be connected while we await a new answer.
      if (this.offerer && this.recovering && this.remoteRound < this.round)
        return
      if (this.timer || this.recovering) this.onRecovery(false)
      this.clearTimer()
      this.recovering = false
      return
    }
    if (state === 'failed' && (this.connected || !this.pc.remoteDescription)) {
      this.onFailure('P2P 连接中断，请重新分享')
      return
    }
    if (this.recovering) return
    if (ice === 'failed' || state === 'failed') this.restart(this.round)
    else if (ice === 'disconnected' || state === 'disconnected') {
      this.onRecovery(true)
      this.timer ??= setTimeout(
        () => this.restart(this.round),
        DISCONNECT_GRACE,
      )
    }
  }

  // A silent initial check may never produce 'failed' before our deadline.
  retryInitialCheck(elapsed: number) {
    // A restart replaces the credentials and discards candidates in flight.
    // Allow slow STUN to finish, leaving 12 + 8 s for the two retries.
    if (
      this.pc.iceGatheringState === 'gathering' &&
      elapsed < INITIAL_GATHER_LIMIT
    )
      return
    if (
      this.offerer &&
      !this.connected &&
      this.round === 0 &&
      this.remoteRound === 0
    )
      this.restart(0)
  }

  restart(expectedRound: number) {
    if (!this.available || this.recovering || expectedRound !== this.round)
      return
    this.clearTimer()
    if (this.round >= MAX_ICE_RESTARTS) {
      this.onFailure('直连重试后仍未恢复，请换网络重试或打开同一文件')
      return
    }
    this.recovering = true
    this.onRecovery(true)
    if (!this.offerer) {
      this.socket.emit('request_ice_restart', this.id, this.round)
      return
    }
    this.round++
    this.pending = []
    void this.sendDescription('offer').catch(() => {
      if (this.available) this.onFailure('无法重新协商直连，请重新分享')
    })
    // Never refresh the session's overall connect or no-progress deadline.
    if (this.round < MAX_ICE_RESTARTS)
      this.timer = setTimeout(() => {
        this.recovering = false
        this.restart(this.round)
      }, RECHECK_AFTER)
  }

  async sendDescription(type: 'offer' | 'answer') {
    const round = this.round
    const description =
      type === 'answer'
        ? await this.pc.createAnswer()
        : round === 0
          ? await this.pc.createOffer()
          : await this.pc.createOffer({ iceRestart: true })
    if (!this.available || round !== this.round) return
    await this.pc.setLocalDescription(description)
    if (!this.available || round !== this.round || !this.pc.localDescription)
      return
    this.localRound = round
    this.socket.emit('send_transfer_description', this.id, {
      round,
      type,
      sdp: this.pc.localDescription.sdp,
    })
  }

  async applyDescription(description: TransferDescription) {
    const { round, type, sdp } = description
    if (
      !this.available ||
      this.applying >= round ||
      round < this.round ||
      round > MAX_ICE_RESTARTS ||
      (this.offerer
        ? round !== this.round || type !== 'answer'
        : type !== 'offer')
    )
      return
    this.applying = round
    if (round > this.round) {
      this.round = round
      this.clearTimer()
      this.recovering = true
      this.onRecovery(true)
    }
    try {
      await this.pc.setRemoteDescription({ type, sdp })
      if (!this.available || this.round !== round) return
      this.remoteRound = round
      const early = this.pending.filter(item => item.round === round)
      this.pending = this.pending.filter(item => item.round > round)
      for (const candidate of early) await this.addCandidate(candidate)
      if (!this.available || this.round !== round) return
      if (!this.offerer) await this.sendDescription('answer')
      if (this.connected) this.checkPath()
    } catch {
      if (this.available && this.round === round)
        this.onFailure('双方未能协商连接，请重新分享')
    }
  }

  async addCandidate(value: TransferIceCandidate) {
    const { round, ...candidate } = value
    if (!this.available || round < this.round || round > MAX_ICE_RESTARTS)
      return
    if (round !== this.remoteRound) {
      if (this.pending.length < 128) this.pending.push(value)
      return
    }
    if (!this.matches(this.pc.remoteDescription, candidate.usernameFragment))
      return
    try {
      await this.pc.addIceCandidate(candidate)
    } catch {
      // A bad candidate does not invalidate the SDP or the other paths.
      if (this.available && round === this.round && candidate.candidate)
        this.rejected = Math.min(this.rejected + 1, 999)
    }
  }

  suspend() {
    this.suspended = true
    this.clearTimer()
  }

  resume() {
    if (this.closed) return
    this.suspended = false
    this.recovering = false
    if (
      !this.connected ||
      this.pc.signalingState !== 'stable' ||
      this.pc.connectionState === 'disconnected'
    )
      this.restart(this.round)
    else this.onRecovery(false)
  }

  close() {
    this.closed = true
    this.clearTimer()
    this.pending = []
    this.pc.oniceconnectionstatechange =
      this.pc.onconnectionstatechange =
      this.pc.onicecandidate =
        null
  }
}
