import { test, type Page } from '@playwright/test'
import { createSocket, type Socket } from 'node:dgram'
import { once } from 'node:events'

const ip = '127.0.0.1'
const cookie = 0x2112a442

// RFC 8489 Binding success with a single IPv4 XOR-MAPPED-ADDRESS.
function binding(request: Buffer, port: number) {
  const reply = Buffer.alloc(32)
  reply.writeUInt16BE(0x0101)
  reply.writeUInt16BE(12, 2)
  request.copy(reply, 4, 4, 20)
  reply.writeUInt16BE(0x0020, 20)
  reply.writeUInt16BE(8, 22)
  reply[25] = 1
  reply.writeUInt16BE(port ^ (cookie >>> 16), 26)
  reply.writeUInt32BE(0x7f000001 ^ cookie, 28)
  return reply
}

function isBindingRequest(packet: Buffer) {
  return (
    packet.length >= 20 &&
    packet.readUInt16BE() === 1 &&
    packet.readUInt32BE(4) === cookie
  )
}

// Linux WebKit may have only unresolvable mDNS candidates on a CI host.
// Return the actual UDP source port. No SDP rewriting or media forwarding.
export const directTest = test.extend<{
  addLocalStun: (...pages: Page[]) => Promise<void>
}>({
  addLocalStun: async ({ browserName }, provide, info) => {
    if (
      browserName !== 'webkit' ||
      !info.tags.includes('@webkit-diagnostics') ||
      process.env.P2P_PUBLIC_STUN === '1'
    )
      return provide(async () => {})
    const socket = createSocket('udp4')
    socket.bind(0, ip)
    await once(socket, 'listening')
    try {
      socket.on('message', (packet, remote) => {
        if (remote.address === ip && isBindingRequest(packet))
          socket.send(binding(packet, remote.port), remote.port, ip)
      })
      const url = 'stun:' + ip + ':' + socket.address().port
      await provide(async (...pages) => {
        for (const page of pages)
          await page.evaluate(async urls => {
            const path = '/src/features/transfer/rtcConfig.ts'
            const { RTC_CONFIG } = await import(path)
            RTC_CONFIG.iceServers.push({ urls })
          }, url)
      })
    } finally {
      socket.close()
    }
  },
})

type Side = 'host' | 'guest'
type Policy =
  'open' | 'blocked' | 'one-way' | 'recover' | 'slow' | 'middle' | 'tail'

// The guest immediately advertises an unreachable address. A usable
// mapping arrives later, measured from this generation's first request.
const delayed: Partial<Record<Policy, { round: number | null; ms: number }>> = {
  slow: { round: null, ms: 21_000 },
  middle: { round: 1, ms: 11_000 },
  tail: { round: 2, ms: 10_000 },
}

type Mapping = {
  socket: Socket
  source: number
  checks: number
  replies: number
  delivered: number
  data: number
}

// Each side discovers a real socket. Packets to it leave from the other
// mapping, so authenticated ICE, DTLS and SCTP all traverse the same filter.
export class UdpNetwork {
  private sockets: Socket[] = []
  private timers: NodeJS.Timeout[] = []
  private maps: Record<Side, Mapping[]> = { host: [], guest: [] }
  lost = { host: 0, guest: 0 }
  constructor(public policy: Policy) {}

  private async bind() {
    const socket = createSocket('udp4')
    this.sockets.push(socket)
    socket.bind(0, ip)
    await once(socket, 'listening')
    return socket
  }

  async config(side: Side, partial = false) {
    const stun = await this.bind()
    const urls = ['stun:' + ip + ':' + stun.address().port]
    if (partial) {
      const silent = await this.bind()
      silent.on('message', () => this.lost[side]++)
      urls.push('stun:' + ip + ':' + silent.address().port)
    }
    const sink = await this.bind()
    // Two STUN services see different guest mappings. The first is
    // unreachable. The host admits the second after sending to it.
    const delay = side === 'guest' && delayed[this.policy]
    if (delay) {
      const first = await this.bind()
      const unreachable = await this.bind()
      first.on('message', (packet, remote) =>
        first.send(
          binding(packet, unreachable.address().port),
          remote.port,
          ip,
        ),
      )
      urls.push('stun:' + ip + ':' + first.address().port)
    }
    // Reserve distinct external ports for the initial attempt, two restarts
    // and a new share. Keep the old ones bound to catch late traffic.
    const ports = await Promise.all(
      Array.from({ length: 4 }, () => this.bind()),
    )
    const maps = this.maps[side]
    stun.on('message', (packet, { port }) => {
      if (!isBindingRequest(packet)) return
      let map = maps.find(m => m.source === port)
      if (!map) {
        const socket = ports[maps.length]
        if (!socket) throw new Error('Unexpected additional ICE mapping')
        map = {
          socket,
          source: port,
          checks: 0,
          replies: 0,
          delivered: 0,
          data: 0,
        }
        const index = maps.push(map) - 1
        socket.on('message', (data, remote) =>
          this.forward(side, index, data, remote.port),
        )
        if (delay) {
          if (delay.round !== null && index !== delay.round) return
          this.timers.push(
            setTimeout(() => {
              stun.send(binding(packet, socket.address().port), port, ip)
            }, delay.ms),
          )
          return
        }
      }
      if (!delay)
        stun.send(binding(packet, map.socket.address().port), port, ip)
    })
    return { urls, sink: sink.address().port }
  }

  private forward(to: Side, index: number, data: Buffer, port: number) {
    const target = this.maps[to][index]!
    const source = this.maps[to === 'host' ? 'guest' : 'host'][index]
    if (!source || source.source !== port) return
    const type =
      data.length >= 20 && data.readUInt32BE(4) === cookie
        ? data.readUInt16BE()
        : -1
    if (type === 1) source.checks++
    else if (type === 0x101) source.replies++
    else source.data++
    if (
      this.policy === 'blocked' ||
      (this.policy === 'one-way' && to === 'host') ||
      (this.policy === 'recover' && index === 0) ||
      (delayed[this.policy] && to === 'host' && !target.checks)
    )
      return
    source.delivered++
    source.socket.send(data, target.source, ip)
  }

  stats(side: Side) {
    return this.maps[side].map(({ checks, replies, delivered, data }) => ({
      checks,
      replies,
      delivered,
      data,
    }))
  }

  close() {
    for (const timer of this.timers) clearTimeout(timer)
    for (const socket of this.sockets) socket.close()
  }
}
