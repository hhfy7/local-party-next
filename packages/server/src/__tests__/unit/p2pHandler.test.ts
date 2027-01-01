import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_ICE_PROBES, TRANSFER_REJOIN_MS } from '@local-party/shared'
import type {
  ClientToServerEvents,
  IceTrace,
  Reply,
  ServerToClientEvents,
} from '@local-party/shared'
import { registerP2PHandlers } from '../../socket/handlers/p2pHandler'
import { activeTransfers, rejoinTransfers } from '../../state/transferState'
import { screening } from '../../sessions/screening'
import { leaveRoom } from '../../state/roomMembership'
import { roomStore } from '../../state/roomStore'
import {
  itemAt,
  buildMockRoom,
  buildMockUser,
  createMockServer,
  createMockSocket,
} from '../utils/testUtils'

const file = {
  name: 'movie.mp4',
  size: 7,
  type: 'video/mp4',
  sha256: 'a'.repeat(64),
}

function setup(guests = ['guest'], size = file.size) {
  const user = (id: string) =>
    buildMockUser({ id, clientId: 'client-' + id, roomId: 'room' })
  const owner = user('host')
  const users = [owner, ...guests.map(user)]
  const room = buildMockRoom({
    id: 'room',
    hostId: owner.id,
    hostMemberId: owner.clientId,
    users,
    media: {
      revision: 1,
      source: {
        kind: 'file',
        file: { fileName: file.name, fileSize: size, fileHash: file.sha256 },
      },
      playback: null,
      subtitle: null,
    },
  })
  roomStore.createRoom(room)
  const sent = vi.fn()
  const to = (id: string) => ({
    emit: (name: keyof ServerToClientEvents, ...args: unknown[]) =>
      sent(id, name, ...structuredClone(args)),
  })
  const server = createMockServer()
  server.to.mockImplementation(to)
  const io = server as unknown as Parameters<typeof registerP2PHandlers>[0]
  function connect(id: string) {
    const socket = createMockSocket({ id })
    server.sockets.sockets.set(id, socket)
    socket.emit.mockImplementation(to(id).emit)
    registerP2PHandlers(
      io,
      socket as unknown as Parameters<typeof registerP2PHandlers>[1],
    )
    return <K extends keyof ClientToServerEvents>(
      event: K,
      ...args: Parameters<ClientToServerEvents[K]>
    ) => {
      const call = socket.on.mock.calls.find(([name]) => name === event)
      if (!call) throw new Error('未绑定事件 ' + event)
      call[1](...args)
    }
  }
  const connections = new Map(users.map(({ id }) => [id, connect(id)]))
  function peer(id: string) {
    const send = connections.get(id)
    if (!send) throw new Error('缺少测试连接 ' + id)
    return send
  }
  const host = peer('host')
  function offer(...receivers: string[]) {
    const ack = vi.fn<(reply: Reply) => void>()
    host(
      'send_transfer_offer',
      { ...file, size },
      1,
      receivers.map(receiverId => ({ id: 't-' + receiverId, receiverId })),
      ack,
    )
    expect(ack).toHaveBeenCalledOnce()
    return itemAt(ack.mock.calls, 0)[0]
  }
  return {
    host,
    io,
    connect,
    get guest() {
      return peer('guest')
    },
    peer,
    offer,
    room,
    sent,
    setBuild(id: string, build: string) {
      Object.assign(server.sockets.sockets.get(id)!.handshake, {
        auth: { build },
      })
    },
    leave: (id: string) =>
      leaveRoom(
        io,
        createMockSocket({ id }) as unknown as Parameters<typeof leaveRoom>[1],
      ),
  }
}
afterEach(() => {
  for (const transfer of activeTransfers.values()) {
    transfer.deadline?.cancel()
  }
  activeTransfers.clear()
  roomStore.deleteRoom('room')
  vi.useRealTimers()
})

it('双人快捷分享在抵达服务端前若成员变化或仍待入房确认，拒绝整批且不产生邀请', () => {
  const { host, room, sent } = setup(['guest', 'third'])
  const guest = itemAt(room.users, 1)
  const target = {
    id: 'direct',
    receiverId: guest.id,
    quick: { username: guest.username, clientId: guest.clientId },
  }
  const reply = vi.fn()
  const invite = () => host('send_transfer_offer', file, 1, [target], reply)
  invite()
  roomStore.removeMember(room, 'third')
  guest.awaitingReceipt = true
  invite()
  delete guest.awaitingReceipt
  guest.username = '刚改名'
  invite()
  guest.username = target.quick.username
  guest.clientId = '另一个人'
  invite()
  expect(reply.mock.calls.map(([result]) => result.success)).toEqual([
    false,
    false,
    false,
    false,
  ])
  expect(sent).not.toHaveBeenCalled()
  expect(activeTransfers.size).toBe(0)
  guest.clientId = target.quick.clientId
  invite()
  expect(reply).toHaveBeenLastCalledWith({ success: true })
  expect(activeTransfers.size).toBe(1)
})

function negotiated(guests = ['guest', 'other']) {
  const r = setup(guests)
  r.room.resumeTokens.set('client-guest', {
    requestId: 'previous',
    token: 'token',
  })
  r.offer('guest')
  r.guest('accept_transfer', 't-guest')
  r.host('send_transfer_description', 't-guest', {
    round: 0,
    type: 'offer',
    sdp: 'offer',
  })
  r.guest('send_transfer_description', 't-guest', {
    round: 0,
    type: 'answer',
    sdp: 'answer',
  })
  r.sent.mockClear()
  return r
}

it('实际路径和选中地址原样交给传输对端，拒绝未协商轮次、越权上报和越界统计', () => {
  const { host, guest, sent, peer, room } = negotiated()
  const id = 't-guest'
  const address = '2001:db8::1'
  const probe = {
    local: { kind: 'host', address: 'phone.local', port: 51000 },
    remote: { kind: 'srflx', address, port: 52000 },
    protocol: 'UDP',
    requestsSent: 7,
    requestsReceived: 1,
    responsesReceived: 3,
  } as const
  const attempt = {
    round: 0,
    families: ['IPv6', address],
    protocols: ['UDP'],
    peaks: { tested: 1, responded: 0, succeeded: 0, address },
    probes: [{ ...probe, note: 'untrusted' }],
    address,
  } as const
  const ready = {
    ms: 73,
    round: 0,
    local: { family: 'IPv6', kind: 'host', address },
    remote: { kind: 'srflx', address },
    protocol: 'UDP',
    address,
  } as const
  const trace = {
    attempts: [attempt],
    ready,
    firstChunkMs: 85,
    address,
  } as unknown as IceTrace
  host('report_ice_trace', id, trace)
  const item = trace.attempts[0]!
  peer('other')('report_ice_trace', id, trace)
  for (const attempts of [
    [{ ...item, round: 1 }],
    [item, item],
    [{ ...item, peaks: { tested: 1, responded: 2, succeeded: 0 } }],
    [{ ...item, probes: [{ ...probe, requestsSent: -1 }] }],
    [{ ...item, probes: [{ ...probe, responsesReceived: 1.1 }] }],
    [
      {
        ...item,
        probes: [
          {
            ...probe,
            requestsSent: 0,
            requestsReceived: 0,
            responsesReceived: 0,
          },
        ],
      },
    ],
    [{ ...item, probes: Array(MAX_ICE_PROBES + 1).fill(probe) }],
  ])
    guest('report_ice_trace', id, { ...trace, attempts })
  expect(activeTransfers.get(id)?.receiverTrace).toBeUndefined()
  expect(activeTransfers.get(id)?.senderTrace?.firstChunkMs).toBeUndefined()
  guest('report_ice_trace', id, trace)
  expect(activeTransfers.get(id)?.receiverTrace?.attempts[0]?.probes).toEqual([
    probe,
  ])
  expect(sent).not.toHaveBeenCalled()
  guest('end_transfer', id, { status: 'completed' })
  const summaries = sent.mock.calls.filter(
    ([, event]) => event === 'transfer_ended',
  )
  expect(summaries.map(([to]) => to)).toEqual(['host', 'guest'])
  expect(summaries[0]![4].peer).toEqual({
    attempts: [
      {
        round: 0,
        families: ['IPv6'],
        protocols: ['UDP'],
        peaks: { tested: 1, responded: 0, succeeded: 0 },
        probes: [probe],
      },
    ],
    ready: {
      ms: 73,
      round: 0,
      local: { family: 'IPv6', kind: 'host', address },
      remote: { kind: 'srflx', address },
      protocol: 'UDP',
    },
    firstChunkMs: 85,
  })
  expect(summaries[1]![4].peer.firstChunkMs).toBeUndefined()
  expect(
    JSON.stringify(
      sent.mock.calls.filter(([, event]) => event !== 'transfer_ended'),
    ),
  ).not.toContain(address)
  expect(JSON.stringify(room.messages)).not.toContain(address)
  const task = screening(room).transfers.recent[0]!
  expect(task.taskId).toBe(summaries[0]![4].taskId)
  expect(task.diagnosis?.receiverTrace).toEqual(summaries[0]![4].peer)
  expect(task.diagnosis?.senderTrace).toEqual(summaries[1]![4].peer)
  expect(JSON.stringify(room.messages)).not.toContain('attempts')
  expect(JSON.stringify(task)).not.toContain('untrusted')
})

it('连接超时也交付单侧的原始入站路径，房间只收摘要，管理员可查路径明细', () => {
  const { host, guest, room, sent } = negotiated()
  const id = 't-guest'
  const probe = {
    local: { kind: 'host', address: '192.0.2.11', port: 4567 },
    remote: { kind: 'prflx', address: '192.0.2.9', port: 53281 },
    protocol: 'UDP',
    requestsReceived: 2,
  } as const
  const trace: IceTrace = {
    rejected: 1,
    attempts: [
      { round: 0, families: ['IPv4'], protocols: ['UDP'], probes: [probe] },
    ],
  }
  host('report_ice_trace', id, trace)
  guest('end_transfer', id, {
    status: 'failed',
    step: 'connecting',
    failure: 'timeout',
    reason: '直连超时',
    checkpoint: 'ice',
  })
  const receipts = sent.mock.calls.filter(
    ([, event]) => event === 'transfer_ended',
  )
  expect(receipts.map(([to]) => to)).toEqual(['host', 'guest'])
  expect(receipts[0]![4].peer).toBeUndefined()
  expect(receipts[1]![4].peer).toEqual(trace)
  expect(screening(room).transfers.recent[0]?.diagnosis).toMatchObject({
    senderTrace: trace,
    failureReason: '直连超时',
  })
  const publicData = JSON.stringify([
    room.messages,
    receipts[1]![3],
    sent.mock.calls.filter(([, event]) => event !== 'transfer_ended'),
  ])
  expect(publicData).toContain('直连超时')
  expect(publicData).not.toMatch(/192\.0\.2\.|"probes"/)
})

it('只有完成上一轮应答的发送方能发起最后一轮重叠，旧候选仅保留 8 秒且不会覆盖新轮次', () => {
  vi.useFakeTimers()
  const { host, guest, sent, peer } = negotiated()
  const id = 't-guest'
  const offer = {
    type: 'offer',
    round: 2,
    overlap: true,
    sdp: 'parallel',
  } as const
  host('send_transfer_description', id, { ...offer, round: 1 })
  host('send_transfer_description', id, offer)
  expect(sent).not.toHaveBeenCalled()
  host('send_transfer_description', id, {
    type: 'offer',
    round: 1,
    sdp: 'restart',
  })
  sent.mockClear()
  host('send_transfer_description', id, offer)
  guest('send_transfer_description', id, { ...offer, type: 'answer', round: 1 })
  expect(sent).not.toHaveBeenCalled()
  guest('send_transfer_description', id, {
    type: 'answer',
    round: 1,
    sdp: 'answer',
  })
  sent.mockClear()
  peer('other')('send_transfer_description', id, offer)
  guest('send_transfer_description', id, offer)
  host('send_transfer_description', id, offer)
  expect(sent).toHaveBeenCalledExactlyOnceWith(
    'guest',
    'transfer_description',
    id,
    offer,
  )
  const current = {
    round: 2,
    candidate: 'address typ srflx',
    sdpMid: '0',
    sdpMLineIndex: 0,
    usernameFragment: null,
  }
  const previous = { ...current, round: 1 }
  host('send_ice_candidate', id, current)
  sent.mockClear()
  vi.advanceTimersByTime(7_999)
  host('send_ice_candidate', id, previous)
  guest('send_ice_candidate', id, previous)
  expect(sent).toHaveBeenCalledTimes(2)
  expect(activeTransfers.get(id)?.signals?.senderMappedRound).toBe(2)
  sent.mockClear()
  host('send_transfer_description', id, offer)
  vi.advanceTimersByTime(1)
  host('send_ice_candidate', id, previous)
  guest('send_ice_candidate', id, previous)
  guest('send_ice_candidate', id, current)
  expect(sent).toHaveBeenCalledExactlyOnceWith(
    'host',
    'ice_candidate',
    id,
    current,
  )
})

it('只转发接收方当前轮的重启请求，忽略过期、超额与非整数轮次', () => {
  const { host, guest, peer, sent } = negotiated()
  peer('other')('request_ice_restart', 't-guest', 0)
  host('request_ice_restart', 't-guest', 0)
  guest('request_ice_restart', 't-guest', 1)
  guest('request_ice_restart', 't-guest', 0)
  expect(sent).toHaveBeenCalledExactlyOnceWith(
    'host',
    'ice_restart_requested',
    't-guest',
    0,
  )
  host('send_transfer_description', 't-guest', {
    round: 1,
    type: 'offer',
    sdp: 'new',
  })
  sent.mockClear()
  guest('request_ice_restart', 't-guest', 0)
  for (const round of [0, 1.5, 3, NaN]) {
    host('send_transfer_description', 't-guest', {
      round,
      type: 'offer',
      sdp: 'bad',
    })
    guest('send_transfer_description', 't-guest', {
      round,
      type: 'answer',
      sdp: 'bad',
    })
    guest('send_ice_candidate', 't-guest', {
      round,
      candidate: 'bad',
      sdpMid: null,
      sdpMLineIndex: 0,
      usernameFragment: null,
    })
  }
  expect(sent).not.toHaveBeenCalled()
})

it('复用上一份路径统计时保留采样时刻，非法时长不能覆盖有效报告', () => {
  vi.useFakeTimers()
  const { guest, sent } = negotiated()
  const status = {
    round: 0,
    ice: 'checking' as const,
    rejected: 0,
    errors: [],
    checks: { tested: 2, responded: 1, succeeded: 0 },
  }
  const sampledAt = Date.now()
  guest('report_ice_status', 't-guest', { ...status, sampleAgeMs: 0 })
  const current = () => activeTransfers.get('t-guest')?.receiverIce
  expect(current()?.sampledAt).toBe(sampledAt)
  vi.advanceTimersByTime(5000)
  guest('report_ice_status', 't-guest', { ...status, sampleAgeMs: 5000 })
  const valid = current()
  expect(valid).toMatchObject({ sampledAt, at: sampledAt + 5000 })
  for (const sampleAgeMs of [-1, 0.5, NaN, 86_400_001])
    guest('report_ice_status', 't-guest', { ...status, sampleAgeMs })
  expect(current()).toBe(valid)
  expect(sent).not.toHaveBeenCalled()
})

it('分端显示最近的连通性探测与 STUN 错误，忽略第三方、错轮次和多余字段', () => {
  const { host, guest, peer, sent, room } = negotiated()
  const status = {
    round: 0,
    ice: 'checking' as const,
    rejected: 1,
    errors: [
      { server: 1, code: 701, url: 'private', text: 'STUN lookup failed' },
    ],
    checks: { tested: 2, responded: 0, succeeded: 0, ip: 'private' },
  }
  host('report_ice_status', 't-guest', status)
  guest('report_ice_status', 't-guest', {
    ...status,
    errors: [],
    rejected: 0,
    checks: { ...status.checks, incoming: 1 },
  })
  guest('report_ice_status', 't-guest', {
    ...status,
    checks: { ...status.checks, incoming: -1 },
  })
  peer('other')('report_ice_status', 't-guest', status)
  guest('report_ice_status', 't-guest', { ...status, round: 1 })
  guest('report_ice_status', 't-guest', {
    ...status,
    errors: [{ server: 99, code: 701 }],
  })
  guest('report_ice_status', 't-guest', {
    ...status,
    checks: { tested: 1, responded: 2, succeeded: 0 },
  })
  expect(sent).not.toHaveBeenCalled()
  expect(screening(room).live(false).tasks[0]?.diagnosis?.noResponse).toBe(true)
  expect(JSON.stringify(activeTransfers.get('t-guest'))).not.toContain(
    'private',
  )
  guest('end_transfer', 't-guest', {
    status: 'failed',
    reason: '直连超时',
    checkpoint: 'ice',
  })
  const ended = screening(room).live(false)
  expect(ended.tasks).toHaveLength(0)
  expect(ended.recentTasks?.[0]?.diagnosis).toMatchObject({
    noResponse: true,
    checkpoint: 'ice',
    senderIce: {
      checks: { tested: 2 },
      errors: [
        { url: 'stun:stun.qq.com:3478', code: 701, text: 'STUN lookup failed' },
      ],
    },
    receiverIce: { checks: { incoming: 1 } },
  })
  expect(JSON.stringify(ended.recentTasks)).not.toContain('private')
  const card = JSON.stringify(room.messages)
  expect(card).not.toContain('STUN lookup failed')
  expect(card).toContain('双方都发出了直连探测')
  expect(card).toMatch(/发送端 · 首轮 .*拒绝 1 个候选地址.*stun.qq.com 701/)
  expect(card).toMatch(/接收端 · 首轮 .*未报告 STUN 错误/)
  expect(card).toContain('收到对端探测 1 组')
  expect(card).toContain('缺少对端探测统计')
  expect(card).not.toContain('private')
})
it.each([
  [true, 0, true],
  [false, 0, false],
  [true, 1, false],
] as const)(
  '当前轮接收端映射 %s、应答 %i 时是否建议同网对照 %s',
  (mapped, responded, suggest) => {
    const { host, guest, room } = negotiated()
    const candidate = {
      candidate: 'private typ srflx',
      sdpMid: '0',
      sdpMLineIndex: 0,
      usernameFragment: null,
    }
    guest('send_ice_candidate', 't-guest', { ...candidate, round: 0 })
    host('send_transfer_description', 't-guest', {
      type: 'offer',
      round: 1,
      sdp: 'new',
    })
    guest('send_transfer_description', 't-guest', {
      type: 'answer',
      round: 1,
      sdp: 'new',
    })
    host('send_ice_candidate', 't-guest', { ...candidate, round: 1 })
    if (mapped)
      guest('send_ice_candidate', 't-guest', { ...candidate, round: 1 })
    const status = {
      round: 1,
      ice: 'checking' as const,
      rejected: 0,
      errors: [{ server: 0, code: 701 }],
    }
    host('report_ice_status', 't-guest', {
      ...status,
      checks: { tested: 4, responded: 0, succeeded: 0, incoming: 0 },
    })
    guest('report_ice_status', 't-guest', {
      ...status,
      ice: 'disconnected',
      checks: { tested: 6, responded, succeeded: 0 },
    })
    guest('end_transfer', 't-guest', {
      status: 'failed',
      reason: '原始建议',
      failure: 'timeout',
      step: 'connecting',
      checkpoint: 'ice',
    })
    const card = JSON.stringify(room.messages)
    expect(card).toContain('收到对端探测 0 组')
    expect(card.includes('同一个非访客 Wi-Fi')).toBe(suggest)
    expect(card.includes('VPN 的局域网访问权限')).toBe(suggest)
    expect(card.includes('设备隔离和防火墙')).toBe(suggest)
    expect(card.includes('原始建议')).toBe(!suggest)
    expect(card).not.toContain('private')
  },
)
it('没有另一端的报告时不推断另一端的网络或应答情况', () => {
  const { host, room } = negotiated()
  host('report_ice_status', 't-guest', {
    round: 0,
    ice: 'failed',
    rejected: 0,
    errors: [],
    checks: { tested: 2, responded: 0, succeeded: 0 },
  })
  host('end_transfer', 't-guest', {
    status: 'failed',
    reason: '超时',
    checkpoint: 'ice',
  })
  expect(JSON.stringify(room.messages)).toContain('接收端 · 未收到诊断')
  expect(JSON.stringify(room.messages)).not.toContain('双方都发出了直连探测')
})

it('建连失败按首轮 offer 计时，重叠候选归原轮次，重试原因只接受固定值', () => {
  vi.useFakeTimers()
  const { host, guest, room, sent } = negotiated()
  const start = Date.now()
  const id = 't-guest'
  const candidate = {
    candidate: 'private typ srflx',
    sdpMid: '0',
    sdpMLineIndex: 0,
    usernameFragment: null,
  }
  vi.advanceTimersByTime(20)
  host('send_ice_candidate', id, { ...candidate, round: 0 })
  vi.advanceTimersByTime(30)
  host('send_ice_candidate', id, { ...candidate, round: 0 })
  vi.advanceTimersByTime(24_950)
  const restart = { type: 'offer', round: 1, sdp: 'restart' } as const
  host('send_transfer_description', id, {
    ...restart,
    restartReason: 'gatherLimit',
  })
  expect(sent).toHaveBeenLastCalledWith(
    'guest',
    'transfer_description',
    id,
    restart,
  )
  guest('send_transfer_description', id, { ...restart, type: 'answer' })
  vi.advanceTimersByTime(7_000)
  host('send_transfer_description', id, {
    ...restart,
    round: 2,
    overlap: true,
    restartReason: 'private' as never,
  })
  vi.advanceTimersByTime(4_150)
  guest('send_ice_candidate', id, { ...candidate, round: 1 })
  host('send_ice_candidate', id, { ...candidate, round: 2 })
  expect(screening(room).live(false).tasks[0]?.diagnosis?.retryAt).toEqual([
    start + 25_000,
    start + 32_000,
  ])
  expect(JSON.stringify(activeTransfers.get(id))).not.toContain('private')
  guest('end_transfer', id, {
    status: 'failed',
    reason: '超时',
    step: 'connecting',
    checkpoint: 'ice',
  })
  const card = JSON.stringify(room.messages)
  expect(card).toContain('首轮 +0 · 发送端 20–50 / 接收端 未见')
  expect(card).toContain(
    '第 1 次重试 +25000（仍在收集，已到等待上限） · 发送端 未见 / 接收端 36150',
  )
  expect(card).toContain('第 2 次重试 +32000 · 发送端 36150 / 接收端 未见')
  expect(card).not.toContain('private')
})

it('保留各端最后一次独立映射候选的轮次，不泄露原文或把主机地址计为映射', () => {
  const { host, guest, room } = negotiated()
  const base = { sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null }
  host('send_ice_candidate', 't-guest', {
    ...base,
    round: 0,
    candidate: 'private typ srflx',
  })
  host('send_transfer_description', 't-guest', {
    round: 1,
    type: 'offer',
    sdp: 'new',
  })
  host('send_ice_candidate', 't-guest', {
    ...base,
    round: 1,
    candidate: 'private typ host',
  })
  guest('send_ice_candidate', 't-guest', {
    ...base,
    round: 1,
    candidate: 'private typ srflx raddr private',
  })
  guest('end_transfer', 't-guest', { status: 'failed', reason: '超时' })
  expect(room.messages[0]).toMatchObject({
    state: {
      details: expect.stringContaining('发送端 首轮 / 接收端 第 1 次重试'),
    },
  })
  expect(JSON.stringify(room.messages)).not.toContain('private')
})

it('保留原分享至已确认的接收页返回，信令和结束权限随连接更新', () => {
  vi.useFakeTimers()
  const { guest, host, connect, room, io, leave, sent } = negotiated()
  leave('guest')
  expect(sent).toHaveBeenCalledWith('host', 'transfer_interrupted', 't-guest')
  sent.mockClear()
  host('send_transfer_description', 't-guest', {
    round: 1,
    type: 'offer',
    sdp: 'stale',
  })
  expect(sent).not.toHaveBeenCalled()
  vi.advanceTimersByTime(4999)
  const user = buildMockUser({
    id: 'new',
    roomId: 'room',
    clientId: 'client-guest',
  })
  roomStore.addMember(room, user)
  const returned = connect('new')
  rejoinTransfers(io, room, user, 'previous')
  expect(sent).toHaveBeenCalledWith(
    'host',
    'transfer_rejoined',
    't-guest',
    'new',
  )
  expect(sent).toHaveBeenCalledWith(
    'new',
    'transfer_rejoined',
    't-guest',
    'host',
  )
  vi.advanceTimersByTime(5000)
  guest('end_transfer', 't-guest', { status: 'completed' })
  expect(activeTransfers.size).toBe(1)
  returned('end_transfer', 't-guest', { status: 'completed' })
  expect(activeTransfers.size).toBe(0)
  expect(room.messages[0]).toMatchObject({ state: { status: 'completed' } })
})

it.each(['原页回来', '未能回来'])(
  '接收端断线后%s，保留的发送名额只递补一次，旧连接不能提前结算',
  outcome => {
    vi.useFakeTimers()
    const { room, io, connect, guest, offer, peer, sent, leave } = negotiated([
      'guest',
      'b',
      'c',
      'd',
    ])
    offer('b', 'c')
    offer('d')
    for (const id of ['b', 'c', 'd']) peer(id)('accept_transfer', 't-' + id)
    sent.mockClear()
    leave('guest')
    vi.advanceTimersByTime(TRANSFER_REJOIN_MS / 2)
    guest('end_transfer', 't-guest', { status: 'completed' })
    const started = () =>
      sent.mock.calls.filter(
        ([to, name]) => to === 'host' && name === 'transfer_accepted',
      )
    expect(started()).toEqual([])
    if (outcome === '原页回来') {
      const user = buildMockUser({
        id: 'new',
        roomId: room.id,
        clientId: 'client-guest',
      })
      roomStore.addMember(room, user)
      const returned = connect(user.id)
      rejoinTransfers(io, room, user, 'previous')
      vi.advanceTimersByTime(TRANSFER_REJOIN_MS)
      expect(started()).toEqual([])
      returned('end_transfer', 't-guest', { status: 'completed' })
      expect(room.messages[0]).toMatchObject({ state: { status: 'completed' } })
    } else {
      vi.advanceTimersByTime(TRANSFER_REJOIN_MS)
      expect(room.messages[0]).toMatchObject({
        state: { status: 'failed', failure: 'disconnected' },
      })
    }
    guest('end_transfer', 't-guest', { status: 'cancelled' })
    expect(started()).toEqual([['host', 'transfer_accepted', 't-c']])
    expect(activeTransfers.get('t-d')?.phase).toBe('queued')
  },
)

it('房主保护期间仍接受接收端已在途的完成结果，原通道等待独立到期', () => {
  vi.useFakeTimers()
  const { room, leave, guest } = negotiated()
  room.resumeTokens.set('client-host', { requestId: 'owner', token: 'token2' })
  leave('host')
  vi.advanceTimersByTime(4999)
  guest('end_transfer', 't-guest', { status: 'completed' })
  expect(room.messages[0]).toMatchObject({ state: { status: 'completed' } })
  vi.advanceTimersByTime(1)
  expect(activeTransfers.size).toBe(0)
  expect(room.hostId).toBe('')
})

it.each(['host', 'guest'])(
  '双方短断，其他成员先回来，%s 先恢复时等另一方确认才重绑直连',
  first => {
    vi.useFakeTimers()
    const { room, io, leave, connect, sent, guest } = negotiated()
    room.resumeTokens.set('client-host', {
      requestId: 'owner',
      token: 'token2',
    })
    leave('host')
    leave('guest')
    sent.mockClear()
    rejoinTransfers(
      io,
      room,
      room.users.find(user => user.id === 'other')!,
      'unrelated',
    )
    function restore(id: string) {
      const user = buildMockUser({
        id: 'new-' + id,
        clientId: 'client-' + id,
        roomId: room.id,
      })
      roomStore.addMember(room, user)
      if (id === 'host') {
        roomStore.cancelHostProtection(room.id)
        room.hostId = user.id
      }
      const send = connect(user.id)
      rejoinTransfers(io, room, user, id === 'host' ? 'owner' : 'previous')
      return send
    }
    const a = restore(first)
    expect(sent).not.toHaveBeenCalled()
    const b = restore(first === 'host' ? 'guest' : 'host')
    expect(sent.mock.calls).toEqual(
      expect.arrayContaining([
        ['new-guest', 'transfer_rejoined', 't-guest', 'new-host'],
        ['new-host', 'transfer_rejoined', 't-guest', 'new-guest'],
      ]),
    )
    vi.advanceTimersByTime(TRANSFER_REJOIN_MS)
    guest('end_transfer', 't-guest', { status: 'completed' })
    expect(activeTransfers.has('t-guest')).toBe(true)
    const receiver = first === 'guest' ? a : b
    receiver('end_transfer', 't-guest', { status: 'completed' })
    expect(room.messages[0]).toMatchObject({ state: { status: 'completed' } })
    expect(activeTransfers.has('t-guest')).toBe(false)
  },
)

it('两端先后断线共用一个期限，只有一方重入不能恢复或延长期限', () => {
  vi.useFakeTimers()
  const { room, io, leave, sent } = negotiated()
  room.resumeTokens.set('client-host', { requestId: 'owner', token: 'token2' })
  leave('guest')
  vi.advanceTimersByTime(4000)
  leave('host')
  const user = buildMockUser({
    id: 'new',
    roomId: 'room',
    clientId: 'client-guest',
  })
  roomStore.addMember(room, user)
  sent.mockClear()
  rejoinTransfers(io, room, user, 'previous')
  expect(sent).not.toHaveBeenCalled()
  vi.advanceTimersByTime(999)
  expect(activeTransfers.size).toBe(1)
  vi.advanceTimersByTime(1)
  expect(activeTransfers.size).toBe(0)
  expect(sent).toHaveBeenCalledWith(
    'new',
    'transfer_ended',
    't-guest',
    expect.objectContaining({ status: 'failed', failure: 'disconnected' }),
  )
})

it.each(['原页重入', '最后一片确认'])(
  '房间已断线五秒，超时回调仍在排队时收到%s也要结算为断线',
  event => {
    vi.useFakeTimers()
    const { room, io, leave, guest, sent } = negotiated()
    room.resumeTokens.set('client-host', {
      requestId: 'owner',
      token: 'token2',
    })
    leave(event === '原页重入' ? 'guest' : 'host')
    sent.mockClear()
    const now = performance.now() + TRANSFER_REJOIN_MS
    const clock = vi.spyOn(performance, 'now').mockReturnValue(now)
    try {
      if (event === '原页重入') {
        const user = buildMockUser({
          id: 'new',
          roomId: 'room',
          clientId: 'client-guest',
        })
        roomStore.addMember(room, user)
        rejoinTransfers(io, room, user, 'previous')
      } else guest('end_transfer', 't-guest', { status: 'completed' })
    } finally {
      clock.mockRestore()
    }
    expect(room.messages[0]).toMatchObject({
      state: { status: 'failed', failure: 'disconnected' },
    })
    expect(activeTransfers.size).toBe(0)
    vi.advanceTimersByTime(TRANSFER_REJOIN_MS)
    expect(
      sent.mock.calls.filter(([, name]) => name === 'transfer_ended'),
    ).toHaveLength(2)
    expect(
      sent.mock.calls.some(([, name]) => name === 'transfer_rejoined'),
    ).toBe(false)
  },
)

it.each(['换页', '超时'])('接收方断线后%s不能接管旧传输', kind => {
  vi.useFakeTimers()
  const { room, io, leave, sent } = negotiated()
  leave('guest')
  const user = buildMockUser({
    id: 'new',
    roomId: 'room',
    clientId: 'client-guest',
  })
  roomStore.addMember(room, user)
  if (kind === '超时') vi.advanceTimersByTime(5000)
  rejoinTransfers(io, room, user, kind === '超时' ? 'previous' : undefined)
  expect(activeTransfers.size).toBe(0)
  expect(sent).not.toHaveBeenCalledWith(
    'host',
    'transfer_rejoined',
    't-guest',
    'new',
  )
  expect(room.messages[0]).toMatchObject({
    state: { status: 'failed', failure: 'disconnected' },
  })
})

describe('两人房间的文件分享', () => {
  it('失败原因和诊断限长，双方收到同一份结果，只附加有效版本号', () => {
    const { guest, host, offer, sent, room, setBuild } = setup()
    setBuild('host', '0123456789abcdef')
    setBuild('guest', '1234567 extra')
    offer('guest')
    guest('accept_transfer', 't-guest')
    sent.mockClear()
    const reason = '错'.repeat(500)
    const details = '详'.repeat(4096)
    const ref = activeTransfers.get('t-guest')!.taskId
    guest('end_transfer', 't-guest', {
      status: 'failed',
      reason: reason + '超长',
      details: details + '超长',
      // @ts-expect-error 未经验证的浏览器不能向日志注入任意阶段
      checkpoint: 'private-ice',
    })
    host('end_transfer', 't-guest', { status: 'cancelled' })
    const result = {
      status: 'failed',
      failure: 'unknown',
      reason,
      details: [
        details,
        '发送端版本 0123456789ab · 接收端版本 未知',
        '服务端转发 offer 否 / answer 否 · ICE 发送端 0 / 接收端 0 · 重试 0 次',
        '任务编号 ' + ref,
      ].join('\n'),
    }
    for (const id of ['host', 'guest'])
      expect(sent).toHaveBeenCalledWith(id, 'transfer_ended', 't-guest', result)
    expect(room.messages).toMatchObject([{ state: result }])
    expect(activeTransfers.size).toBe(0)
  })

  it('缺少失败原因不能结束传输，发送端可在没有可选诊断或版本时报告失败', () => {
    const { offer, host, guest, sent, room } = setup()
    offer('guest')
    guest('accept_transfer', 't-guest')
    sent.mockClear()
    // @ts-expect-error Socket.IO 收到的事件可能缺少必填字段
    host('end_transfer', 't-guest', { status: 'failed' })
    expect(sent).not.toHaveBeenCalled()
    expect(activeTransfers.get('t-guest')?.phase).toBe('active')

    host('end_transfer', 't-guest', { status: 'failed', reason: '读文件失败' })
    const result = {
      status: 'failed',
      failure: 'unknown',
      reason: '读文件失败',
      details: expect.stringContaining('发送端版本 未知 · 接收端版本 未知'),
    }
    expect(sent).toHaveBeenCalledWith(
      'guest',
      'transfer_ended',
      't-guest',
      result,
    )
    expect(room.messages).toMatchObject([{ state: result }])
  })

  it('一条分享记录从邀请更新至确认完成，发送者无法提前标记成功', () => {
    const r = setup()
    r.guest(
      'send_transfer_offer',
      file,
      1,
      [{ id: 'wrong', receiverId: 'host' }],
      vi.fn(),
    )
    expect(activeTransfers.size).toBe(0)
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: 'first', receiverId: 'guest' }],
      vi.fn(),
    )
    expect(r.room.messages).toMatchObject([
      { state: { status: 'offered' }, revision: 1, position: 0 },
    ])
    r.guest('accept_transfer', 'first')
    const taskId = activeTransfers.get('first')!.taskId
    r.host('end_transfer', 'first', { status: 'completed' })
    expect(r.room.messages).toMatchObject([
      { type: 'share', content: file.name, state: { status: 'accepted' } },
    ])
    r.guest('end_transfer', 'first', { status: 'completed' })
    r.guest('end_transfer', 'first', { status: 'completed' })
    expect(r.room.messages).toMatchObject([
      { type: 'share', state: { status: 'completed' } },
    ])
    // The receipt identifies the same task even without an ICE report.
    for (const member of ['host', 'guest'])
      expect(r.sent).toHaveBeenCalledWith(
        member,
        'transfer_ended',
        'first',
        { status: 'completed' },
        expect.objectContaining({ taskId, rounds: [] }),
      )
    expect(screening(r.room).live(false).recentTasks?.[0]?.taskId).toBe(taskId)
    expect(activeTransfers.size).toBe(0)
  })
  it('拒绝、取消或离房会释放会话，迟到的旧事件不会结束下一笔传输', () => {
    const r = setup()
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: '1', receiverId: 'guest' }],
      vi.fn(),
    )
    r.guest('end_transfer', '1', { status: 'rejected' })
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: '2', receiverId: 'guest' }],
      vi.fn(),
    )
    r.host('end_transfer', '1', { status: 'cancelled' })
    expect(activeTransfers.get('2')?.id).toBe('2')
    r.host('end_transfer', '2', { status: 'cancelled' })
    expect(activeTransfers.size).toBe(0)
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: '3', receiverId: 'guest' }],
      vi.fn(),
    )
    r.leave('guest')
    expect(
      r.room.messages.map(m => m.type === 'share' && m.state.status),
    ).toEqual(['rejected', 'cancelled', 'failed'])
    expect(activeTransfers.size).toBe(0)
    expect(r.sent).toHaveBeenCalledWith(
      'host',
      'transfer_ended',
      '3',
      expect.objectContaining({ status: 'failed' }),
    )
  })
})

it('影片已换版或内容与已发布影片不一致时拒绝邀请，不通知接收者', () => {
  const { host, room, sent } = setup()
  const targets = [{ id: 'stale', receiverId: 'guest' }]
  for (const [scenario, revision, candidate] of [
    ['旧版本', 0, file],
    ['大小不符', 1, { ...file, size: file.size + 1 }],
    ['哈希不符', 1, { ...file, sha256: 'b'.repeat(64) }],
  ] as const) {
    const reply = vi.fn()
    host('send_transfer_offer', candidate, revision, targets, reply)
    expect(reply, scenario).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ success: false, code: 'invalid_media' }),
    )
  }
  expect(sent).not.toHaveBeenCalled()
  expect(activeTransfers.size).toBe(0)
  expect(room.messages).toEqual([])
})

it('同一成员已有邀请时整批退回，拒绝后可重邀但不能复用历史卡片 ID', () => {
  const { peer, offer, room, sent } = setup(['a', 'b'])
  expect(offer('a')).toEqual({ success: true })
  const targets = [
    { id: 'next-b', receiverId: 'b' },
    { id: 'next-a', receiverId: 'a' },
  ]
  const reply = vi.fn()
  sent.mockClear()
  peer('host')('send_transfer_offer', file, 1, targets, reply)
  expect(reply).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ success: false, code: 'busy' }),
  )
  expect(sent).not.toHaveBeenCalled()
  expect([...activeTransfers.keys()]).toEqual(['t-a'])
  peer('a')('end_transfer', 't-a', { status: 'rejected' })
  expect(offer('a')).toMatchObject({ success: false, code: 'invalid_input' })
  peer('host')('send_transfer_offer', file, 1, targets, reply)
  expect(reply).toHaveBeenLastCalledWith({ success: true })
  expect(room.messages).toMatchObject([
    { transferId: 't-a', state: { status: 'rejected' } },
    { transferId: 'next-b', state: { status: 'offered' } },
    { transferId: 'next-a', state: { status: 'offered' } },
  ])
})

it('单次最多邀请两位，整批校验后才建卡；之后可继续分享', () => {
  const { room, offer } = setup(['a', 'b', 'c', 'd'])
  expect(offer('a', 'b', 'c')).toMatchObject({
    success: false,
    code: 'invalid_input',
  })
  expect(offer('a', 'missing')).toMatchObject({
    success: false,
    code: 'member_missing',
  })
  expect(room.messages).toHaveLength(0)
  expect(activeTransfers.size).toBe(0)
  expect(offer('a', 'b')).toEqual({ success: true })
  expect(offer('c', 'd')).toEqual({ success: true })
  expect(activeTransfers.size).toBe(4)
  expect(room.messages).toHaveLength(4)
})

it('两批邀请按接受顺序排队，每空出一个发送槽只启动一笔传输', () => {
  const { offer, peer, sent } = setup(['a', 'b', 'c', 'd'])
  function expectBoth(
    event: 'transfer_queued' | 'transfer_accepted',
    ...receivers: string[]
  ) {
    const notifications = sent.mock.calls.filter(([, name]) => name === event)
    expect(notifications).toHaveLength(receivers.length * 2)
    for (const id of receivers) {
      expect(notifications).toContainEqual(['host', event, 't-' + id])
      expect(notifications).toContainEqual([id, event, 't-' + id])
    }
  }
  offer('a', 'b')
  offer('c', 'd')
  for (const id of ['a', 'b', 'd', 'c']) peer(id)('accept_transfer', 't-' + id)
  expectBoth('transfer_queued', 'a', 'b', 'd', 'c')
  expectBoth('transfer_accepted', 'a', 'b')

  peer('a')('end_transfer', 't-a', { status: 'completed' })
  expectBoth('transfer_accepted', 'a', 'b', 'd')
  peer('a')('end_transfer', 't-a', { status: 'completed' })
  expectBoth('transfer_accepted', 'a', 'b', 'd')
  peer('b')('end_transfer', 't-b', { status: 'cancelled' })
  expectBoth('transfer_accepted', 'a', 'b', 'd', 'c')
})

it.each(['自己打开了同一影片', '已不在成员列表'])(
  '排队中%s，空位直接给下一人，迟到的取消不能再释放一个名额',
  change => {
    const { offer, peer, sent, room } = setup(['a', 'b', 'c', 'd', 'e'])
    offer('a', 'b')
    offer('c', 'd')
    offer('e')
    for (const id of ['a', 'b', 'c', 'd', 'e'])
      peer(id)('accept_transfer', 't-' + id)
    expect(activeTransfers.get('t-c')?.phase).toBe('queued')
    const receiver = itemAt(room.users, 3)
    if (change === '已不在成员列表') roomStore.removeMember(room, receiver.id)
    else {
      receiver.matchedRevision = room.media.revision
      receiver.playbackStatus = 'ready'
    }
    sent.mockClear()
    peer('a')('end_transfer', 't-a', { status: 'completed' })
    expect(activeTransfers.has('t-c')).toBe(false)
    expect(room.messages[2]).toMatchObject({
      transferId: 't-c',
      state: { status: 'cancelled' },
    })
    for (const id of ['c', 'host'])
      expect(sent).toHaveBeenCalledWith(id, 'transfer_ended', 't-c', {
        status: 'cancelled',
      })
    peer('c')('end_transfer', 't-c', { status: 'cancelled' })
    expect(
      sent.mock.calls.filter(([, event]) => event === 'transfer_accepted'),
    ).toHaveLength(2)
    for (const id of ['d', 'host'])
      expect(sent).toHaveBeenCalledWith(id, 'transfer_accepted', 't-d')
    expect(activeTransfers.get('t-e')?.phase).toBe('queued')
  },
)

it('房主离开一次结束传输、排队和邀请，清理过程中不启动下一笔直连', () => {
  const ids = ['a', 'b', 'c', 'd']
  const { offer, peer, sent, leave, room } = setup(ids)
  expect(offer('a', 'b')).toEqual({ success: true })
  expect(offer('c', 'd')).toEqual({ success: true })
  for (const id of ['a', 'b', 'c']) peer(id)('accept_transfer', 't-' + id)
  sent.mockClear()
  leave('host')
  peer('d')('accept_transfer', 't-d')
  expect(activeTransfers.size).toBe(0)
  expect(room.messages).toMatchObject(
    ids.map(() => ({ state: { status: 'failed' } })),
  )
  expect(sent.mock.calls.some(([, name]) => name === 'transfer_accepted')).toBe(
    false,
  )
  for (const id of ids)
    expect(sent).toHaveBeenCalledWith(
      id,
      'transfer_ended',
      't-' + id,
      expect.objectContaining({ status: 'failed' }),
    )
})

it('只有邀请中的接收者可拒绝，尚未获得槽位不能确认完成', () => {
  const { offer, peer, sent, room } = setup(['a', 'b', 'c'])
  expect(offer('a', 'b')).toEqual({ success: true })
  expect(offer('c')).toEqual({ success: true })
  peer('a')('accept_transfer', 't-a')
  peer('b')('accept_transfer', 't-b')
  sent.mockClear()
  peer('host')('end_transfer', 't-c', { status: 'rejected' })
  peer('c')('end_transfer', 't-c', { status: 'completed' })
  expect(sent).not.toHaveBeenCalled()
  peer('c')('accept_transfer', 't-c')
  expect(sent).toHaveBeenCalledWith('c', 'transfer_queued', 't-c')
  sent.mockClear()
  peer('c')('end_transfer', 't-c', { status: 'completed' })
  peer('c')('end_transfer', 't-c', { status: 'rejected' })
  expect(sent).not.toHaveBeenCalled()
  peer('c')('end_transfer', 't-c', { status: 'cancelled' })
  expect(room.messages[2]).toMatchObject({ state: { status: 'cancelled' } })
  expect(activeTransfers.size).toBe(2)
})

it('影片恰好 8 GiB 时可同时邀请两人', () => {
  const size = 8 * 1024 ** 3
  const { room, offer } = setup(['a', 'b'], size)
  expect(offer('a', 'b')).toEqual({ success: true })
  expect(room.messages).toMatchObject([{ size }, { size }])
  expect(activeTransfers.size).toBe(2)
})

it('影片超过 8 GiB 一字节时整批拒绝，不建卡也不通知接收者', () => {
  const { room, offer, sent } = setup(['a', 'b'], 8 * 1024 ** 3 + 1)
  expect(offer('a', 'b')).toMatchObject({
    success: false,
    code: 'invalid_media',
  })
  expect(room.messages).toHaveLength(0)
  expect(activeTransfers.size).toBe(0)
  expect(sent).not.toHaveBeenCalled()
})

it('SDP 和 ICE 只在获得槽位的双方间转发，SDP 还须匹配收发方向', () => {
  const { offer, peer, sent } = setup(['a', 'b', 'c'])
  const host = peer('host'),
    a = peer('a'),
    b = peer('b'),
    c = peer('c')
  const request = { round: 0, type: 'offer', sdp: 'request' } as const
  const answer = { round: 0, type: 'answer', sdp: 'answer' } as const
  const ice = {
    round: 0,
    candidate: 'candidate',
    sdpMid: '0',
    sdpMLineIndex: 0,
    usernameFragment: 'u',
  }
  expect(offer('a', 'b')).toEqual({ success: true })
  expect(offer('c')).toEqual({ success: true })
  sent.mockClear()
  host('send_transfer_description', 't-a', request)
  a('send_ice_candidate', 't-a', ice)
  expect(sent).not.toHaveBeenCalled()

  for (const id of ['a', 'b', 'c']) peer(id)('accept_transfer', 't-' + id)
  expect(sent).toHaveBeenCalledWith('c', 'transfer_queued', 't-c')
  sent.mockClear()
  host('send_transfer_description', 't-c', request)
  c('send_ice_candidate', 't-c', ice)
  b('send_transfer_description', 't-a', answer)
  b('send_ice_candidate', 't-a', ice)
  host('send_transfer_description', 't-a', answer)
  a('send_transfer_description', 't-a', request)
  expect(sent).not.toHaveBeenCalled()

  host('send_transfer_description', 't-a', request)
  a('send_transfer_description', 't-a', answer)
  host('send_ice_candidate', 't-a', ice)
  a('send_ice_candidate', 't-a', ice)
  expect(sent.mock.calls).toEqual([
    ['a', 'transfer_description', 't-a', request],
    ['host', 'transfer_description', 't-a', answer],
    ['a', 'ice_candidate', 't-a', ice],
    ['host', 'ice_candidate', 't-a', ice],
  ])
  a('end_transfer', 't-a', { status: 'completed' })
  sent.mockClear()
  a('send_transfer_description', 't-a', answer)
  host('send_ice_candidate', 't-a', ice)
  expect(sent).not.toHaveBeenCalled()
  host('send_transfer_description', 't-c', request)
  expect(sent).toHaveBeenCalledExactlyOnceWith(
    'c',
    'transfer_description',
    't-c',
    request,
  )
})

it('接受与邀请超时同时到达，先处理接受也不能启动传输或占用名额', () => {
  vi.useFakeTimers()
  const { offer, guest, sent, room } = setup()
  offer('guest')
  const now = performance.now() + 120_000
  const clock = vi.spyOn(performance, 'now').mockReturnValue(now)
  try {
    guest('accept_transfer', 't-guest')
  } finally {
    clock.mockRestore()
  }
  expect(room.messages[0]).toMatchObject({
    state: { status: 'failed', failure: 'timeout' },
  })
  expect(activeTransfers.size).toBe(0)
  expect(
    sent.mock.calls.some(([, event]) => event === 'transfer_accepted'),
  ).toBe(false)
  vi.advanceTimersByTime(120_000)
  expect(
    sent.mock.calls.filter(([, event]) => event === 'transfer_ended'),
  ).toHaveLength(2)
})

it('P1-03 页面一直没加载时，服务端在 120 秒撤销邀请，迟到接受不能排队', () => {
  vi.useFakeTimers()
  try {
    const r = setup()
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: 'slow', receiverId: 'guest' }],
      vi.fn(),
    )
    vi.advanceTimersByTime(119_999)
    expect(activeTransfers.get('slow')?.phase).toBe('invited')
    vi.advanceTimersByTime(1)
    r.guest('accept_transfer', 'slow')
    expect(activeTransfers.size).toBe(0)
    expect(r.room.messages[0]).toMatchObject({
      state: { status: 'failed', reason: '分享邀请已超时' },
    })
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: 'retry', receiverId: 'guest' }],
      vi.fn(),
    )
    r.guest('accept_transfer', 'retry')
    vi.advanceTimersByTime(120_000)
    expect(activeTransfers.get('retry')?.phase).toBe('active')
    expect(console.warn).toHaveBeenCalledTimes(1)
    expect(
      JSON.parse(itemAt(vi.mocked(console.warn).mock.calls, 0)[0]),
    ).toMatchObject({
      event: 'transfer.failed',
      phase: 'invited',
      trigger: 'invitation_timeout',
    })
  } finally {
    vi.useRealTimers()
  }
})

it('A3 只分享已发布目标，准备存储时已自行匹配的接收者不再占槽', () => {
  const r = setup()
  r.host(
    'send_transfer_offer',
    { ...file, name: 'private.mp4' },
    1,
    [{ id: 'race', receiverId: 'guest' }],
    vi.fn(),
  )
  expect(r.room.messages).toMatchObject([{ content: file.name }])
  expect(r.sent).toHaveBeenCalledWith(
    'guest',
    'receive_transfer_offer',
    'race',
    file,
    1,
  )
  itemAt(r.room.users, 1).matchedRevision = 1
  itemAt(r.room.users, 1).playbackStatus = 'failed'
  r.guest('accept_transfer', 'race')
  expect(activeTransfers.size).toBe(0)
  expect(r.room.messages[0]).toMatchObject({ state: { status: 'cancelled' } })
  const reply = vi.fn()
  r.host(
    'send_transfer_offer',
    file,
    1,
    [{ id: 'race2', receiverId: 'guest' }],
    reply,
  )
  expect(reply).toHaveBeenCalledWith(
    expect.objectContaining({ success: false, code: 'invalid_media' }),
  )
})

it('分享必须由房主发起，其他成员的请求不产生成员通知或占用接收名额', () => {
  const { guest, host, offer, sent } = setup(['guest', 'other'])
  const reply = vi.fn()
  const targets = [{ id: 't-other', receiverId: 'other' }]
  guest('send_transfer_offer', file, 1, targets, reply)
  expect(reply).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'forbidden' }),
  )
  // @ts-expect-error Legacy or malformed client omitted the acknowledgement.
  host('send_transfer_offer', file, 1, targets)
  expect(sent).not.toHaveBeenCalled()
  expect(activeTransfers.size).toBe(0)
  expect(offer('other')).toEqual({ success: true })
})

it('房主身份变化后，旧直连的信令、重试和完成回执均不能修改房间', () => {
  const { room, host, guest, sent } = negotiated()
  const id = 't-guest'
  room.hostId = 'other'
  guest('request_ice_restart', id, 0)
  host('send_transfer_description', id, {
    round: 1,
    type: 'offer',
    sdp: 'stale',
  })
  guest('end_transfer', id, { status: 'completed' })
  expect(sent).not.toHaveBeenCalled()
  expect(activeTransfers.get(id)?.signals?.iceRestarts).toBe(0)
  expect(activeTransfers.get(id)?.phase).toBe('active')
})

it('重试不能抢占首次协商，迟到或重复的 offer 不能覆盖当前轮的应答', () => {
  const { offer, host, guest, sent } = setup()
  const id = 't-guest'
  offer('guest')
  guest('accept_transfer', id)
  sent.mockClear()
  const first = { round: 0, type: 'offer', sdp: 'first' } as const
  const next = { round: 1, type: 'offer', sdp: 'next' } as const
  const answer = { round: 1, type: 'answer', sdp: 'answer' } as const
  host('send_transfer_description', id, next)
  host('send_transfer_description', id, first)
  host('send_transfer_description', id, { ...first, sdp: 'duplicate' })
  guest('send_transfer_description', id, { ...answer, round: 0 })
  host('send_transfer_description', id, next)
  host('send_transfer_description', id, first)
  guest('send_transfer_description', id, answer)
  host('send_transfer_description', id, next)
  guest('request_ice_restart', id, 1)
  expect(sent.mock.calls).toEqual([
    ['guest', 'transfer_description', id, first],
    ['host', 'transfer_description', id, { ...answer, round: 0 }],
    ['guest', 'transfer_description', id, next],
    ['host', 'transfer_description', id, answer],
    ['host', 'ice_restart_requested', id, 1],
  ])
})

it('重复、缺字段或时间矛盾的路径报告不能覆盖有效观测，不影响当前协商', () => {
  const { guest, sent } = negotiated()
  const id = 't-guest'
  const attempt = { round: 0, families: [], protocols: [] }
  const ready = { local: {}, remote: {}, round: 0, ms: 50 }
  const trace = { attempts: [attempt], ready, firstChunkMs: 51, rejected: 1 }
  guest('report_ice_trace', id, trace)
  const transfer = activeTransfers.get(id)!
  expect(transfer.receiverTrace).toEqual(trace)
  for (const invalid of [
    { attempts: [] },
    { attempts: [attempt, attempt] },
    { rejected: 1000 },
    { ready: { ...ready, round: 1 } },
    { ready: { ...ready, ms: -1 } },
    { ready: { ...ready, remote: null } },
    { attempts: [{ ...attempt, probes: [{ local: {}, requestsSent: 1 }] }] },
  ]) {
    guest('report_ice_trace', id, {
      ...trace,
      firstChunkMs: 99,
      ...invalid,
    } as IceTrace)
    expect(transfer.receiverTrace).toEqual(trace)
  }
  guest('report_ice_trace', id, { ...trace, firstChunkMs: 49 })
  expect(transfer.receiverTrace).not.toHaveProperty('firstChunkMs')
  expect(transfer.receiverTrace?.ready).toEqual(ready)
  guest('request_ice_restart', id, 0)
  expect(sent).toHaveBeenCalledExactlyOnceWith(
    'host',
    'ice_restart_requested',
    id,
    0,
  )
})

it('错误 SDP 不占用协商轮次，重复应答和未应答轮次的重启请求不转发', () => {
  const { host, guest, sent } = negotiated()
  const id = 't-guest'
  const offer = { round: 1, type: 'offer', sdp: 'new' } as const
  const answer = { round: 1, type: 'answer', sdp: 'reply' } as const
  for (const sdp of [undefined, null, 1, '', '  '])
    host('send_transfer_description', id, { ...offer, sdp: sdp as string })
  expect(sent).not.toHaveBeenCalled()
  const extra = { ...offer, private: 'secret' }
  host('send_transfer_description', id, extra)
  guest('request_ice_restart', id, 1)
  guest('send_transfer_description', id, { ...answer, sdp: '' })
  guest('send_transfer_description', id, answer)
  guest('send_transfer_description', id, answer)
  guest('request_ice_restart', id, 1)
  expect(sent.mock.calls).toEqual([
    ['guest', 'transfer_description', id, offer],
    ['host', 'transfer_description', id, answer],
    ['host', 'ice_restart_requested', id, 1],
  ])
})

it('ICE 字段错误、越权和轮次不符不计数也不转发，保留空串结束标记', () => {
  const { host, guest, sent, peer } = negotiated()
  const id = 't-guest'
  const ice = {
    round: 0,
    candidate: 'candidate',
    sdpMid: '0',
    sdpMLineIndex: 0,
    usernameFragment: null,
  }
  for (const invalid of [
    { candidate: null },
    { candidate: 1 },
    { sdpMid: 2 },
    { usernameFragment: {} },
    { sdpMLineIndex: -1 },
    { sdpMLineIndex: 1.5 },
    { sdpMLineIndex: 65536 },
    { sdpMid: null, sdpMLineIndex: null },
    { round: 1 },
  ])
    guest('send_ice_candidate', id, { ...ice, ...invalid } as typeof ice)
  peer('other')('send_ice_candidate', id, ice)
  host('send_transfer_description', id, { type: 'offer', sdp: 'new', round: 1 })
  guest('send_ice_candidate', id, ice)
  expect(activeTransfers.get(id)?.signals?.receiverCandidates).toBe(0)
  expect(sent).toHaveBeenCalledOnce()
  const end = {
    ...ice,
    round: 1,
    candidate: '',
    sdpMid: null,
    sdpMLineIndex: null,
  }
  const extra = { ...end, private: 'secret' }
  guest('send_ice_candidate', id, extra)
  expect(sent).toHaveBeenLastCalledWith('host', 'ice_candidate', id, end)
})

it.each(['换片', '接收人成为房主', '发送人失去房主身份'])(
  '原页面重连时已%s，旧直连失效，重复回执和超时不能二次结算',
  change => {
    vi.useFakeTimers()
    const { room, io, leave, connect, sent } = negotiated()
    const sender = change === '发送人失去房主身份'
    const id = sender ? 'host' : 'guest'
    const clientId = 'client-' + id
    room.resumeTokens.set(clientId, { requestId: 'previous', token: 'token' })
    leave(id)
    expect(sent).toHaveBeenCalledWith(
      sender ? 'guest' : 'host',
      'transfer_interrupted',
      't-guest',
    )
    const user = buildMockUser({ id: 'new', clientId, roomId: room.id })
    roomStore.addMember(room, user)
    if (change === '换片') room.media.revision++
    else {
      roomStore.cancelHostProtection(room.id)
      room.hostId = sender ? 'other' : user.id
    }
    const returned = connect(user.id)
    sent.mockClear()
    rejoinTransfers(io, room, user, 'previous')
    expect(activeTransfers.has('t-guest')).toBe(false)
    rejoinTransfers(io, room, user, 'previous')
    returned('end_transfer', 't-guest', { status: 'completed' })
    vi.advanceTimersByTime(TRANSFER_REJOIN_MS)
    expect(
      sent.mock.calls.filter(([, name]) => name === 'transfer_rejoined'),
    ).toHaveLength(0)
    expect(
      sent.mock.calls.filter(([, name]) => name === 'transfer_ended'),
    ).toHaveLength(2)
    expect(room.messages[0]).toMatchObject({
      state: { status: 'failed', failure: 'disconnected' },
    })
  },
)

it('接收端换页释放原名额，旧连接的迟到事件不影响并行传输与递补者', () => {
  vi.useFakeTimers()
  const { room, io, offer, peer, leave, sent, guest } = negotiated([
    'guest',
    'b',
    'c',
    'd',
  ])
  offer('b', 'c')
  offer('d')
  for (const id of ['b', 'c', 'd']) peer(id)('accept_transfer', 't-' + id)
  leave('guest')
  const user = buildMockUser({
    id: 'new',
    clientId: 'client-guest',
    roomId: room.id,
  })
  roomStore.addMember(room, user)
  sent.mockClear()
  rejoinTransfers(io, room, user, 'another-tab')
  guest('end_transfer', 't-guest', { status: 'completed' })
  rejoinTransfers(io, room, user, 'previous')
  vi.advanceTimersByTime(TRANSFER_REJOIN_MS)
  expect(
    sent.mock.calls.filter(
      ([to, name]) => to === 'host' && name === 'transfer_accepted',
    ),
  ).toEqual([['host', 'transfer_accepted', 't-c']])
  expect(activeTransfers.has('t-guest')).toBe(false)
  expect(activeTransfers.get('t-b')?.phase).toBe('active')
  expect(activeTransfers.get('t-d')?.phase).toBe('queued')
  peer('b')('end_transfer', 't-b', { status: 'completed' })
  expect(room.messages[1]).toMatchObject({
    transferId: 't-b',
    state: { status: 'completed' },
  })
  expect(activeTransfers.get('t-d')?.phase).toBe('active')
})
