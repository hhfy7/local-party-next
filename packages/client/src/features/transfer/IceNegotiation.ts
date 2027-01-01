import {
  MAX_ICE_RESTARTS,
  type IceRestartReason,
  type TransferDescription,
  type TransferIceCandidate,
} from '@local-party/shared'
import type { TransferSocket } from './TransferSession'

const DISCONNECT_GRACE = 3_000
// After up to 25s of gathering, leave the parallel transport 13s of the
// original 45s budget. The first retry stays live for 7s + 8s of overlap.
const OVERLAP_AFTER = 7_000
const RECHECK_AFTER = 12_000
const INITIAL_GATHER_LIMIT = 25_000

// One ICE state machine per peer connection. Only DirectConnection can
// start a second transport, and only before the file channel is selected.
export class IceNegotiation {
  private round = 0
  private rejected = 0
  private localRound = -1
  private remoteRound = -1
  private remoteGathered = false
  private wasConnected = false
  private deferredFailure = false
  private applying = -1
  private pending: TransferIceCandidate[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private closed = false
  private suspended = false
  private recovering = false
  private exhausted = false
  private bothMappedOnLastCheck?: boolean

  constructor(
    readonly pc: RTCPeerConnection,
    private socket: TransferSocket,
    private id: string,
    private offerer: boolean,
    private onRecovery: (recovering: boolean) => void,
    private onFailure: (reason: string) => void,
    private tryOverlap: () => boolean,
    private parallel: boolean,
  ) {
    if (parallel) {
      this.round = MAX_ICE_RESTARTS
      this.recovering = true
    }
    pc.oniceconnectionstatechange = pc.onconnectionstatechange = () =>
      this.checkPath()
    pc.onicecandidate = ({ candidate }) => {
      if (!this.available || this.localRound !== this.round) return
      // Chromium signals the end of gathering with a null event. Tell the
      // peer when the first description has no more candidates in flight.
      if (!candidate) {
        if (this.round === 0 && pc.iceGatheringState === 'complete')
          this.socket.emit('send_ice_candidate', id, {
            round: 0,
            candidate: '',
            sdpMid: null,
            sdpMLineIndex: null,
            usernameFragment: null,
          })
        return
      }
      const {
        candidate: address,
        sdpMid = null,
        sdpMLineIndex = null,
        usernameFragment = null,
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

  private get gatheringFirstPath() {
    return (
      this.round === 0 &&
      !this.wasConnected &&
      (this.pc.iceGatheringState === 'gathering' || !this.remoteGathered)
    )
  }

  private checkPath() {
    if (!this.available) return
    const { iceConnectionState: ice, connectionState: state } = this.pc
    if (this.connected && state !== 'failed' && state !== 'disconnected') {
      this.wasConnected = true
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
    const failed = ice === 'failed' || state === 'failed'
    if (!failed && ice !== 'disconnected' && state !== 'disconnected') return
    // Chromium can exhaust its pairs mid-gathering, then still report a
    // failed transport while checking the new candidate. In that case let
    // retryInitialCheck decide when to replace the first credentials.
    if (this.descriptionsReady && this.gatheringFirstPath)
      this.deferredFailure = true
    if (this.deferredFailure && this.round === 0 && !this.wasConnected) return
    if (failed) this.restart(this.round, 'failed')
    else {
      this.onRecovery(true)
      this.timer ??= setTimeout(
        () => this.restart(this.round, 'disconnected'),
        DISCONNECT_GRACE,
      )
    }
  }

  // A silent initial check may never produce 'failed' before our deadline.
  retryInitialCheck(
    elapsed: number,
    {
      localMapped,
      remoteMapped,
    }: { localMapped: boolean; remoteMapped: boolean },
  ) {
    if (
      !this.offerer ||
      this.connected ||
      this.round !== 0 ||
      this.remoteRound !== 0
    )
      return

    // Restarting invalidates candidates still in flight. Local gathering can
    // finish well before the peer sends its mapping, especially across networks.
    if (elapsed < INITIAL_GATHER_LIMIT) {
      const previous = this.bothMappedOnLastCheck
      const bothMapped = localMapped && remoteMapped
      this.bothMappedOnLastCheck = bothMapped
      if (localMapped && !remoteMapped) return
      if (bothMapped && previous === false) return
      // Both sides may have unusable mappings while another STUN reply is
      // still in flight. Keep the credentials valid until gathering ends.
      if (this.gatheringFirstPath) return
    }
    this.restart(0, this.gatheringFirstPath ? 'gatherLimit' : 'initial')
  }

  // A winning earlier connection has spent the final retry on its sibling.
  exhaustRetries() {
    this.exhausted = true
    this.clearTimer()
  }

  channelReady() {
    this.wasConnected = true
    this.clearTimer()
    this.recovering = false
  }

  restart(expectedRound: number, reason: IceRestartReason) {
    if (!this.available || this.recovering || expectedRound !== this.round)
      return
    this.clearTimer()
    if (this.exhausted || this.round >= MAX_ICE_RESTARTS) {
      this.onFailure('直连重试后仍未恢复，请换网络重试或打开同一文件')
      return
    }
    this.recovering = true
    this.onRecovery(true)
    if (!this.offerer) {
      this.socket.emit('request_ice_restart', this.id, this.round)
      return
    }
    const round = ++this.round
    this.pending = []
    void this.sendDescription('offer', reason).catch(() => {
      // A recheck can supersede a pending browser operation on the same peer.
      if (this.available && this.round === round)
        this.onFailure('无法重新协商直连，请重新分享')
    })
    // Never refresh the session's overall connect or no-progress deadline.
    if (this.round < MAX_ICE_RESTARTS) {
      const early = !this.wasConnected
      this.timer = setTimeout(
        () => this.recheck(early),
        early ? OVERLAP_AFTER : RECHECK_AFTER,
      )
    }
  }

  private recheck(early: boolean) {
    if (!this.available) return
    if (this.descriptionsReady && !this.connected && this.tryOverlap()) return
    // The early check may only add a path. A pending answer or a failed
    // allocation must not invalidate the existing credentials any sooner.
    if (early) {
      this.timer = setTimeout(
        () => this.recheck(false),
        RECHECK_AFTER - OVERLAP_AFTER,
      )
      return
    }
    this.recovering = false
    this.restart(this.round, 'recheck')
  }

  async sendDescription(
    type: 'offer' | 'answer',
    restartReason?: IceRestartReason,
  ) {
    const round = this.round
    const description =
      type === 'answer'
        ? await this.pc.createAnswer()
        : round === 0 || this.parallel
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
      ...(restartReason && { restartReason }),
      ...(this.parallel && type === 'offer' && { overlap: true as const }),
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
      if (round === 0) this.remoteGathered = /^a=end-of-candidates$/m.test(sdp)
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
    if (round === 0 && candidate.candidate === '') {
      this.remoteGathered = true
      return
    }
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

  resume(continueChecking = false) {
    if (this.closed) return
    this.suspended = false
    if (continueChecking && this.descriptionsReady) return
    this.recovering = false
    if (
      !this.connected ||
      this.pc.signalingState !== 'stable' ||
      this.pc.connectionState === 'disconnected'
    )
      this.restart(this.round, 'rejoin')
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
