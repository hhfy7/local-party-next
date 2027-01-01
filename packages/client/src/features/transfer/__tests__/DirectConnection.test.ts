// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { DirectConnection } from '../DirectConnection'
import type { TransferSocket } from '../TransferSession'
import { Peer } from './mockData'

function connect(sender = true) {
  const socket = { connected: true, emit: vi.fn() }
  const callbacks = {
    canSelect: () => true,
    onSelected: vi.fn(),
    onReady: vi.fn(),
    fileSize: 3,
    offset: undefined,
    onRecovery: vi.fn(),
    onFailure: vi.fn(),
    onStunError: vi.fn(),
  }
  const connection = new DirectConnection(
    socket as unknown as TransferSocket,
    't1',
    sender,
    callbacks,
  )
  const peer = Peer.last
  if (!sender) peer.ondatachannel?.({ channel: peer.channel })
  return { connection, peer, socket, ...callbacks }
}

const turn = () => vi.advanceTimersByTimeAsync(0)
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('RTCPeerConnection', Peer)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each(['createOffer', 'setLocalDescription'] as const)(
  '首次重试的 %s 在末轮已连通后才失败，不能中断新路径',
  async step => {
    const { connection, peer, socket, onFailure, onReady } = connect()
    await connection.ice.sendDescription('offer')
    await connection.applyDescription({
      type: 'answer',
      round: 0,
      sdp: 'answer',
    })
    let reject!: (reason: Error) => void
    const pending = new Promise<never>((_, fail) => {
      reject = fail
    })
    if (step === 'createOffer') peer.createOffer.mockReturnValueOnce(pending)
    else vi.spyOn(peer, 'setLocalDescription').mockReturnValueOnce(pending)
    connection.ice.restart(0, 'peer')
    await vi.advanceTimersByTimeAsync(12_000)
    expect(socket.emit).toHaveBeenLastCalledWith(
      'send_transfer_description',
      't1',
      expect.objectContaining({ round: 2 }),
    )
    await connection.applyDescription({
      type: 'answer',
      round: 2,
      sdp: 'new answer',
    })
    peer.iceConnectionState = 'connected'
    peer.oniceconnectionstatechange?.()
    peer.channel.onopen?.()
    peer.channel.onmessage?.({ data: 'ready' })
    expect(onReady).toHaveBeenCalledOnce()
    reject(Error('stale'))
    await turn()
    expect(onFailure).not.toHaveBeenCalled()
    connection.close()
  },
)

it('当前轮次协商失败时立即报错，不能一并吞掉有效错误', async () => {
  const { connection, peer, onFailure } = connect()
  peer.createOffer.mockRejectedValueOnce(Error('current'))
  connection.ice.restart(0, 'peer')
  await turn()
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('重新协商'),
  )
  connection.close()
})

it('本地重启只转发新凭据的候选，旧通道报告连接也要等新轮应答', async () => {
  const { connection, socket, peer, onRecovery } = connect()
  await connection.ice.sendDescription('offer')
  await connection.applyDescription({ type: 'answer', round: 0, sdp: 'old' })
  peer.createOffer.mockResolvedValueOnce({
    type: 'offer',
    sdp: 'a=ice-ufrag:new',
  })
  const emit = (usernameFragment: string) =>
    peer.onicecandidate?.({
      candidate: { candidate: 'address', usernameFragment },
    })
  connection.ice.restart(0, 'peer')
  emit('old')
  await turn()
  emit('old')
  emit('new')
  peer.iceConnectionState = 'connected'
  peer.oniceconnectionstatechange?.()
  expect(onRecovery.mock.calls).toEqual([[true]])
  await connection.applyDescription({ type: 'answer', round: 1, sdp: 'fresh' })
  expect(onRecovery.mock.calls).toEqual([[true], [false]])
  expect(
    socket.emit.mock.calls.filter(([name]) => name === 'send_ice_candidate'),
  ).toEqual([
    [
      'send_ice_candidate',
      't1',
      expect.objectContaining({ round: 1, usernameFragment: 'new' }),
    ],
  ])
  connection.close()
})

it.each(['建立备用通道', '生成备用描述', '发送选路消息'])(
  '%s失败时保留可用的原路径，用完重试额度不能再开新通道',
  async failure => {
    const { connection, peer, onReady, onFailure } = connect()
    await connection.ice.sendDescription('offer')
    await connection.applyDescription({ type: 'answer', round: 0, sdp: 'old' })
    connection.ice.restart(0, 'peer')
    await turn()
    await connection.applyDescription({
      type: 'answer',
      round: 1,
      sdp: 'first',
    })
    vi.stubGlobal(
      'RTCPeerConnection',
      class extends Peer {
        constructor() {
          super()
          if (failure === '建立备用通道')
            this.createDataChannel.mockImplementation(() => {
              throw Error('no channel')
            })
          if (failure === '生成备用描述')
            this.createOffer.mockRejectedValueOnce(Error('no offer'))
          if (failure === '发送选路消息')
            this.channel.send.mockImplementationOnce(() => {
              throw Error('closed')
            })
        }
      },
    )
    await vi.advanceTimersByTimeAsync(7000)
    const alternate = Peer.last
    if (failure === '发送选路消息') alternate.channel.onopen?.()
    expect(alternate).not.toBe(peer)
    expect(alternate.close).toHaveBeenCalledOnce()
    expect(peer.close).not.toHaveBeenCalled()
    peer.channel.onopen?.()
    peer.channel.onmessage?.({ data: 'ready' })
    expect(onReady).toHaveBeenCalledExactlyOnceWith(peer.channel, undefined)
    expect(onFailure).not.toHaveBeenCalled()
    if (failure !== '建立备用通道') {
      connection.ice.restart(1, 'peer')
      expect(onFailure).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('重试后仍未恢复'),
      )
    }
    connection.close()
  },
)

it.each([
  [true, false, 'ready'],
  [true, true, 'ready:0'],
  [false, false, 'ready'],
  [false, false, 'select:0'],
] as const)(
  '握手乱序或格式错误时不启动文件流，发送方 %s，已选路 %s，收到 %s',
  (sender, selected, data) => {
    const { connection, peer, onReady, onFailure } = connect(sender)
    if (selected) peer.channel.onopen?.()
    peer.channel.onmessage?.({ data })
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('确认无效'),
    )
    expect(onReady).not.toHaveBeenCalled()
    expect(peer.channel.send.mock.calls).toEqual(selected ? [['select']] : [])
    connection.close()
  },
)

it('接收方发不出 ready 时不交给写入器', () => {
  const { connection, peer, onFailure, onReady } = connect(false)
  peer.channel.send.mockImplementationOnce(() => {
    throw Error('closed')
  })
  peer.channel.onmessage?.({ data: 'select' })
  expect(peer.channel.send).toHaveBeenCalledExactlyOnceWith('ready')
  expect(onFailure).toHaveBeenCalledOnce()
  expect(onReady).not.toHaveBeenCalled()
  connection.close()
})
