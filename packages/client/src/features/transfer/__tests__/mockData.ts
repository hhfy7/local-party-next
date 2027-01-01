import { vi } from 'vitest'

export class Channel {
  readyState = 'open'
  binaryType = 'arraybuffer'
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((event: { data: ArrayBuffer | string }) => void) | null = null
  send = vi.fn()
  close = vi.fn()
  bufferedAmount = 0
}
export class Peer {
  static last: Peer
  constructor() {
    Peer.last = this
  }
  remoteDescription: RTCSessionDescriptionInit | null = null
  localDescription: RTCSessionDescriptionInit | null = null
  connectionState: RTCPeerConnectionState = 'connecting'
  iceConnectionState: RTCIceConnectionState = 'checking'
  signalingState = 'stable'
  oniceconnectionstatechange: (() => void) | null = null
  iceGatheringState: RTCIceGatheringState = 'complete'
  onicecandidateerror:
    | ((event: { errorCode: number; errorText: string; url: string }) => void)
    | null = null
  onconnectionstatechange: (() => void) | null = null
  channel = new Channel()
  onicecandidate:
    ((event: { candidate: RTCIceCandidateInit | null }) => void) | null = null
  ondatachannel: ((event: { channel: Channel }) => void) | null = null
  createDataChannel = vi.fn(() => this.channel)
  createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'offer' }))
  createAnswer = vi.fn(async () => ({ type: 'answer', sdp: 'answer' }))
  async setLocalDescription(value: RTCSessionDescriptionInit) {
    this.localDescription = value
  }
  async setRemoteDescription(value: RTCSessionDescriptionInit) {
    this.remoteDescription = value
  }
  addIceCandidate = vi.fn()
  close = vi.fn()
}
