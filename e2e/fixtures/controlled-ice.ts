import type { Page } from '@playwright/test'
import type { UdpNetwork } from './udp-network'

type Config = Awaited<ReturnType<UdpNetwork['config']>>

interface Round {
  local: string[]
  remote: string[]
  sent: number
  incoming: number
  responses: number
  selected?: string
  connectedMs?: number
}

declare global {
  interface Window {
    observations: Round[][]
  }
}

// Override discovery and the destinations of host candidates only. Both
// embedded and trickled hosts must be isolated to prevent a same-machine bypass.
export async function controlIce(page: Page, ...configs: Config[]) {
  await page.evaluate(configs => {
    window.observations = []
    const Peer = window.RTCPeerConnection
    window.RTCPeerConnection = class extends Peer {
      private sink: number
      private rounds: Round[] = []
      private start = performance.now()
      constructor() {
        const { urls, sink } =
          configs[window.observations.length % configs.length]!
        super({ iceServers: [{ urls }] })
        this.sink = sink
        window.observations.push(this.rounds)
        this.addEventListener('iceconnectionstatechange', () => {
          if (
            this.iceConnectionState === 'connected' ||
            this.iceConnectionState === 'completed'
          ) {
            this.rounds.at(-1)!.connectedMs ??= Math.round(
              performance.now() - this.start,
            )
            void this.observe()
          }
        })
        this.addEventListener('connectionstatechange', () => {
          if (this.connectionState === 'connected') void this.observe()
        })
        const timer = setInterval(() => {
          if (this.connectionState === 'closed') clearInterval(timer)
          else void this.observe()
        }, 500)
      }

      private async observe() {
        const round = this.rounds.at(-1)
        // A restart offer replaces one description before the other. Don't
        // attribute that mixed snapshot to the previous negotiation.
        if (
          !round ||
          !this.remoteDescription ||
          this.signalingState !== 'stable'
        )
          return
        const types = (d: RTCSessionDescription | null) =>
          [...(d?.sdp ?? '').matchAll(/^a=candidate:.*? typ (\w+)/gm)].map(
            m => m[1]!,
          )
        // SDP may shed candidates when checks fail. Retain the fullest
        // description observed for each side of this round.
        const local = types(this.localDescription)
        const remote = types(this.remoteDescription)
        if (local.length > round.local.length) round.local = local
        if (remote.length > round.remote.length) round.remote = remote
        const stats = await this.getStats()
        if (this.rounds.at(-1) !== round) return
        let sent = 0,
          incoming = 0,
          responses = 0
        for (const stat of stats.values()) {
          if (stat.type === 'transport' && stat.selectedCandidatePairId) {
            const pair = stats.get(stat.selectedCandidatePairId)
            if (pair)
              round.selected = stats.get(pair.remoteCandidateId)?.candidateType
          }
          if (stat.type !== 'candidate-pair') continue
          sent += stat.requestsSent
          incoming += stat.requestsReceived
          responses += stat.responsesReceived
        }
        // Chromium removes failed pairs before the application's deadline.
        // Keep peak counters within the negotiation instead of erasing the evidence.
        round.sent = Math.max(round.sent, sent)
        round.incoming = Math.max(round.incoming, incoming)
        round.responses = Math.max(round.responses, responses)
      }

      override async setLocalDescription(d?: RTCLocalSessionDescriptionInit) {
        this.rounds.push({
          local: [],
          remote: [],
          sent: 0,
          incoming: 0,
          responses: 0,
        })
        await super.setLocalDescription(d)
      }

      private isolate(line: string) {
        if (line.includes(' typ srflx ')) return line
        return line.replace(
          /^(candidate:\S+ \d+) \S+ (\d+) \S+ \d+ typ \w+.*/,
          '$1 udp $2 127.0.0.1 ' + this.sink + ' typ host',
        )
      }

      override async setRemoteDescription(d: RTCSessionDescriptionInit) {
        await super.setRemoteDescription({
          type: d.type,
          sdp: d.sdp!.replace(
            /^a=(candidate:.*)$/gm,
            (_, line) => 'a=' + this.isolate(line),
          ),
        })
      }

      override async addIceCandidate(c?: RTCIceCandidateInit | null) {
        await super.addIceCandidate(
          c?.candidate ? { ...c, candidate: this.isolate(c.candidate) } : c,
        )
      }
    }
  }, configs)
}

export function observations(page: Page) {
  return page.evaluate(() => window.observations)
}
