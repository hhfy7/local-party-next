import { frame } from '../resumeProtocol'
import * as store from '../resumeStore'
import * as sinks from '../resumeSink'
import type { ResumeScope } from '../resumeStore'
import { report } from '@/features/room/diagnostics'
import { FileReceiver, MEMORY_TRANSFER_LIMIT } from '../FileReceiver'
vi.mock('@/features/room/diagnostics', () => ({ report: vi.fn() }))
import { assert, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TransferSession,
  type TransferSocket,
  type TransferView,
} from '../TransferSession'
import { Channel, Peer } from './mockData'

function setup(direction: 'send' | 'receive', scope?: ResumeScope) {
  const socket = { connected: true, emit: vi.fn() }
  const file = new File(['123'], 'film.mp4')
  const view: TransferView = {
    direction,
    revision: 1,
    id: 't1',
    file: {
      name: file.name,
      type: file.type,
      size: scope ? MEMORY_TRANSFER_LIMIT + 1024 : file.size,
      sha256:
        'a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3',
    },
    phase: direction === 'send' ? 'waiting' : 'invited',
    bytes: 0,
  }
  const received = vi.fn(() => true)
  const end = vi.fn()
  const session = new TransferSession(
    socket as unknown as TransferSocket,
    view,
    direction === 'send' ? file : null,
    vi.fn(),
    received,
    end,
    undefined,
    scope,
  )
  return { session, socket, received, end }
}
async function startReceiver(saveToDevice = false) {
  const context = setup('receive')
  await context.session.accept(saveToDevice)
  context.session.queue()
  context.session.startReceiving()
  return { ...context, peer: Peer.last }
}
function selectReceiver(peer: Peer) {
  peer.ondatachannel?.({ channel: peer.channel })
  peer.channel.onmessage?.({ data: 'select' })
  expect(peer.channel.send).toHaveBeenCalledExactlyOnceWith('ready')
  peer.channel.send.mockClear()
}
function selectSender(channel: Channel) {
  channel.onopen?.()
  expect(channel.send).toHaveBeenCalledExactlyOnceWith('select')
  channel.send.mockClear()
  channel.onmessage?.({ data: 'ready' })
}
const candidate = {
  round: 0,
  candidate: 'candidate',
  sdpMid: '0',
  sdpMLineIndex: 0,
  usernameFragment: 'u',
}

describe('TransferSession', () => {
  it('在排队通知到达前已满两分钟，迟到的排队与开始通知都不能重启邀请', async () => {
    vi.useFakeTimers()
    const { session, socket } = setup('send')
    session.waitForAcceptance()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(120_000)
    try {
      session.queue()
      await session.startSending()
      expect(session.view.phase).toBe('settling')
      expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
        'end_transfer',
        't1',
        expect.objectContaining({ failure: 'timeout', step: 'invited' }),
      )
    } finally {
      clock.mockRestore()
      session.settle({ status: 'failed', reason: '邀请过期' })
    }
  })

  it('校验途中邀请到期，停止读取旧断点，不再显示后续校验进度或接受邀请', async () => {
    vi.useFakeTimers()
    const { session, socket } = setup('receive', {
      instanceId: 'room',
      receiver: 'guest',
      sender: 'host',
      revision: 1,
    })
    const clock = vi.spyOn(performance, 'now')
    let progress: string | undefined
    let interrupted = false
    const gate = vi
      .spyOn(FileReceiver, 'open')
      .mockImplementation(async (_info, _id, _dest, signal, resume) => {
        resume!.onVerified!(30)
        progress = session.view.reason
        clock.mockReturnValue(120_000)
        resume!.onVerified!(60)
        resume!.onVerified!(90)
        interrupted = !!signal?.aborted
        throw new sinks.ResumeUnavailable('读取中断')
      })
    try {
      session.waitForAcceptance()
      await session.accept(false, {
        id: 'a'.repeat(32),
        transferId: 'old',
        bytes: 2048,
        action: 'continue',
      })
      expect(progress).toContain('30%')
      expect(interrupted).toBe(true)
      expect(session.view.phase).toBe('settling')
      expect(session.view.reason).toBe(progress)
      expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
        'end_transfer',
        't1',
        expect.objectContaining({ failure: 'timeout', step: 'preparing' }),
      )
    } finally {
      gate.mockRestore()
      clock.mockRestore()
      session.settle({ status: 'failed', reason: '邀请过期' })
    }
  })

  it.each([true, false])(
    '续传接受前复核到期状态，不将待核验量上报为已接收，过期 %s',
    async expired => {
      const { session, socket } = setup('receive', {
        instanceId: 'room',
        receiver: 'guest',
        sender: 'host',
        revision: 1,
      })
      const dispose = vi.fn(async () => {})
      const open = vi.spyOn(FileReceiver, 'open').mockResolvedValue({
        resumeExpired: expired,
        dispose,
        bytesReceived: 1024,
        initialOffset: 1024,
      } as unknown as FileReceiver)
      const accept = session.accept(false, {
        id: 'a'.repeat(32),
        transferId: 'old',
        bytes: 2048,
        action: 'continue',
      })
      expect(session.view).toMatchObject({
        phase: 'preparing',
        staged: 2048,
        bytes: 0,
      })
      await accept
      open.mockRestore()
      if (expired) {
        expect(dispose).toHaveBeenCalledOnce()
        expect(socket.emit).not.toHaveBeenCalledWith('accept_transfer', 't1')
        expect(session.view.phase).toBe('invited')
        expect(session.view.reason).toContain('到期')
        return
      }
      expect(socket.emit).toHaveBeenCalledWith('accept_transfer', 't1')
      session.queue()
      expect(session.view).toMatchObject({
        phase: 'queued',
        staged: 1024,
        bytes: 0,
      })
      session.startReceiving()
      expect(session.view).toMatchObject({
        phase: 'connecting',
        staged: 1024,
        bytes: 0,
      })
      expect(report).toHaveBeenLastCalledWith(
        expect.objectContaining({ step: 'connecting', bytes: 0 }),
        1,
      )
      session.requestEnd({ status: 'cancelled' })
      expect(dispose).toHaveBeenCalledOnce()
      session.settle({ status: 'cancelled' })
    },
  )

  it('排队不报停滞，传输 15 秒未写入才上报，写入恢复和关闭后停止', async () => {
    vi.useFakeTimers()
    const { session } = setup('receive')
    await session.accept()
    session.queue()
    vi.advanceTimersByTime(20000)
    expect(report).not.toHaveBeenCalledWith(
      expect.objectContaining({ stalled: true }),
      1,
    )
    session.startReceiving()
    const peer = Peer.last
    selectReceiver(peer)
    vi.advanceTimersByTime(14999)
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ step: 'transferring', stalled: false }),
      1,
    )
    vi.advanceTimersByTime(1)
    expect(session.view.delay).toContain('还没收到第一片')
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ stalled: true }),
      1,
    )
    peer.channel.onmessage?.({ data: Uint8Array.of(49).buffer })
    await vi.advanceTimersByTimeAsync(1)
    expect(session.view.delay).toBeUndefined()
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ stalled: false, bytes: 1 }),
      1,
    )
    session.settle({ status: 'cancelled' })
    vi.mocked(report).mockClear()
    vi.advanceTimersByTime(30000)
    expect(report).not.toHaveBeenCalled()
  })
  beforeEach(() => vi.mocked(report).mockClear())
  beforeEach(() => vi.stubGlobal('RTCPeerConnection', Peer))
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  async function startFirstRetry() {
    vi.useFakeTimers()
    const context = setup('send')
    const { session } = context
    session.queue()
    await session.startSending()
    const first = Peer.last
    await session.applyDescription({
      type: 'answer',
      round: 0,
      sdp: 'a=end-of-candidates\r\n',
    })
    await vi.advanceTimersByTimeAsync(15_000)
    return { ...context, first }
  }

  async function raceSender() {
    const context = await startFirstRetry()
    const { session, socket, first } = context
    await session.applyDescription({ type: 'answer', round: 1, sdp: 'primary' })
    await vi.advanceTimersByTimeAsync(6_999)
    expect(Peer.last).toBe(first)
    await vi.advanceTimersByTimeAsync(1)
    const last = Peer.last
    expect(last).not.toBe(first)
    expect(first.close).not.toHaveBeenCalled()
    expect(last.createOffer).toHaveBeenCalledExactlyOnceWith()
    expect(socket.emit).toHaveBeenCalledWith(
      'send_transfer_description',
      't1',
      {
        type: 'offer',
        round: 2,
        overlap: true,
        restartReason: 'recheck',
        sdp: 'offer',
      },
    )
    await session.applyDescription({
      type: 'answer',
      round: 2,
      sdp: 'parallel',
    })
    return { ...context, last }
  }

  it.each([true, false])(
    '两条路径先后打开，仅选中通道确认后发送一份文件（旧路径优先 %s）',
    async oldWins => {
      const { session, first, last } = await raceSender()
      const [winner, loser] = oldWins
        ? ([first, last] as const)
        : ([last, first] as const)
      const lateOpen = loser.channel.onopen
      const lateClose = loser.channel.onclose
      winner.channel.onopen?.()
      lateOpen?.()
      lateClose?.()
      expect(session.view.phase).toBe('connecting')
      expect(loser.close).toHaveBeenCalledOnce()
      expect(loser.channel.send).not.toHaveBeenCalled()
      expect(winner.channel.send).toHaveBeenCalledExactlyOnceWith('select')
      winner.channel.onmessage?.({ data: 'ready' })
      await vi.waitFor(() =>
        expect(winner.channel.send).toHaveBeenCalledTimes(2),
      )
      await vi.advanceTimersByTimeAsync(4_000)
      expect(session.view.phase).toBe('transferring')
      expect(session.view.iceDetails).toContain(oldWins ? '原连接' : '备用连接')
      expect(session.view.recovery).toBeUndefined()
      expect(winner.channel.send).toHaveBeenLastCalledWith(
        expect.any(ArrayBuffer),
      )
      winner.channel.onmessage?.({ data: '1' })
      winner.channel.onmessage?.({ data: '2' })
      expect(
        vi.mocked(report).mock.calls.map(([d]) => d.kind === 'send' && d.mark),
      ).toEqual(['selectedAt', 'readyAt', 'submittedAt', 'acknowledgedAt'])
      expect(winner.close).not.toHaveBeenCalled()
      session.settle({ status: 'completed' })
      expect(session.view.iceDetails).toContain(
        oldWins ? '原连接（第 1 次重试）' : '备用连接（第 2 次重试）',
      )
      expect(session.view.iceDetails).toContain('备用连接 · 已启动')
      expect(session.view.iceDetails).toContain('接收端 · 未收到诊断')
      expect(loser.close).toHaveBeenCalledOnce()
      expect(winner.close).toHaveBeenCalledOnce()
    },
  )

  it('重叠期间候选按轮次交付，8 秒后释放旧连接，最后一轮不重置总期限', async () => {
    const { session, first, last, socket } = await raceSender()
    await vi.advanceTimersByTimeAsync(7_999)
    for (const round of [0, 1, 2])
      await session.addCandidate({ ...candidate, round })
    expect(first.addIceCandidate).toHaveBeenCalledOnce()
    expect(last.addIceCandidate).toHaveBeenCalledOnce()
    expect(first.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(first.close).toHaveBeenCalledOnce()
    await session.addCandidate({ ...candidate, round: 1 })
    expect(first.addIceCandidate).toHaveBeenCalledOnce()
    expect(last.addIceCandidate).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(14_999)
    expect(session.view.phase).toBe('connecting')
    await vi.advanceTimersByTimeAsync(1)
    expect(socket.emit).toHaveBeenLastCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({ failure: 'timeout' }),
    )
    expect(last.close).toHaveBeenCalledOnce()
    session.settle({ status: 'cancelled' })
  })

  it('旧通道打开时重叠期已满，清理回调尚未执行也只允许选择备用通道', async () => {
    const { session, first, last } = await raceSender()
    const clock = vi
      .spyOn(performance, 'now')
      .mockReturnValue(performance.now() + 8000)
    try {
      first.channel.onopen?.()
    } finally {
      clock.mockRestore()
    }
    expect(first.channel.send).not.toHaveBeenCalled()
    expect(first.close).toHaveBeenCalledOnce()
    selectSender(last.channel)
    expect(session.view.phase).toBe('transferring')
    session.settle({ status: 'cancelled' })
  })

  it.each(['取消', '换片'])(
    '重叠时%s立即清理两个连接，忽略迟到的打开和确认',
    async action => {
      const { session, first, last, end } = await raceSender()
      const open = first.channel.onopen
      const ready = last.channel.onmessage
      if (action === '取消') session.requestEnd({ status: 'cancelled' })
      else session.settle({ status: 'cancelled' })
      expect(first.close).toHaveBeenCalledOnce()
      expect(last.close).toHaveBeenCalledOnce()
      open?.()
      ready?.({ data: 'ready' })
      await vi.advanceTimersByTimeAsync(50_000)
      expect(end).toHaveBeenCalledOnce()
      expect(first.channel.send).not.toHaveBeenCalled()
      expect(last.channel.send).not.toHaveBeenCalled()
    },
  )

  it('缺少本场分享身份时不能按旧断点打开存储或发出接受通知', async () => {
    const { session, socket } = setup('receive')
    session.view.file.size = MEMORY_TRANSFER_LIMIT + 1
    const open = vi.spyOn(FileReceiver, 'open')
    try {
      await session.accept(false, {
        id: 'a'.repeat(32),
        transferId: 'old',
        bytes: 2048,
        action: 'continue',
      })
      expect(session.view).toMatchObject({
        phase: 'invited',
        reason: expect.stringContaining('请房主重新邀请'),
        bytes: 0,
      })
      expect(open).not.toHaveBeenCalled()
      expect(socket.emit).not.toHaveBeenCalled()
    } finally {
      open.mockRestore()
      session.settle({ status: 'cancelled' })
    }
  })

  it.each([
    ['QuotaExceededError', '暂存空间不足'],
    ['NotReadableError', '无法读取本机暂存'],
    ['索引不可用', '请重新选择接收方式'],
    ['另一页面正在使用这份暂存', '另一页面正在使用这份暂存'],
  ])(
    '继续接收时遇到%s，不擅自从头写入，恢复后用原邀请重试',
    async (error, reason) => {
      const { session, socket } = setup('receive', {
        instanceId: 'room',
        receiver: 'guest',
        sender: 'host',
        revision: 1,
      })
      const decision = {
        id: 'a'.repeat(32),
        transferId: 'old',
        bytes: 2048,
        action: 'continue',
      } as const
      const available = vi
        .spyOn(store, 'canOpenResumeStore')
        .mockResolvedValue(true)
      const sink = vi.spyOn(sinks, 'resumeSink').mockResolvedValue({
        offset: 2048,
        append: vi.fn(),
        finish: vi.fn(),
        dispose: vi.fn(async () => {}),
      })
      if (error === '索引不可用') available.mockResolvedValueOnce(false)
      else if (error === '另一页面正在使用这份暂存')
        sink.mockRejectedValueOnce(new sinks.ResumeUnavailable(error))
      else sink.mockRejectedValueOnce(new DOMException('busy', error))
      try {
        await session.accept(false, decision)
        expect(session.view).toMatchObject({
          phase: 'invited',
          bytes: 0,
          reason: expect.stringContaining(reason),
        })
        expect(socket.emit).not.toHaveBeenCalledWith('accept_transfer', 't1')
        expect(socket.emit).not.toHaveBeenCalledWith(
          'end_transfer',
          't1',
          expect.anything(),
        )
        await session.accept(false, decision)
        session.queue()
        expect(sink.mock.lastCall?.[0].decision).toEqual(decision)
        expect(session.view).toMatchObject({
          phase: 'queued',
          staged: 2048,
          bytes: 0,
        })
        expect(
          socket.emit.mock.calls.filter(
            ([event]) => event === 'accept_transfer',
          ),
        ).toEqual([['accept_transfer', 't1']])
      } finally {
        session.settle({ status: 'cancelled' })
        sink.mockRestore()
        available.mockRestore()
      }
    },
  )

  it('续传时前一片尚未提交，下一片按排队位置接收，重复片不得写入', async () => {
    const { session, socket } = setup('receive', {
      instanceId: 'room',
      receiver: 'guest',
      sender: 'host',
      revision: 1,
    })
    // 模拟暂存层批量提交，前两片都已缓存，但还不能确认。
    const append = vi
      .fn<(chunk: ArrayBuffer) => Promise<number>>()
      .mockResolvedValue(0)
    const available = vi
      .spyOn(store, 'canOpenResumeStore')
      .mockResolvedValue(true)
    const sink = vi.spyOn(sinks, 'resumeSink').mockResolvedValue({
      offset: 1024,
      append,
      finish: vi.fn(),
      dispose: vi.fn(async () => {}),
    })
    try {
      await session.accept(false, {
        id: 'a'.repeat(32),
        transferId: 'old',
        bytes: 1024,
        action: 'continue',
      })
      vi.useFakeTimers()
      session.queue()
      session.startReceiving()
      const peer = Peer.last
      const channel = peer.channel
      peer.ondatachannel?.({ channel })
      channel.onmessage?.({ data: 'select' })
      expect(channel.send).toHaveBeenCalledExactlyOnceWith('ready:1024')
      const first = Uint8Array.of(11, 12).buffer
      const second = Uint8Array.of(13, 14).buffer
      channel.onmessage?.({ data: frame(1024, first) })
      channel.onmessage?.({ data: frame(1026, second) })
      await vi.advanceTimersByTimeAsync(200)
      expect(append).toHaveBeenNthCalledWith(1, first)
      expect(append).toHaveBeenNthCalledWith(2, second)
      expect(channel.send).toHaveBeenCalledOnce()
      expect(session.view).toMatchObject({ phase: 'transferring', bytes: 1024 })
      channel.onmessage?.({ data: frame(1026, second) })
      expect(socket.emit).toHaveBeenCalledWith(
        'end_transfer',
        't1',
        expect.objectContaining({
          status: 'failed',
          failure: 'protocol',
        }),
      )
      await vi.advanceTimersByTimeAsync(0)
      expect(append).toHaveBeenCalledTimes(2)
    } finally {
      session.settle({ status: 'failed', reason: '收到重复分片' })
      sink.mockRestore()
      available.mockRestore()
    }
  })

  it.each(['提交成功', '事务中止', '用户取消'] as const)(
    '续传后台写入期间连续两次断线，%s时只确认已提交前缀',
    async outcome => {
      const { session, socket, received } = setup('receive', {
        instanceId: 'room',
        receiver: 'guest',
        sender: 'host',
        revision: 1,
      })
      let commit!: (bytes: number) => void
      let abort!: (error: Error) => void
      const first = new Promise<number>((resolve, reject) => {
        commit = resolve
        abort = reject
      })
      const append = vi
        .fn<(chunk: ArrayBuffer) => Promise<number>>()
        .mockReturnValueOnce(first)
        .mockResolvedValue(0)
      const dispose = vi.fn(async () => {})
      const available = vi
        .spyOn(store, 'canOpenResumeStore')
        .mockResolvedValue(true)
      const sink = vi.spyOn(sinks, 'resumeSink').mockResolvedValue({
        offset: 1024,
        append,
        finish: vi.fn(),
        dispose,
      })
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
      try {
        await session.accept(false, {
          id: 'a'.repeat(32),
          transferId: 'old',
          bytes: 1024,
          action: 'continue',
        })
        vi.useFakeTimers()
        session.queue()
        session.startReceiving()
        const peer = Peer.last
        const channel = peer.channel
        peer.ondatachannel?.({ channel })
        channel.onmessage?.({ data: 'select' })
        const chunk = new Uint8Array(1024).fill(1).buffer
        const next = new Uint8Array(1024).fill(2).buffer
        channel.onmessage?.({ data: frame(1024, chunk) })
        channel.onmessage?.({ data: frame(2048, next) })
        hidden.mockReturnValue(true)
        document.dispatchEvent(new Event('visibilitychange'))
        session.interruptRoom(false)
        await vi.advanceTimersByTimeAsync(4000)
        session.rejoinRoom('other-host')
        session.interruptRoom(false)
        await vi.advanceTimersByTimeAsync(4100)
        session.settle({ status: 'completed' })
        expect(session.view).toMatchObject({
          recovery: 'room',
          phase: 'transferring',
          bytes: 1024,
          peerId: 'other-host',
        })
        expect(append).toHaveBeenCalledExactlyOnceWith(chunk)
        expect(channel.send).toHaveBeenCalledExactlyOnceWith('ready:1024')
        expect(dispose).not.toHaveBeenCalled()
        hidden.mockReturnValue(false)
        document.dispatchEvent(new Event('visibilitychange'))
        if (outcome === '用户取消') session.requestEnd({ status: 'cancelled' })
        if (outcome === '事务中止')
          abort(new DOMException('事务中止', 'AbortError'))
        else commit(1024)
        await vi.advanceTimersByTimeAsync(300)
        session.rejoinRoom('third-host')
        if (outcome === '提交成功') {
          await vi.advanceTimersByTimeAsync(4100)
          expect(append.mock.calls).toEqual([[chunk], [next]])
          expect(channel.send.mock.calls).toEqual([['ready:1024'], ['2048']])
          expect(session.view).toMatchObject({
            phase: 'transferring',
            bytes: 2048,
            peerId: 'third-host',
          })
          expect(socket.emit).not.toHaveBeenCalledWith(
            'end_transfer',
            't1',
            expect.anything(),
          )
        } else {
          expect(append).toHaveBeenCalledOnce()
          expect(channel.send).toHaveBeenCalledOnce()
          expect(session.view.bytes).toBe(1024)
          expect(socket.emit).toHaveBeenCalledWith(
            'end_transfer',
            't1',
            expect.objectContaining(
              outcome === '用户取消'
                ? { status: 'cancelled' }
                : { status: 'failed', failure: 'storage' },
            ),
          )
        }
        // 即使取消回执丢失，也不能把已丢弃的暂存恢复为可续传。
        session.settle({ status: 'failed', reason: '房间已断开' })
        await vi.advanceTimersByTimeAsync(0)
        expect(dispose).toHaveBeenCalledExactlyOnceWith(outcome !== '用户取消')
        expect(received).not.toHaveBeenCalled()
      } finally {
        commit(0)
        session.settle({ status: 'cancelled' })
        hidden.mockRestore()
        sink.mockRestore()
        available.mockRestore()
      }
    },
  )

  it('接收端先看到备用通道，仍只向发送端选择的通道确认、写入并交付一次', async () => {
    vi.useFakeTimers()
    const { session, peer: first, received, socket } = await startReceiver()
    for (const round of [0, 1])
      await session.applyDescription({ round, type: 'offer', sdp: 'old' })
    const offer = {
      round: 2,
      type: 'offer',
      sdp: 'new',
      overlap: true,
    } as const
    await session.applyDescription(offer)
    const last = Peer.last
    expect(last).not.toBe(first)
    await session.applyDescription(offer)
    expect(Peer.last).toBe(last)
    last.ondatachannel?.({ channel: last.channel })
    first.ondatachannel?.({ channel: first.channel })
    const late = last.channel.onmessage
    expect(session.view.phase).toBe('connecting')
    // 发送方已在重叠期内选定原通道，选择消息仍在路上。
    vi.advanceTimersByTime(8000)
    expect(first.close).not.toHaveBeenCalled()
    first.channel.onmessage?.({ data: 'select' })
    late?.({ data: 'select' })
    expect(first.channel.send).toHaveBeenCalledExactlyOnceWith('ready')
    expect(last.channel.send).not.toHaveBeenCalled()
    expect(last.close).toHaveBeenCalledOnce()
    const data = Uint8Array.of(49, 50, 51).buffer
    late?.({ data })
    first.channel.onmessage?.({ data })
    await vi.waitFor(() =>
      expect(socket.emit).toHaveBeenCalledWith('end_transfer', 't1', {
        status: 'completed',
      }),
    )
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'receive', arrived: true, bytes: 0 }),
      1,
    )
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'receive', committed: true, bytes: 3 }),
      1,
    )
    session.settle({ status: 'completed' })
    expect(received).toHaveBeenCalledOnce()
  })

  it('重叠中一条路径失败不会结束另一条路径', async () => {
    const { session, first, last } = await raceSender()
    first.channel.onclose?.()
    expect(first.close).toHaveBeenCalledOnce()
    selectSender(last.channel)
    expect(session.view.phase).toBe('transferring')
    session.settle({ status: 'cancelled' })
  })

  it.each(['send', 'receive'] as const)(
    '%s 设备不支持 WebRTC 时只结算一次建连失败，迟到的开始通知无效',
    async direction => {
      const { session, socket, end, received } = setup(direction)
      if (direction === 'receive') await session.accept()
      vi.stubGlobal('RTCPeerConnection', undefined)
      socket.emit.mockClear()
      for (let i = 0; i < 2; i++) {
        session.queue()
        if (direction === 'send') await session.startSending()
        else session.startReceiving()
      }
      expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
        'end_transfer',
        't1',
        expect.objectContaining({
          status: 'failed',
          step: 'connecting',
          failure: 'connection',
          reason: expect.stringContaining('WebRTC'),
        }),
      )
      expect(session.view.phase).toBe('settling')
      session.settle({ status: 'failed', reason: '无法连接' })
      expect(received).not.toHaveBeenCalled()
      expect(end).toHaveBeenCalledOnce()
    },
  )

  it.each([true, false])(
    '房间中断期间才收到通道就绪，重入前不读文件，恢复后沿用原通道（本端中断 %s）',
    async local => {
      vi.useFakeTimers()
      const { session, socket, end } = setup('send')
      session.queue()
      await session.startSending()
      const peer = Peer.last
      peer.iceConnectionState = 'connected'
      peer.connectionState = 'connected'
      const { channel } = peer
      channel.onopen?.()
      expect(channel.send).toHaveBeenCalledExactlyOnceWith('select')
      channel.send.mockClear()
      session.interruptRoom(local)
      // FileReader completion runs outside the fake clock. Check when the
      // read starts as well as when the bytes reach the data channel.
      const read = vi.spyOn(FileReader.prototype, 'readAsArrayBuffer')
      try {
        channel.onmessage?.({ data: 'ready' })
        await vi.advanceTimersByTimeAsync(3000)
        expect(session.view).toMatchObject({
          phase: 'transferring',
          recovery: 'room',
        })
        expect(read).not.toHaveBeenCalled()
        expect(channel.send).not.toHaveBeenCalled()
        session.rejoinRoom('guest')
        session.rejoinRoom('guest')
        await vi.waitFor(() => expect(channel.send).toHaveBeenCalledOnce())
        expect(read).toHaveBeenCalledOnce()
      } finally {
        read.mockRestore()
      }
      expect(session.view.recovery).toBeUndefined()
      expect(new Uint8Array(channel.send.mock.calls[0]![0])).toEqual(
        Uint8Array.of(49, 50, 51),
      )
      expect(peer.createOffer).toHaveBeenCalledOnce()
      channel.onmessage?.({ data: '3' })
      expect(session.view).toMatchObject({ phase: 'confirming', bytes: 3 })
      session.settle({ status: 'completed' })
      expect(end).toHaveBeenCalledOnce()
      expect(socket.emit).not.toHaveBeenCalledWith(
        'end_transfer',
        't1',
        expect.anything(),
      )
    },
  )

  it.each(['邀请', '排队'])(
    '%s阶段本端断线后立即释放任务，重入及旧开始通知都不重建通道',
    async stage => {
      vi.useFakeTimers()
      const { session, socket, end } = setup('send')
      session.waitForAcceptance()
      if (stage === '排队') session.queue()
      session.interruptRoom(true)
      expect(session.view.phase).toBe('failed')
      session.rejoinRoom('other')
      session.queue()
      await session.startSending()
      vi.advanceTimersByTime(120_000)
      expect(socket.emit).not.toHaveBeenCalled()
      expect(end).toHaveBeenCalledOnce()
    },
  )

  it('重叠期间房间短断重入，不重开连接或清掉两条已协商的路径', async () => {
    const { session, first, last } = await raceSender()
    session.interruptRoom(false)
    await vi.advanceTimersByTimeAsync(1000)
    session.rejoinRoom('new-peer')
    expect(session.view.phase).toBe('connecting')
    expect(first.close).not.toHaveBeenCalled()
    expect(last.close).not.toHaveBeenCalled()
    selectSender(first.channel)
    expect(session.view.phase).toBe('transferring')
    expect(last.close).toHaveBeenCalledOnce()
    session.settle({ status: 'cancelled' })
  })

  it('提前检查时尚未收到 answer，迟到的应答仍可在原连接上完成协商', async () => {
    const { session, first: peer } = await startFirstRetry()
    await vi.advanceTimersByTimeAsync(9_000)
    expect(peer.createOffer).toHaveBeenCalledTimes(2)
    await session.applyDescription({ type: 'answer', round: 1, sdp: 'late' })
    expect(peer.remoteDescription?.sdp).toBe('late')
    selectSender(peer.channel)
    await vi.advanceTimersByTimeAsync(4_000)
    expect(Peer.last).toBe(peer)
    expect(peer.createOffer).toHaveBeenCalledTimes(2)
    expect(session.view.phase).toBe('transferring')
    session.settle({ status: 'cancelled' })
  })

  it('无法创建备用连接时，不提前作废原路径，满 12 秒才在原连接上重启', async () => {
    const { session, first } = await startFirstRetry()
    await session.applyDescription({ type: 'answer', round: 1, sdp: 'primary' })
    const unavailable = vi.fn(function () {
      throw new Error('无法创建连接')
    })
    vi.stubGlobal('RTCPeerConnection', unavailable)
    await vi.advanceTimersByTimeAsync(11_999)
    expect(unavailable).toHaveBeenCalledOnce()
    expect(first.createOffer).toHaveBeenCalledTimes(2)
    expect(first.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(first.createOffer).toHaveBeenCalledTimes(3)
    expect(first.createOffer).toHaveBeenLastCalledWith({ iceRestart: true })
    expect(first.createDataChannel).toHaveBeenCalledOnce()
    session.settle({ status: 'cancelled' })
  })

  it.each(['建连', '传输'])(
    '%s等待超时后数据先于定时器到达，不能刷新期限或继续写入',
    async stage => {
      vi.useFakeTimers()
      const { session, peer, socket, received } = await startReceiver()
      if (stage === '传输') selectReceiver(peer)
      else peer.ondatachannel?.({ channel: peer.channel })
      const duration = stage === '传输' ? 60000 : 45000
      const clock = vi
        .spyOn(performance, 'now')
        .mockReturnValue(performance.now() + duration)
      try {
        peer.channel.onmessage?.({
          data: stage === '传输' ? Uint8Array.of(49, 50, 51).buffer : 'select',
        })
        await vi.advanceTimersByTimeAsync(0)
      } finally {
        clock.mockRestore()
      }
      expect(socket.emit).toHaveBeenCalledWith(
        'end_transfer',
        't1',
        expect.objectContaining({ failure: 'timeout' }),
      )
      expect(peer.channel.send).not.toHaveBeenCalled()
      session.settle({ status: 'failed', reason: '超时' })
      expect(received).not.toHaveBeenCalled()
      expect(session.view.bytes).toBe(0)
    },
  )
  it('中途断线只重启选定通道，不切换写入路径', async () => {
    vi.useFakeTimers()
    const { session } = setup('send')
    session.queue()
    await session.startSending()
    const peer = Peer.last
    await session.applyDescription({ type: 'answer', round: 0, sdp: 'initial' })
    selectSender(peer.channel)
    peer.iceConnectionState = 'failed'
    peer.oniceconnectionstatechange?.()
    await vi.advanceTimersByTimeAsync(0)
    await session.applyDescription({ type: 'answer', round: 1, sdp: 'restart' })
    await vi.advanceTimersByTimeAsync(11_999)
    expect(peer.createOffer).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(Peer.last).toBe(peer)
    expect(peer.createOffer).toHaveBeenCalledTimes(3)
    expect(peer.createDataChannel).toHaveBeenCalledOnce()
    session.settle({ status: 'cancelled' })
  })

  it('瞬断先等自愈，持续断开时仅发送端重启，保留原通道并丢弃过期信令', async () => {
    vi.useFakeTimers()
    const { session, socket } = setup('send')
    session.queue()
    await session.startSending()
    const peer = Peer.last
    const answer = { round: 0, type: 'answer', sdp: 'v=0' } as const
    await session.applyDescription(answer)
    const change = (ice: RTCIceConnectionState) => {
      peer.iceConnectionState = ice
      peer.oniceconnectionstatechange?.()
    }
    change('connected')
    change('disconnected')
    expect(session.view.recovery).toBe('ice')
    vi.advanceTimersByTime(2999)
    change('connected')
    expect(session.view.recovery).toBeUndefined()
    vi.advanceTimersByTime(1000)
    expect(peer.createOffer).toHaveBeenCalledOnce()
    change('disconnected')
    await vi.advanceTimersByTimeAsync(3000)
    session.restartIce(0)
    expect(peer.createOffer).toHaveBeenLastCalledWith({ iceRestart: true })
    expect(socket.emit).toHaveBeenLastCalledWith(
      'send_transfer_description',
      't1',
      expect.objectContaining({
        type: 'offer',
        round: 1,
        restartReason: 'disconnected',
      }),
    )
    await session.addCandidate({ ...candidate, round: 1 })
    await session.applyDescription(answer)
    expect(peer.addIceCandidate).not.toHaveBeenCalled()
    await session.applyDescription({
      ...answer,
      round: 1,
      sdp: 'a=ice-ufrag:u',
    })
    await session.addCandidate(candidate)
    await session.addCandidate({
      ...candidate,
      round: 1,
      usernameFragment: 'late',
    })
    expect(peer.addIceCandidate).toHaveBeenCalledOnce()
    change('completed')
    await vi.advanceTimersByTimeAsync(15_000)
    expect(session.view.recovery).toBeUndefined()
    expect(peer.createOffer).toHaveBeenCalledTimes(2)
    expect(peer.createDataChannel).toHaveBeenCalledOnce()
    session.settle({ status: 'cancelled' })
  })
  it('接收端先观察到 ICE 失败时只请求一次，收到重启 offer 后回复同轮 answer', async () => {
    vi.useFakeTimers()
    const { session, socket, peer } = await startReceiver()
    const offer = {
      round: 0,
      type: 'offer',
      sdp: 'v=0\r\na=end-of-candidates\r\n',
    } as const
    await session.applyDescription(offer)
    socket.emit.mockClear()
    peer.iceConnectionState = 'failed'
    peer.oniceconnectionstatechange?.()
    peer.onconnectionstatechange?.()
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
      'request_ice_restart',
      't1',
      0,
    )
    await session.applyDescription({ ...offer, round: 1 })
    await session.applyDescription(offer)
    expect(socket.emit).toHaveBeenLastCalledWith(
      'send_transfer_description',
      't1',
      { round: 1, type: 'answer', sdp: 'answer' },
    )
    expect(peer.createOffer).not.toHaveBeenCalled()
    peer.iceConnectionState = 'connected'
    peer.oniceconnectionstatechange?.()
    expect(session.view.recovery).toBeUndefined()
    peer.iceConnectionState = 'disconnected'
    peer.oniceconnectionstatechange?.()
    session.settle({ status: 'cancelled' })
    vi.advanceTimersByTime(60_000)
    expect(socket.emit).toHaveBeenCalledTimes(2)
  })
  it('后台仍在写入不算断线。回前台后最后一片恢复写入，只交付一次，事件仅留在本端', async () => {
    vi.useFakeTimers()
    const { session, peer, socket, received } = await startReceiver()
    selectReceiver(peer)
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    try {
      document.dispatchEvent(new Event('visibilitychange'))
      for (const byte of [49, 50]) {
        peer.channel.onmessage?.({ data: Uint8Array.of(byte).buffer })
        await vi.advanceTimersByTimeAsync(5000)
      }
      expect(session.view.localDetails).toContain('切到后台')
      expect(session.view.localDetails).toContain('写入 2 B')
      expect(session.view.delay).toBeUndefined()
      expect(session.view.recovery).toBeUndefined()
      expect(session.view.localDetails).not.toContain('中断')
      hidden.mockReturnValue(false)
      document.dispatchEvent(new Event('visibilitychange'))
      expect(session.view.bytesPerSecond).toBeUndefined()
      vi.advanceTimersByTime(250)
      peer.channel.onmessage?.({ data: Uint8Array.of(51).buffer })
      await vi.advanceTimersByTimeAsync(0)
      session.settle({ status: 'completed' })
      session.settle({ status: 'completed' })
      expect(received).toHaveBeenCalledOnce()
      const details = session.view.localDetails
      expect(details).toMatch(/回到前台[\s\S]*恢复写入/)
      expect(details).not.toContain(session.view.file.name)
      expect(details).not.toContain(session.view.file.sha256)
      expect(JSON.stringify(socket.emit.mock.calls)).not.toContain('写入耗时')
      expect(JSON.stringify(vi.mocked(report).mock.calls)).not.toContain(
        '写入耗时',
      )
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(10000)
      expect(session.view.localDetails).toBe(details)
    } finally {
      hidden.mockRestore()
      session.settle({ status: 'cancelled' })
    }
  })

  it.each(['room', 'ice', 'visibility'] as const)(
    '%s 恢复时保留已确认字节，新进度前不复用旧速度，随后从新基线估算',
    async reason => {
      vi.useFakeTimers()
      vi.advanceTimersByTime(1)
      const { session, peer } = await startReceiver()
      peer.iceConnectionState = 'connected'
      selectReceiver(peer)
      const send = async (byte: number) => {
        peer.channel.onmessage?.({ data: Uint8Array.of(byte).buffer })
        await vi.advanceTimersByTimeAsync(0)
      }
      vi.advanceTimersByTime(1000)
      await send(49)
      expect(session.view.bytesPerSecond).toBe(1)
      if (reason === 'room') session.interruptRoom(false)
      if (reason === 'ice') {
        peer.iceConnectionState = 'disconnected'
        peer.oniceconnectionstatechange?.()
      }
      vi.advanceTimersByTime(2000)
      if (reason === 'room') session.rejoinRoom('new-host')
      if (reason === 'ice') {
        peer.iceConnectionState = 'connected'
        peer.oniceconnectionstatechange?.()
      }
      if (reason === 'visibility')
        document.dispatchEvent(new Event('visibilitychange'))
      expect(session.view.bytes).toBe(1)
      expect(session.view.recovery).toBeUndefined()
      expect(session.view.bytesPerSecond).toBeUndefined()
      vi.advanceTimersByTime(500)
      await send(50)
      expect(session.view.bytesPerSecond).toBe(2)
      expect(peer.channel.send.mock.calls).toEqual([['1'], ['2']])
      session.settle({ status: 'cancelled' })
    },
  )

  it.each([7999, 8000])(
    '对端先断、本端后断，%i ms 重入先于积压的超时回调时仍按首次中断计时',
    async elapsed => {
      vi.useFakeTimers()
      const { session, socket, peer, end } = await startReceiver()
      selectReceiver(peer)
      peer.iceConnectionState = 'connected'
      const start = performance.now()
      session.interruptRoom(false)
      vi.advanceTimersByTime(3000)
      socket.connected = false
      session.interruptRoom(true)
      socket.emit.mockClear()
      socket.connected = true
      const clock = vi
        .spyOn(performance, 'now')
        .mockReturnValue(start + elapsed)
      try {
        session.rejoinRoom('new-peer')
      } finally {
        clock.mockRestore()
      }
      if (elapsed < 8000) {
        expect(session.view).toMatchObject({
          phase: 'transferring',
          peerId: 'new-peer',
        })
        vi.advanceTimersByTime(8000)
        expect(end).not.toHaveBeenCalled()
        session.settle({ status: 'cancelled' })
      } else {
        expect(session.view).toMatchObject({
          phase: 'failed',
          reason: expect.stringContaining('恢复房间'),
        })
        expect(session.view.peerId).not.toBe('new-peer')
        vi.advanceTimersByTime(8000)
        session.rejoinRoom('late')
        expect(socket.emit).not.toHaveBeenCalled()
      }
      expect(peer.close).toHaveBeenCalledOnce()
      expect(end).toHaveBeenCalledOnce()
    },
  )
  it('房间中断时只等服务端确认重入，超时后清理且不重放断线事件', async () => {
    vi.useFakeTimers()
    const { session, socket, peer, end } = await startReceiver()
    peer.iceConnectionState = 'connected'
    session.interruptRoom(false)
    expect(session.view.recovery).toBe('room')
    vi.advanceTimersByTime(4000)
    session.rejoinRoom('new-host')
    expect(session.view.peerId).toBe('new-host')
    expect(session.view.recovery).toBeUndefined()
    socket.connected = false
    socket.emit.mockClear()
    session.interruptRoom(true)
    vi.advanceTimersByTime(7999)
    expect(end).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    socket.connected = true
    session.rejoinRoom('late')
    expect(end).toHaveBeenCalledOnce()
    expect(peer.close).toHaveBeenCalledOnce()
    expect(socket.emit).not.toHaveBeenCalled()
    expect(session.view.phase).toBe('failed')
  })
  it.each([
    ['host', '', 'checking', 'remote_candidates', '对端网络地址'],
    ['host', 'host', 'checking', 'host_only', '只看到双方的本机地址'],
    ['srflx', 'host', 'checking', 'ice', '只看到接收端的主机地址'],
    ['host', 'srflx', 'checking', 'ice', '只看到发送端的主机地址'],
    ['srflx', 'srflx', 'checking', 'ice', '已交换网络地址'],
    ['srflx', 'host', 'connected', 'channel', '正在等待双方确认'],
  ] as const)(
    '建连停滞 %s / %s / %s 时按阶段提示排查，房间摘要保留分类和错误码',
    async (local, remote, ice, checkpoint, explanation) => {
      vi.useFakeTimers()
      const { session, socket } = setup('send')
      session.queue()
      await session.startSending()
      const peer = Peer.last
      const sdp = (type: string) =>
        'v=0\r\na=ice-pwd:private\r\n' +
        (type ? `a=candidate:1 1 udp 123 192.0.2.10 9999 typ ${type}\r\n` : '')
      peer.localDescription = { type: 'offer', sdp: sdp(local) }
      await session.applyDescription({
        round: 0,
        type: 'answer',
        sdp: sdp(remote),
      })
      peer.iceConnectionState = ice
      peer.onicecandidateerror?.({
        errorCode: 701,
        errorText: 'private',
        url: 'stun:private',
      })
      vi.advanceTimersByTime(14_999)
      expect(session.view.delay).toBeUndefined()
      vi.advanceTimersByTime(1)
      expect(session.view.delay).toContain(explanation)
      expect(session.view.phase).toBe('connecting')
      vi.advanceTimersByTime(30_000)
      expect(socket.emit).toHaveBeenLastCalledWith(
        'end_transfer',
        't1',
        expect.objectContaining({
          status: 'failed',
          failure: 'timeout',
          step: 'connecting',
          checkpoint,
          reason: expect.stringContaining('视频还没开始传'),
          details: expect.stringContaining(explanation),
        }),
      )
      const summary = JSON.stringify(socket.emit.mock.lastCall)
      expect(summary.includes('VPN 的局域网访问权限')).toBe(
        checkpoint === 'ice' || checkpoint === 'host_only',
      )
      expect(summary).not.toMatch(/private|192\.0\.2|9999|candidate:/)
      session.settle({ status: 'cancelled' })
      expect(peer.onicecandidateerror).toBeNull()
    },
  )
  it('接收端观察到本机有映射但对端只有主机地址，建议发送端先换网络', async () => {
    vi.useFakeTimers()
    const { session, socket, peer } = await startReceiver()
    const address = (type: string) =>
      `a=candidate:1 1 udp 10 192.0.2.1 2000 typ ${type}\r\n`
    await session.applyDescription({
      type: 'offer',
      round: 0,
      sdp: address('host'),
    })
    peer.localDescription = {
      type: 'answer',
      sdp: address('host') + address('srflx'),
    }
    peer.iceGatheringState = 'gathering'
    peer.onicecandidateerror?.({
      errorCode: 701,
      errorText: 'private',
      url: 'private',
    })
    vi.advanceTimersByTime(45_000)
    expect(socket.emit).toHaveBeenLastCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({
        checkpoint: 'ice',
        reason: expect.stringContaining('可先让发送端换网络重试'),
        details: expect.stringContaining('候选 本机 host+srflx / 对端 host'),
      }),
    )
    expect(JSON.stringify(socket.emit.mock.lastCall)).not.toMatch(
      /private|192\.0\.2/,
    )
    session.settle({ status: 'cancelled' })
  })
  it('首轮应答仍在收集时，已有映射也不抢先重启。收到结束标记后再检查', async () => {
    vi.useFakeTimers()
    const { session } = setup('send')
    session.queue()
    await session.startSending()
    const peer = Peer.last
    peer.localDescription = {
      type: 'offer',
      sdp: 'a=candidate:1 1 udp 10 192.0.2.2 2000 typ srflx\r\n',
    }
    await session.applyDescription({
      round: 0,
      type: 'answer',
      sdp: 'a=ice-ufrag:u\r\na=candidate:1 1 udp 10 192.0.2.1 2000 typ srflx\r\n',
    })
    await session.addCandidate({
      ...candidate,
      usernameFragment: 'old',
      candidate: '',
    })
    await vi.advanceTimersByTimeAsync(15_000)
    expect(peer.createOffer).toHaveBeenCalledOnce()
    peer.connectionState = 'failed'
    peer.onconnectionstatechange?.()
    await session.addCandidate({ ...candidate, candidate: '' })
    peer.oniceconnectionstatechange?.()
    expect(peer.createOffer).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(peer.createOffer).toHaveBeenLastCalledWith({ iceRestart: true })
    session.settle({ status: 'cancelled' })
  })
  it('接收端把首轮收集完成通知发送端，后续重启不再补发', async () => {
    const { session, socket, peer } = await startReceiver()
    await session.applyDescription({ round: 0, type: 'offer', sdp: 'v=0' })
    peer.onicecandidate?.({ candidate: null })
    expect(socket.emit).toHaveBeenLastCalledWith('send_ice_candidate', 't1', {
      round: 0,
      candidate: '',
      sdpMid: null,
      sdpMLineIndex: null,
      usernameFragment: null,
    })
    await session.applyDescription({ round: 1, type: 'offer', sdp: 'restart' })
    socket.emit.mockClear()
    peer.onicecandidate?.({ candidate: null })
    expect(socket.emit).not.toHaveBeenCalled()
    session.settle({ status: 'cancelled' })
  })
  it.each(['', 'host'])(
    '本端收集完成后仍等候对端映射（初始候选 %s），迟到的映射有时间连通',
    async remote => {
      vi.useFakeTimers()
      const { session } = setup('send')
      session.queue()
      await session.startSending()
      const peer = Peer.last
      const mapped = 'a=candidate:1 1 udp 1 192.0.2.1 1000 typ srflx\r\n'
      peer.localDescription = { type: 'offer', sdp: mapped }
      await session.applyDescription({
        type: 'answer',
        round: 0,
        sdp: remote ? mapped.replace('srflx', remote) : 'v=0',
      })
      await vi.advanceTimersByTimeAsync(19_900)
      expect(peer.createOffer).toHaveBeenCalledOnce()
      peer.remoteDescription = { type: 'answer', sdp: mapped }
      await vi.advanceTimersByTimeAsync(200)
      expect(peer.createOffer).toHaveBeenCalledOnce()
      peer.iceConnectionState = 'connected'
      peer.oniceconnectionstatechange?.()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(peer.createOffer).toHaveBeenCalledOnce()
      session.settle({ status: 'cancelled' })
    },
  )
  it('双方有映射但仍在收集时，保留首轮到第 25 秒，末轮从第 32 秒等到第 45 秒', async () => {
    vi.useFakeTimers()
    const { session, socket } = setup('send')
    session.queue()
    await session.startSending()
    const peer = Peer.last
    peer.iceGatheringState = 'gathering'
    const sdp = 'a=candidate:1 1 udp 1 192.0.2.1 1000 typ srflx\r\n'
    peer.localDescription = { type: 'offer', sdp }
    await session.applyDescription({ type: 'answer', round: 0, sdp })
    await vi.advanceTimersByTimeAsync(24_999)
    expect(peer.createOffer).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(peer.createOffer).toHaveBeenCalledTimes(2)
    expect(socket.emit).toHaveBeenCalledWith(
      'send_transfer_description',
      't1',
      expect.objectContaining({ round: 1, restartReason: 'gatherLimit' }),
    )
    await session.applyDescription({ type: 'answer', round: 1, sdp })
    await vi.advanceTimersByTimeAsync(6_999)
    expect(Peer.last).toBe(peer)
    await vi.advanceTimersByTimeAsync(1)
    const last = Peer.last
    expect(last).not.toBe(peer)
    await session.applyDescription({ type: 'answer', round: 2, sdp })
    await vi.advanceTimersByTimeAsync(7_999)
    expect(peer.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(peer.close).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(4_999)
    expect(session.view.phase).toBe('connecting')
    expect(last.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(last.close).toHaveBeenCalledOnce()
    expect(socket.emit).toHaveBeenLastCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({ failure: 'timeout' }),
    )
    session.settle({ status: 'cancelled' })
  })
  it.each(['gathering', 'complete'] as const)(
    '本机 %s，对端一直没有映射时重启两次也不延长 45 秒上限',
    async state => {
      vi.useFakeTimers()
      const { session, socket } = setup('send')
      session.queue()
      await session.startSending()
      const peer = Peer.last
      peer.iceGatheringState = state
      if (state === 'complete')
        peer.localDescription = {
          type: 'offer',
          sdp: 'a=candidate:1 1 udp 1 192.0.2.1 1000 typ srflx\r\n',
        }
      await session.applyDescription({ type: 'answer', round: 0, sdp: 'v=0' })
      await vi.advanceTimersByTimeAsync(24_999)
      expect(session.view.delay).toBeDefined()
      expect(peer.createOffer).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(1)
      expect(peer.createOffer).toHaveBeenCalledTimes(2)
      // Without an answer there is no negotiated path to keep in parallel.
      await vi.advanceTimersByTimeAsync(11_999)
      expect(Peer.last).toBe(peer)
      expect(peer.createOffer).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(peer.createOffer).toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(8000)
      expect(socket.emit).toHaveBeenLastCalledWith(
        'end_transfer',
        't1',
        expect.objectContaining({ failure: 'timeout' }),
      )
      session.settle({ status: 'cancelled' })
    },
  )
  it('建立文件通道后撤回建连提示，未收到首片与尚未建连分开', async () => {
    vi.useFakeTimers()
    const { session, socket, peer } = await startReceiver()
    vi.advanceTimersByTime(15_000)
    expect(session.view.delay).toContain('连接协商')
    selectReceiver(peer)
    expect(session.view.delay).toBeUndefined()
    vi.advanceTimersByTime(60_000)
    expect(socket.emit).toHaveBeenLastCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({
        step: 'transferring',
        failure: 'timeout',
        checkpoint: 'first_chunk',
        reason: expect.stringContaining('文件通道已打开'),
      }),
    )
    session.settle({ status: 'cancelled' })
  })
  it('到达但尚未提交的分片不能掩盖写入停滞或延长 60 秒超时', async () => {
    vi.useFakeTimers()
    const { session, socket, peer } = await startReceiver()
    selectReceiver(peer)
    vi.advanceTimersByTime(14_000)
    // IndexedDB accepts a partial batch but reports zero committed bytes.
    const append = vi
      .spyOn(FileReceiver.prototype, 'append')
      .mockResolvedValueOnce(undefined)
    peer.channel.onmessage?.({ data: new ArrayBuffer(1) })
    await vi.advanceTimersByTimeAsync(1_000)
    append.mockRestore()
    expect(session.view.delay).toContain('等本机写入')
    expect(peer.channel.send).not.toHaveBeenCalled()
    vi.advanceTimersByTime(45_000)
    expect(socket.emit).toHaveBeenLastCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({
        checkpoint: 'write',
        details: expect.stringContaining('已到达 1 B · 已写入 0 B'),
      }),
    )
    session.settle({ status: 'cancelled' })
  })
  it('接受后建连，先到的 ICE 等 SDP 就绪再应用一次', async () => {
    const { session, socket, peer } = await startReceiver()
    await session.addCandidate(candidate)
    expect(peer.addIceCandidate).not.toHaveBeenCalled()
    await session.applyDescription({ round: 0, type: 'offer', sdp: 'remote' })
    expect(peer.addIceCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ candidate: candidate.candidate }),
    )
    expect(socket.emit).toHaveBeenCalledWith(
      'send_transfer_description',
      't1',
      { round: 0, type: 'answer', sdp: 'answer' },
    )
    peer.onicecandidate?.({ candidate })
    expect(socket.emit).toHaveBeenCalledWith(
      'send_ice_candidate',
      't1',
      candidate,
    )
    session.requestEnd({ status: 'cancelled' })
    session.settle({ status: 'cancelled' })
  })
  it('浏览器省略可选候选属性时仍按信令格式发送', async () => {
    const { session, socket, peer } = await startReceiver()
    await session.applyDescription({ round: 0, type: 'offer', sdp: 'remote' })
    peer.onicecandidate?.({
      candidate: { candidate: 'address', sdpMLineIndex: 0 },
    })
    expect(socket.emit).toHaveBeenLastCalledWith('send_ice_candidate', 't1', {
      round: 0,
      candidate: 'address',
      sdpMid: null,
      sdpMLineIndex: 0,
      usernameFragment: null,
    })
    session.settle({ status: 'cancelled' })
  })
  it('远端 SDP 被拒绝时立即报告协商失败，不应用候选地址或生成应答', async () => {
    const { session, socket, peer, end } = await startReceiver()
    await session.addCandidate(candidate)
    vi.spyOn(peer, 'setRemoteDescription').mockRejectedValueOnce(
      new Error('SDP rejected'),
    )
    socket.emit.mockClear()
    await session.applyDescription({ round: 0, type: 'offer', sdp: 'bad' })
    expect(peer.addIceCandidate).not.toHaveBeenCalled()
    expect(peer.createAnswer).not.toHaveBeenCalled()
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
      'end_transfer',
      't1',
      expect.objectContaining({
        status: 'failed',
        details: expect.stringContaining('协商'),
      }),
    )
    session.settle({ status: 'failed', reason: '协商失败' })
    expect(end).toHaveBeenCalledOnce()
    expect(peer.close).toHaveBeenCalledOnce()
  })
  it('浏览器拒绝一条早到的候选后继续协商并采用其他候选', async () => {
    const { session, socket, peer } = await startReceiver()
    peer.addIceCandidate.mockRejectedValueOnce(new Error('private'))
    await session.addCandidate(candidate)
    await session.addCandidate({ ...candidate, candidate: 'valid' })
    await session.applyDescription({ round: 0, type: 'offer', sdp: 'remote' })
    expect(peer.addIceCandidate).toHaveBeenCalledTimes(2)
    expect(peer.addIceCandidate).toHaveBeenLastCalledWith(
      expect.objectContaining({ candidate: 'valid' }),
    )
    expect(peer.createAnswer).toHaveBeenCalledOnce()
    selectReceiver(peer)
    expect(session.view.phase).toBe('transferring')
    expect(socket.emit).toHaveBeenCalledWith(
      'report_ice_trace',
      't1',
      expect.objectContaining({ rejected: 1 }),
    )
    expect(socket.emit).not.toHaveBeenCalledWith(
      'end_transfer',
      't1',
      expect.anything(),
    )
    session.settle({ status: 'cancelled' })
  })
  it('按 STUN 服务去重，保留浏览器错误原文，不传未验证的服务地址', async () => {
    vi.useFakeTimers()
    const { session, socket, peer } = await startReceiver()
    await session.applyDescription({ round: 0, type: 'offer', sdp: 'remote' })
    socket.emit.mockClear()
    peer.addIceCandidate.mockRejectedValueOnce(new Error('private'))
    await session.addCandidate(candidate)
    Object.assign(peer, {
      getStats: async () =>
        new Map([
          [
            1,
            {
              type: 'candidate-pair',
              requestsSent: 6,
              responsesReceived: 0,
              state: 'failed',
            },
          ],
          [
            2,
            {
              type: 'candidate-pair',
              requestsSent: 1,
              responsesReceived: 1,
              state: 'succeeded',
            },
          ],
          [3, { type: 'local-candidate', address: '192.0.2.9' }],
        ]),
    })
    for (const url of [
      'stun:stun.qq.com:3478',
      'stun:stun.qq.com:3478',
      'stun:private',
    ])
      peer.onicecandidateerror?.({ errorCode: 701, errorText: 'private', url })
    expect(socket.emit).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(socket.emit).toHaveBeenLastCalledWith('report_ice_status', 't1', {
      round: 0,
      ice: 'checking',
      rejected: 1,
      errors: [
        { server: 1, code: 701, text: 'private' },
        { server: -1, code: 701, text: 'private' },
      ],
      sampleAgeMs: 0,
      checks: { tested: 2, responded: 1, succeeded: 1 },
    })
    expect(JSON.stringify(socket.emit.mock.calls)).not.toMatch(
      /192\.0\.2|stun:/,
    )
    session.settle({ status: 'cancelled' })
  })
  it.each([undefined, 0, 3])(
    '收到对端探测 %s 次时分开统计入站路径，缺数不报零',
    async requestsReceived => {
      vi.useFakeTimers()
      const { session, socket, peer } = await startReceiver()
      await session.applyDescription({ round: 0, type: 'offer', sdp: 'remote' })
      const pair = {
        type: 'candidate-pair',
        requestsSent: 4,
        responsesReceived: 0,
        requestsReceived: 0,
      }
      Object.assign(peer, {
        getStats: async () =>
          new Map([
            [1, pair],
            [2, { ...pair, requestsSent: 0, requestsReceived }],
          ]),
      })
      await vi.advanceTimersByTimeAsync(15_000)
      expect(socket.emit).toHaveBeenLastCalledWith(
        'report_ice_status',
        't1',
        expect.objectContaining({
          checks: {
            tested: 1,
            responded: 0,
            succeeded: 0,
            ...(requestsReceived !== undefined && {
              incoming: requestsReceived ? 1 : 0,
            }),
          },
        }),
      )
      session.settle({ status: 'cancelled' })
    },
  )
  it('末轮在原连接上重启仍标原连接，只展示浏览器明确选中的路径', async () => {
    vi.useFakeTimers()
    const { session, socket, peer } = await startReceiver()
    for (const round of [0, 1, 2])
      await session.applyDescription({ type: 'offer', round, sdp: 'remote' })
    const stats = new Map<string, unknown>([
      [
        'other',
        { type: 'candidate-pair', state: 'succeeded', nominated: true },
      ],
      ['transport', { type: 'transport', selectedCandidatePairId: 'picked' }],
      [
        'picked',
        {
          type: 'candidate-pair',
          localCandidateId: 'a',
          remoteCandidateId: 'b',
        },
      ],
      [
        'a',
        { address: 'hidden.local', candidateType: 'host', protocol: 'tcp' },
      ],
      ['b', { address: '2001:db8::1', candidateType: 'prflx', port: 54321 }],
    ])
    Object.assign(peer, { getStats: async () => stats })
    socket.emit.mockClear()
    selectReceiver(peer)
    await vi.advanceTimersByTimeAsync(0)
    session.settle({ status: 'failed', reason: '中途断开' })
    const details = session.view.iceDetails
    expect(details).toContain('原连接（第 2 次重试）')
    expect(details).toContain('未知 → IPv6 · TCP · host → prflx')
    expect(details).toContain('备用连接 · 未观察到启动')
    expect(details).toContain('hidden.local:未知 → [2001:db8::1]:54321')
    const traces = socket.emit.mock.calls.filter(
      ([name]) => name === 'report_ice_trace',
    )
    expect(JSON.stringify(traces)).toContain('2001:db8::1')
    expect(JSON.stringify(traces)).not.toContain('picked')
  })
  it('不从 SDP 猜测实际路径，按轮保存峰值，缺失的入站数保持未知', async () => {
    vi.useFakeTimers()
    const { session, socket, peer } = await startReceiver()
    const pair = {
      type: 'candidate-pair',
      requestsSent: 2,
      responsesReceived: 0,
      requestsReceived: 1,
    }
    Object.assign(peer, {
      getStats: vi
        .fn()
        .mockResolvedValueOnce(new Map([[1, pair]]))
        .mockResolvedValueOnce(new Map())
        .mockResolvedValue(
          new Map([[1, { ...pair, requestsReceived: undefined }]]),
        ),
    })
    const mapping = (port: number) =>
      'a=candidate:1 1 udp 123 192.0.2.1 ' +
      port +
      ' typ srflx\r\n' +
      'a=candidate:2 1 TCP 123 2001:db8::1 9 typ host\r\n'
    for (const [round, sdp] of [
      mapping(54321),
      mapping(54321),
      mapping(54322),
    ].entries()) {
      await session.applyDescription({ round, type: 'offer', sdp: 'remote' })
      peer.localDescription = { type: 'answer', sdp }
      socket.emit.mockClear()
      await vi.advanceTimersByTimeAsync(round ? 5_000 : 10_000)
    }
    expect(JSON.stringify(socket.emit.mock.calls)).not.toMatch(
      /192\.0\.2|2001:db8|5432|candidate:/,
    )
    session.settle({ status: 'failed', reason: '超时' })
    const details = session.view.iceDetails
    expect(details).toContain('接收端 · 发出 1 / 收到对端 1')
    expect(details).toContain('IPv4+IPv6 · UDP+TCP')
    expect(details).toContain('映射未见变化')
    expect(details).toContain('映射有变化')
    expect(details).toContain('收到对端 未知')
    expect(details).not.toMatch(/192\.0\.2|2001:db8|5432|candidate:/)
  })
  it('浏览器移除失败候选对后保留本轮统计和原采样时间，不沿用到下一轮', async () => {
    vi.useFakeTimers()
    const { session, socket, peer } = await startReceiver()
    await session.applyDescription({ round: 0, type: 'offer', sdp: 'remote' })
    const pair = {
      type: 'candidate-pair',
      requestsSent: 4,
      responsesReceived: 0,
      requestsReceived: 2,
    }
    Object.assign(peer, {
      getStats: vi
        .fn()
        .mockResolvedValueOnce(new Map([[1, pair]]))
        .mockResolvedValue(new Map()),
    })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(socket.emit).toHaveBeenLastCalledWith(
      'report_ice_status',
      't1',
      expect.objectContaining({
        round: 0,
        sampleAgeMs: 15_000,
        checks: { tested: 1, responded: 0, succeeded: 0, incoming: 1 },
      }),
    )
    await session.applyDescription({ round: 1, type: 'offer', sdp: 'restart' })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(socket.emit).toHaveBeenLastCalledWith('report_ice_status', 't1', {
      round: 1,
      ice: 'checking',
      rejected: 0,
      errors: [],
    })
    session.settle({ status: 'cancelled' })
  })
  it.each([true, false])(
    '同轮统计迟到仍按发起时间保留最近有效的探测，第二次有数据 %s',
    async newer => {
      vi.useFakeTimers()
      const { session, socket, peer } = await startReceiver()
      await session.applyDescription({ round: 0, type: 'offer', sdp: 'remote' })
      const pair = (responsesReceived: number) =>
        new Map([
          [1, { type: 'candidate-pair', requestsSent: 3, responsesReceived }],
        ])
      Object.assign(peer, {
        getStats: vi
          .fn()
          .mockImplementationOnce(
            () =>
              new Promise(resolve => setTimeout(() => resolve(pair(0)), 7000)),
          )
          .mockResolvedValueOnce(newer ? pair(1) : new Map())
          .mockResolvedValue(new Map()),
      })
      // 5 秒发起的调用晚于 10 秒的调用返回，15 秒时浏览器已移除候选对。
      await vi.advanceTimersByTimeAsync(15000)
      expect(socket.emit).toHaveBeenLastCalledWith(
        'report_ice_status',
        't1',
        expect.objectContaining({
          sampleAgeMs: newer ? 5000 : 10000,
          checks: { tested: 1, responded: newer ? 1 : 0, succeeded: 0 },
        }),
      )
      expect(session.view.phase).toBe('connecting')
      session.settle({ status: 'cancelled' })
    },
  )
  it('统计迟到不覆盖下一轮，也不把缺少字段算作零回应', async () => {
    vi.useFakeTimers()
    const { session, socket, peer } = await startReceiver()
    await session.applyDescription({ round: 0, type: 'offer', sdp: 'remote' })
    let resolve!: (value: Map<number, unknown>) => void
    const late = new Promise<Map<number, unknown>>(done => {
      resolve = done
    })
    Object.assign(peer, {
      getStats: vi
        .fn()
        .mockReturnValueOnce(late)
        .mockResolvedValue(new Map([[1, { type: 'candidate-pair' }]])),
    })
    vi.advanceTimersByTime(15000)
    await session.applyDescription({ round: 1, type: 'offer', sdp: 'restart' })
    socket.emit.mockClear()
    resolve(new Map())
    await vi.advanceTimersByTimeAsync(5000)
    expect(
      socket.emit.mock.calls.filter(([event]) => event === 'report_ice_status'),
    ).toEqual([
      [
        'report_ice_status',
        't1',
        { round: 1, ice: 'checking', rejected: 0, errors: [] },
      ],
    ])
    expect(JSON.stringify(socket.emit.mock.calls)).not.toContain('peaks')
    session.settle({ status: 'cancelled' })
  })
  it('等待远端 SDP 时取消，迟到的成功结果不能应用 ICE 或发出 answer', async () => {
    const { session, socket, peer } = await startReceiver()
    await session.addCandidate(candidate)
    socket.emit.mockClear()
    const applying = session.applyDescription({
      round: 0,
      type: 'offer',
      sdp: 'remote',
    })
    session.requestEnd({ status: 'cancelled' })
    await applying
    expect(peer.addIceCandidate).not.toHaveBeenCalled()
    expect(peer.createAnswer).not.toHaveBeenCalled()
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith('end_transfer', 't1', {
      status: 'cancelled',
    })
    session.settle({ status: 'cancelled' })
  })
  it('重复数据通道不能顶替原通道，连接失败后只结算一次', async () => {
    const { session, socket, peer, received } = await startReceiver()
    const duplicate = new Channel()
    selectReceiver(peer)
    peer.ondatachannel?.({ channel: duplicate })
    expect(duplicate.close).toHaveBeenCalledOnce()
    expect(peer.channel.close).not.toHaveBeenCalled()
    peer.connectionState = 'connected'
    peer.onconnectionstatechange?.()
    expect(session.view.phase).toBe('transferring')
    socket.emit.mockClear()
    peer.connectionState = 'failed'
    peer.onconnectionstatechange?.()
    peer.channel.onclose?.()
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
      'end_transfer',
      't1',
      expect.objectContaining({ status: 'failed' }),
    )
    session.settle({ status: 'failed', reason: '连接中断' })
    expect(peer.channel.close).toHaveBeenCalledOnce()
    expect(duplicate.close).toHaveBeenCalledOnce()
    expect(received).not.toHaveBeenCalled()
  })
  it('取消会使未完成的 offer 作废', async () => {
    const { session, socket } = setup('send')
    session.queue()
    const starting = session.startSending()
    session.requestEnd({ status: 'cancelled' })
    session.settle({ status: 'cancelled' })
    await starting
    expect(socket.emit).not.toHaveBeenCalledWith(
      'send_transfer_description',
      expect.anything(),
      expect.anything(),
    )
    expect(Peer.last.close).toHaveBeenCalledOnce()
  })
  it('创建 offer 失败只申请一次失败结算，确认后关闭通道和连接', async () => {
    vi.stubGlobal(
      'RTCPeerConnection',
      class extends Peer {
        constructor() {
          super()
          this.createOffer.mockRejectedValue(new Error('协商失败'))
        }
      },
    )
    const { session, socket, end } = setup('send')
    session.queue()
    await session.startSending()
    const peer = Peer.last
    expect(peer.createOffer).toHaveBeenCalledOnce()
    expect(session.view.phase).toBe('settling')
    peer.channel.onclose?.()
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
      'end_transfer',
      't1',
      expect.objectContaining({
        status: 'failed',
        reason: '无法发起 WebRTC 连接',
      }),
    )
    expect(end).not.toHaveBeenCalled()
    session.settle({ status: 'failed', reason: '无法发起 WebRTC 连接' })
    expect(session.view.phase).toBe('failed')
    expect(peer.channel.close).toHaveBeenCalledOnce()
    expect(peer.close).toHaveBeenCalledOnce()
    expect(end).toHaveBeenCalledOnce()
  })
  it('建连等待满 45 秒才请求失败，确认再超时 8 秒只释放一次', async () => {
    vi.useFakeTimers()
    const { session, socket, end } = setup('send')
    session.queue()
    await session.startSending()
    const peer = Peer.last
    socket.emit.mockClear()
    vi.advanceTimersByTime(44_999)
    expect(session.view.phase).toBe('connecting')
    expect(
      socket.emit.mock.calls.every(([name]) => name === 'report_ice_status'),
    ).toBe(true)

    vi.advanceTimersByTime(1)
    expect(session.view.phase).toBe('settling')
    expect(
      socket.emit.mock.calls.filter(([name]) => name === 'end_transfer'),
    ).toHaveLength(1)
    expect(socket.emit).toHaveBeenLastCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({
        status: 'failed',
        details: expect.stringContaining('建立直连'),
      }),
    )
    peer.channel.onopen?.()
    vi.advanceTimersByTime(7_999)
    expect(session.view.phase).toBe('settling')
    expect(end).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    session.settle({ status: 'cancelled' })
    expect(session.view.phase).toBe('failed')
    expect(peer.channel.close).toHaveBeenCalledOnce()
    expect(peer.close).toHaveBeenCalledOnce()
    expect(end).toHaveBeenCalledOnce()
  })
  it('主动取消后未收到服务端确认也会释放会话', async () => {
    vi.useFakeTimers()
    const { session, socket, end } = setup('send')
    session.queue()
    await session.startSending()
    session.requestEnd({ status: 'cancelled' })
    expect(socket.emit).toHaveBeenCalledWith('end_transfer', 't1', {
      status: 'cancelled',
    })
    expect(session.view.phase).toBe('settling')
    vi.advanceTimersByTime(8_000)
    expect(session.view.phase).toBe('failed')
    expect(end).toHaveBeenCalledOnce()
  })
  it('本地已发完时等待对方确认，关闭通道也不能预先宣布成功', async () => {
    const { session, socket } = setup('send')
    session.queue()
    await session.startSending()
    const { channel } = Peer.last
    expect(Peer.last.createDataChannel).toHaveBeenCalledWith('file', {
      ordered: true,
    })
    selectSender(channel)
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledOnce())
    expect(session.view).toMatchObject({ bytes: 0, phase: 'transferring' })
    channel.onclose?.()
    expect(session.view.phase).toBe('confirming')
    expect(socket.emit).not.toHaveBeenCalledWith('end_transfer', 't1', {
      status: 'completed',
    })
    session.settle({ status: 'completed' })
    expect(session.view.phase).toBe('completed')
  })
  it('本地全部入队后，按成员的接收进度续期，接收停滞 60 秒才超时', async () => {
    vi.useFakeTimers()
    const { session, socket } = setup('send')
    session.queue()
    await session.startSending()
    const { channel } = Peer.last
    selectSender(channel)
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledOnce())
    vi.advanceTimersByTime(40_000)
    channel.onmessage?.({ data: '1' })
    vi.advanceTimersByTime(40_000)
    channel.onmessage?.({ data: '2' })
    expect(session.view).toMatchObject({ bytes: 2, phase: 'transferring' })
    vi.advanceTimersByTime(59_999)
    expect(socket.emit).not.toHaveBeenCalledWith(
      'end_transfer',
      't1',
      expect.anything(),
    )
    vi.advanceTimersByTime(1)
    expect(socket.emit).toHaveBeenCalledWith('end_transfer', 't1', {
      status: 'failed',
      failure: 'timeout',
      step: 'transferring',
      checkpoint: 'ack',
      reason: expect.stringContaining('仍在等接收端确认写入'),
      details: expect.stringContaining('发送端 · 传输 · 已确认 2 /'),
    })
  })
  it.each(['read', 'send'] as const)(
    '首片发生 %s 错误时只请求一次失败结算，迟到的完成通知不能判为成功',
    async failure => {
      const { session, socket, end } = setup('send')
      session.queue()
      await session.startSending()
      const { channel } = Peer.last
      const read = vi.spyOn(FileReader.prototype, 'readAsArrayBuffer')
      read.mockImplementationOnce(function (this: FileReader) {
        if (failure === 'read') {
          this.dispatchEvent(new ProgressEvent('error'))
          return
        }
        channel.send.mockImplementationOnce(() => {
          throw new DOMException('closed', 'InvalidStateError')
        })
        Object.defineProperty(this, 'result', {
          value: Uint8Array.of(49, 50, 51).buffer,
        })
        this.dispatchEvent(new ProgressEvent('load'))
      })
      try {
        selectSender(channel)
        expect(channel.send).toHaveBeenCalledTimes(failure === 'read' ? 0 : 1)
        expect(
          socket.emit.mock.calls.filter(([name]) => name === 'end_transfer'),
        ).toEqual([
          [
            'end_transfer',
            't1',
            expect.objectContaining({
              status: 'failed',
              step: 'transferring',
              failure,
              details: expect.stringContaining('已确认 0 / 3 B'),
            }),
          ],
        ])
        session.settle({ status: 'completed' })
        expect(end).not.toHaveBeenCalled()
      } finally {
        read.mockRestore()
        session.settle({ status: 'failed', reason: '传输失败' })
      }
      expect(session.view.phase).toBe('failed')
      expect(end).toHaveBeenCalledOnce()
    },
  )

  it('发送端的文件读取慢于进度期限，不再向已超时的通道发送数据', async () => {
    vi.useFakeTimers()
    const { session, socket } = setup('send')
    session.queue()
    await session.startSending()
    const { channel } = Peer.last
    let complete!: () => void
    const read = vi
      .spyOn(FileReader.prototype, 'readAsArrayBuffer')
      .mockImplementation(function (this: FileReader) {
        complete = () => {
          Object.defineProperty(this, 'result', {
            value: Uint8Array.of(49, 50, 51).buffer,
          })
          this.dispatchEvent(new ProgressEvent('load'))
        }
      })
    const now = vi.spyOn(performance, 'now')
    try {
      selectSender(channel)
      expect(read).toHaveBeenCalledOnce()
      now.mockReturnValue(performance.now() + 60000)
      complete()
    } finally {
      read.mockRestore()
      now.mockRestore()
    }
    expect(channel.send).not.toHaveBeenCalled()
    expect(socket.emit).toHaveBeenCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({ failure: 'timeout' }),
    )
    session.settle({ status: 'failed', reason: '超时' })
  })
  it('发送端收到满 60 秒的写入确认，超时回调尚未执行也不能续期', async () => {
    vi.useFakeTimers()
    const { session, socket } = setup('send')
    session.queue()
    await session.startSending()
    const { channel } = Peer.last
    selectSender(channel)
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledOnce())
    const clock = vi
      .spyOn(performance, 'now')
      .mockReturnValue(performance.now() + 60000)
    try {
      channel.onmessage?.({ data: '1' })
    } finally {
      clock.mockRestore()
    }
    expect(session.view.bytes).toBe(0)
    expect(socket.emit).toHaveBeenCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({ failure: 'timeout', checkpoint: 'ack' }),
    )
    session.settle({ status: 'failed', reason: '超时' })
  })

  it.each([Uint8Array.of(49).buffer, '0x1', '1e0', ' 1 '])(
    '发送端拒绝非十进制进度 %j，结算期间再收到有效 ACK 也不更新进度',
    async data => {
      const { session, socket } = setup('send')
      session.queue()
      await session.startSending()
      const { channel } = Peer.last
      selectSender(channel)
      await vi.waitFor(() => expect(channel.send).toHaveBeenCalledOnce())
      socket.emit.mockClear()
      channel.onmessage?.({ data })
      channel.onmessage?.({ data: '1' })
      expect(session.view).toMatchObject({ bytes: 0, phase: 'settling' })
      expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
        'end_transfer',
        't1',
        expect.objectContaining({
          status: 'failed',
          reason: expect.stringContaining('进度无效'),
        }),
      )
      session.settle({ status: 'failed', reason: '进度无效' })
    },
  )
  it('收到非二进制分片后立即停止写入，后续完整数据和完成通知不能交付影片', async () => {
    const { session, socket, received, peer, end } = await startReceiver()
    selectReceiver(peer)
    const message = peer.channel.onmessage!
    message({ data: '123' })
    message({ data: Uint8Array.of(49, 50, 51).buffer })
    expect(socket.emit).toHaveBeenCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({
        status: 'failed',
        failure: 'protocol',
        step: 'transferring',
      }),
    )
    session.settle({ status: 'completed' })
    expect(end).not.toHaveBeenCalled()
    session.settle({ status: 'failed', reason: '无效分片' })
    expect(peer.channel.send).not.toHaveBeenCalled()
    expect(received).not.toHaveBeenCalled()
    expect(end).toHaveBeenCalledOnce()
  })

  it('接收满额后只确认一次，并传出文件给播放器', async () => {
    const { session, socket, received, end, peer } = await startReceiver()
    selectReceiver(peer)
    peer.channel.onmessage?.({ data: Uint8Array.of(49, 50).buffer })
    await vi.waitFor(() => expect(peer.channel.send).toHaveBeenCalledOnce())
    expect(peer.channel.send).toHaveBeenCalledExactlyOnceWith('2')
    expect(received).not.toHaveBeenCalled()
    peer.channel.onmessage?.({ data: Uint8Array.of(51).buffer })
    await vi.waitFor(() => expect(session.view.phase).toBe('settling'))
    expect(peer.channel.send).toHaveBeenCalledOnce()
    expect(received).not.toHaveBeenCalled()
    session.settle({ status: 'completed' })
    expect(received).toHaveBeenCalledOnce()
    expect(socket.emit).toHaveBeenCalledWith('end_transfer', 't1', {
      status: 'completed',
    })
    session.requestEnd({ status: 'cancelled' })
    session.settle({ status: 'cancelled' })
    expect(end).toHaveBeenCalledOnce()
  })
  it.each([1200, 7200, 9300, 14_000, 21_000, 30_001])(
    '延迟 %i ms 的完成回执只交付仍保留的暂存',
    async delay => {
      const { session, peer, received, end } = await startReceiver()
      vi.useFakeTimers()
      selectReceiver(peer)
      peer.channel.onmessage?.({ data: Uint8Array.of(49, 50, 51).buffer })
      await vi.advanceTimersByTimeAsync(0)
      expect(peer.close).toHaveBeenCalledOnce()
      vi.advanceTimersByTime(delay)
      expect(session.view.phase).toBe(
        delay < 8000 ? 'settling' : delay < 30_000 ? 'awaiting' : 'discarded',
      )
      expect(received).not.toHaveBeenCalled()
      session.settle({ status: 'completed' })
      session.settle({ status: 'completed' })
      expect(session.view.phase).toBe(
        delay < 30_000 ? 'completed' : 'discarded',
      )
      expect(received).toHaveBeenCalledTimes(delay < 30_000 ? 1 : 0)
      expect(end).toHaveBeenCalledOnce()
      expect(peer.close).toHaveBeenCalledOnce()
    },
  )

  it.each([0, 8000])(
    '后台冻结前已等 %i ms，满 30 秒时回执抢先于清理回调也不能交付暂存',
    async waited => {
      vi.useFakeTimers()
      const { session, peer, received, end } = await startReceiver()
      selectReceiver(peer)
      peer.channel.onmessage?.({ data: Uint8Array.of(49, 50, 51).buffer })
      await vi.advanceTimersByTimeAsync(0)
      const start = performance.now()
      vi.advanceTimersByTime(waited)
      expect(session.view.phase).toBe(waited ? 'awaiting' : 'settling')
      const clock = vi.spyOn(performance, 'now').mockReturnValue(start + 30_000)
      try {
        session.settle({ status: 'completed' })
      } finally {
        clock.mockRestore()
      }
      vi.advanceTimersByTime(30000)
      expect(received).not.toHaveBeenCalled()
      expect(session.view.phase).toBe('discarded')
      expect(end).toHaveBeenCalledOnce()
    },
  )
  it('最后一片校验时连接已断但事件还没到，不能交付暂存或补发完成消息', async () => {
    vi.useFakeTimers()
    const { session, socket, peer, received, end } = await startReceiver()
    selectReceiver(peer)
    peer.channel.onmessage?.({ data: Uint8Array.of(49, 50, 51).buffer })
    socket.connected = false
    await vi.advanceTimersByTimeAsync(0)
    expect(session.view.phase).toBe('discarded')
    session.interruptRoom(true)
    socket.connected = true
    session.rejoinRoom('host')
    session.settle({ status: 'completed' })
    expect(received).not.toHaveBeenCalled()
    expect(end).toHaveBeenCalledOnce()
    expect(peer.close).toHaveBeenCalledOnce()
    expect(socket.emit).not.toHaveBeenCalledWith(
      'end_transfer',
      't1',
      expect.anything(),
    )
  })

  it('进度确认发送失败时按实际落盘量报错，迟到分片不再交付', async () => {
    vi.useFakeTimers()
    const { session, socket, peer, received } = await startReceiver()
    selectReceiver(peer)
    peer.channel.send.mockImplementationOnce(() => {
      throw new DOMException('closed', 'InvalidStateError')
    })
    peer.channel.onmessage?.({ data: Uint8Array.of(49).buffer })
    await vi.advanceTimersByTimeAsync(200)
    expect(socket.emit).toHaveBeenCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({
        status: 'failed',
        step: 'transferring',
        reason: '无法确认接收进度',
        details: expect.stringContaining('已确认 1 / 3 B'),
      }),
    )
    peer.channel.onmessage?.({ data: Uint8Array.of(50, 51).buffer })
    await vi.advanceTimersByTimeAsync(8000)
    expect(peer.channel.send).toHaveBeenCalledOnce()
    expect(session.view.phase).toBe('failed')
    expect(received).not.toHaveBeenCalled()
  })

  it('房主断线时最后分片仍到达，重入后只确认一次，房间确认前不交付', async () => {
    vi.useFakeTimers()
    const { session, socket, peer, received, end } = await startReceiver()
    selectReceiver(peer)
    peer.channel.onmessage?.({ data: Uint8Array.of(49, 50).buffer })
    await vi.advanceTimersByTimeAsync(0)
    expect(peer.channel.send).toHaveBeenCalledExactlyOnceWith('2')
    session.interruptRoom(false)
    peer.channel.onmessage?.({ data: Uint8Array.of(51).buffer })
    peer.channel.onclose?.()
    await vi.advanceTimersByTimeAsync(1000)
    expect(session.view).toMatchObject({ phase: 'confirming', bytes: 3 })
    const results = () =>
      socket.emit.mock.calls.filter(([event]) => event === 'end_transfer')
    expect(results()).toEqual([])
    session.rejoinRoom('new-host')
    session.rejoinRoom('new-host')
    expect(results()).toEqual([['end_transfer', 't1', { status: 'completed' }]])
    expect(received).not.toHaveBeenCalled()
    session.settle({ status: 'completed' })
    session.settle({ status: 'completed' })
    expect(received).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        identity: {
          fileName: 'film.mp4',
          fileSize: 3,
          fileHash: session.view.file.sha256,
        },
      }),
    )
    expect(end).toHaveBeenCalledOnce()
  })

  it('最后分片损坏且通道已关闭，不能用收齐的字节数或迟到的完成回执代替校验', async () => {
    vi.useFakeTimers()
    const { session, peer, socket, received, end } = await startReceiver()
    selectReceiver(peer)
    peer.channel.onmessage?.({ data: Uint8Array.of(49, 50).buffer })
    peer.channel.onmessage?.({ data: Uint8Array.of(99).buffer })
    peer.channel.onclose?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(socket.emit).toHaveBeenCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({
        status: 'failed',
        failure: 'integrity',
      }),
    )
    session.settle({ status: 'completed' })
    expect(end).not.toHaveBeenCalled()
    session.settle({
      status: 'failed',
      reason: '校验失败',
      failure: 'integrity',
    })
    expect(session.view.phase).toBe('failed')
    expect(received).not.toHaveBeenCalled()
    expect(end).toHaveBeenCalledOnce()
  })

  it('接收不足时中断，不能交给播放器', async () => {
    const { session, socket, received, peer } = await startReceiver()
    selectReceiver(peer)
    peer.channel.onmessage?.({ data: new ArrayBuffer(1) })
    await vi.waitFor(() => expect(peer.channel.send).toHaveBeenCalledOnce())
    peer.channel.onclose?.()
    expect(socket.emit).toHaveBeenCalledWith(
      'end_transfer',
      't1',
      expect.objectContaining({ status: 'failed' }),
    )
    session.settle({ status: 'failed', reason: '通道中断' })
    expect(session.view.phase).toBe('failed')
    expect(received).not.toHaveBeenCalled()
  })
})

describe('P1-07 目标文件提交与房间确认', () => {
  beforeEach(() => vi.stubGlobal('RTCPeerConnection', Peer))
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  it.each(['关闭选择窗口', '存储拒绝创建'])(
    '%s 时邀请已经到期，不重新显示可以接受的邀请',
    async action => {
      vi.useFakeTimers()
      const { session, socket } = setup('receive')
      session.waitForAcceptance()
      const clock = vi.spyOn(performance, 'now')
      function denied() {
        clock.mockReturnValue(120_000)
        throw new DOMException('denied', 'NotAllowedError')
      }
      vi.stubGlobal('showSaveFilePicker', async () => {
        if (action === '关闭选择窗口') return denied()
        return { createWritable: denied }
      })
      try {
        await session.accept(true)
        expect(session.view.phase).toBe('settling')
        expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
          'end_transfer',
          't1',
          expect.objectContaining({ failure: 'timeout', step: 'preparing' }),
        )
      } finally {
        clock.mockRestore()
        session.settle({ status: 'failed', reason: '邀请过期' })
      }
    },
  )
  it.each(['AbortError', 'NotAllowedError', '无法创建文件'])(
    '选择保存位置遇到 %s 后保留邀请，可改用普通接收且不重复接受',
    async name => {
      const { session, socket } = setup('receive')
      vi.stubGlobal('showSaveFilePicker', async () => {
        if (name === '无法创建文件')
          return {
            createWritable: async () => {
              throw new DOMException('Denied', 'NotAllowedError')
            },
          }
        throw new DOMException('picker failed', name)
      })
      await session.accept(true)
      expect(session.view.phase).toBe('invited')
      if (name === 'AbortError') expect(session.view.reason).toBeUndefined()
      else if (name === '无法创建文件')
        expect(session.view.reason).toMatch(/保存位置.*权限/)
      else expect(session.view.reason).toContain(name)
      expect(socket.emit).not.toHaveBeenCalled()
      await Promise.all([session.accept(), session.accept()])
      expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
        'accept_transfer',
        't1',
      )
      expect(session.view.reason).toBeUndefined()
      session.settle({ status: 'cancelled' })
    },
  )
  it.each([
    ['QuotaExceededError', 'quota'],
    ['SecurityError', 'storage'],
  ])(
    '大文件暂存失败且无法选保存位置，%s 按准备阶段上报，不能接受邀请',
    async (name, failure) => {
      const { session, socket } = setup('receive')
      session.view.file.size = MEMORY_TRANSFER_LIMIT + 1
      vi.stubGlobal('showSaveFilePicker', undefined)
      vi.stubGlobal('navigator', {})
      vi.stubGlobal('indexedDB', {
        open() {
          throw new DOMException('unavailable', name)
        },
      })
      await session.accept()
      await session.accept()
      expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
        'end_transfer',
        't1',
        expect.objectContaining({
          status: 'failed',
          failure,
          step: 'preparing',
          reason: expect.stringContaining(name),
        }),
      )
      expect(session.view.phase).toBe('settling')
      session.settle({ status: 'failed', reason: '暂存失败' })
    },
  )

  it('浏览器不支持暂存但能选择保存位置，保留邀请并且不误报空间不足', async () => {
    const { session, socket } = setup('receive')
    session.view.file.size = MEMORY_TRANSFER_LIMIT + 1
    vi.stubGlobal('showSaveFilePicker', vi.fn())
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('indexedDB', undefined)
    await session.accept()
    expect(session.view.phase).toBe('invited')
    expect(session.view.reason).toContain('选择保存位置并接收')
    expect(session.view.reason).not.toContain('空间不足')
    expect(window.showSaveFilePicker).not.toHaveBeenCalled()
    expect(socket.emit).not.toHaveBeenCalled()
    session.settle({ status: 'cancelled' })
  })

  it('浏览器暂存试写时配额不足，支持指定文件的接收者可直接改选位置', async () => {
    const { session, socket } = setup('receive')
    session.view.file.size = MEMORY_TRANSFER_LIMIT + 1
    vi.stubGlobal('navigator', {
      locks: {},
      storage: {
        getDirectory: async () => {
          throw new DOMException('Full', 'QuotaExceededError')
        },
      },
    })
    const abort = vi.fn(async () => {})
    vi.stubGlobal('showSaveFilePicker', async () => ({
      createWritable: async () => ({
        write: vi.fn(),
        truncate: vi.fn(),
        abort,
      }),
    }))
    await session.accept()
    expect(session.view.phase).toBe('invited')
    expect(session.view.reason).toContain('选择保存位置并接收')
    expect(socket.emit).not.toHaveBeenCalled()
    await session.accept(true)
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith('accept_transfer', 't1')
    expect(session.view.reason).toBeUndefined()
    session.settle({ status: 'cancelled' })
    await vi.waitFor(() => expect(abort).toHaveBeenCalledOnce())
  })
  it.each(['选择文件', '打开写入器'])(
    '%s期间换片，迟到的结果不能接受邀请或提交文件',
    async stage => {
      const { session, socket, received, end } = setup('receive')
      let resume!: () => void
      const gate = new Promise<void>(resolve => {
        resume = resolve
      })
      const writer = {
        write: vi.fn(),
        truncate: vi.fn(),
        close: vi.fn(),
        abort: vi.fn(async () => {}),
      }
      const createWritable = vi.fn(async () => {
        await gate
        return writer
      })
      vi.stubGlobal('showSaveFilePicker', async () => {
        if (stage === '选择文件') await gate
        return { createWritable }
      })
      const accepting = session.accept(true)
      if (stage === '打开写入器')
        await vi.waitFor(() => expect(createWritable).toHaveBeenCalledOnce())
      expect(session.view.phase).toBe('preparing')
      session.settle({ status: 'cancelled' })
      resume()
      await accepting

      if (stage === '选择文件') expect(createWritable).not.toHaveBeenCalled()
      else expect(writer.abort).toHaveBeenCalledOnce()
      expect(writer.close).not.toHaveBeenCalled()
      expect(socket.emit).not.toHaveBeenCalled()
      expect(received).not.toHaveBeenCalled()
      expect(session.view.phase).toBe('cancelled')
      expect(end).toHaveBeenCalledOnce()
    },
  )
  it.each(['中途写入', '最后一次写入', '文件关闭'])(
    '%s满 60 秒才返回且计时器未调度，不能续期或报完成，只保留已提交的设备文件',
    async stage => {
      vi.useFakeTimers()
      let resume!: () => void
      const gate = new Promise<void>(resolve => {
        resume = resolve
      })
      const write = vi.fn(async (chunk: ArrayBuffer) => {
        if (chunk.byteLength > 1 && stage !== '文件关闭') await gate
      })
      const close = vi.fn(async () => {
        if (stage === '文件关闭') await gate
      })
      const abort = vi.fn(async () => {})
      vi.stubGlobal('showSaveFilePicker', async () => ({
        getFile: async () => new File(['123'], 'chosen.mp4'),
        createWritable: async () => ({
          write,
          truncate: vi.fn(),
          close,
          abort,
        }),
      }))
      const { session, socket, peer, received, end } = await startReceiver(true)
      selectReceiver(peer)
      const data =
        stage === '中途写入' ? Uint8Array.of(49, 50) : Uint8Array.of(49, 50, 51)
      peer.channel.onmessage?.({ data: data.buffer })
      await vi.advanceTimersByTimeAsync(0)
      expect(write).toHaveBeenCalledTimes(2)
      expect(close).toHaveBeenCalledTimes(stage === '文件关闭' ? 1 : 0)
      const clock = vi
        .spyOn(performance, 'now')
        .mockReturnValue(performance.now() + 60000)
      try {
        resume()
        await vi.advanceTimersByTimeAsync(0)
      } finally {
        clock.mockRestore()
      }
      const results = socket.emit.mock.calls.filter(
        ([name]) => name === 'end_transfer',
      )
      expect(results).toEqual([
        [
          'end_transfer',
          't1',
          expect.objectContaining({ status: 'failed', failure: 'timeout' }),
        ],
      ])
      expect(peer.channel.send).not.toHaveBeenCalled()
      session.settle(results[0]![2])
      await vi.advanceTimersByTimeAsync(0)
      expect(received).not.toHaveBeenCalled()
      expect(end).toHaveBeenCalledOnce()
      expect(close).toHaveBeenCalledTimes(stage === '文件关闭' ? 1 : 0)
      expect(abort).toHaveBeenCalledTimes(stage === '文件关闭' ? 0 : 1)
      expect(session.view.phase).toBe(stage === '文件关闭' ? 'saved' : 'failed')
    },
  )

  it('目标文件关闭后回读字节不足，房间确认失败时不能提示本机已保存', async () => {
    const close = vi.fn()
    vi.stubGlobal('showSaveFilePicker', async () => ({
      createWritable: async () => ({
        write: vi.fn(),
        truncate: vi.fn(),
        close,
      }),
      getFile: async () => new File(['12'], 'chosen.mp4'),
    }))
    const { session, socket, peer, received } = await startReceiver(true)
    selectReceiver(peer)
    socket.emit.mockClear()
    peer.channel.onmessage?.({ data: Uint8Array.of(49, 50, 51).buffer })
    await vi.waitFor(() => expect(session.view.phase).toBe('settling'))
    expect(close).toHaveBeenCalledOnce()
    const endings = socket.emit.mock.calls.filter(
      ([event]) => event === 'end_transfer',
    )
    expect(endings).toEqual([
      [
        'end_transfer',
        't1',
        expect.objectContaining({
          status: 'failed',
          failure: 'storage',
          reason: expect.stringContaining('写入不完整'),
        }),
      ],
    ])
    const call = endings[0]
    assert.isDefined(call)
    session.settle(call[2])
    expect(session.view.phase).toBe('failed')
    expect(session.view.reason).toContain('写入不完整')
    expect(received).not.toHaveBeenCalled()
  })
  it.each(['写入时', '关闭过程中', '关闭后', '超时', '超时回调延迟', '已确认'])(
    '%s 只结算一次，不要覆盖已保存文件',
    async stage => {
      const { session, socket, received, end } = setup('receive')
      let unblock!: () => void
      const gate = new Promise<void>(resolve => {
        unblock = resolve
      })
      const close = vi.fn(async () => {
        if (stage === '关闭过程中') await gate
      })
      const abort = vi.fn(async () => {})
      const write = vi.fn(async (chunk: ArrayBuffer) => {
        if (stage === '写入时' && chunk.byteLength > 1) await gate
      })
      const getFile = vi.fn(async () => new File(['123'], 'chosen.mp4'))
      vi.stubGlobal('showSaveFilePicker', async () => ({
        getFile,
        createWritable: async () => ({
          write,
          truncate: vi.fn(),
          close,
          abort,
        }),
      }))
      await session.accept(true)
      session.queue()
      session.startReceiving()
      const peer = Peer.last
      selectReceiver(peer)
      if (stage === '超时') vi.useFakeTimers()
      peer.channel.onmessage?.({ data: Uint8Array.of(49, 50, 51).buffer })
      if (stage === '写入时')
        await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2))
      else if (stage === '关闭过程中')
        await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
      else await vi.waitFor(() => expect(session.view.phase).toBe('settling'))
      if (stage === '超时') vi.advanceTimersByTime(8_000)
      else if (stage === '超时回调延迟') {
        const clock = vi
          .spyOn(performance, 'now')
          .mockReturnValue(performance.now() + 8_000)
        try {
          session.settle({ status: 'completed' })
        } finally {
          clock.mockRestore()
        }
      } else if (stage === '已确认') session.settle({ status: 'completed' })
      else {
        socket.connected = false
        session.settle({ status: 'failed', reason: '断线，请重试' })
      }
      session.settle({ status: 'completed' })
      unblock()
      await vi.waitFor(() => expect(end).toHaveBeenCalledOnce())
      expect(received).toHaveBeenCalledTimes(stage === '已确认' ? 1 : 0)
      if (stage === '写入时') {
        await vi.waitFor(() => expect(abort).toHaveBeenCalledOnce())
        expect(close).not.toHaveBeenCalled()
        expect(session.view.phase).toBe('failed')
      } else {
        expect(close).toHaveBeenCalledOnce()
        expect(abort).not.toHaveBeenCalled()
        if (stage === '已确认') expect(session.view.phase).toBe('completed')
        else {
          expect(session.view.phase).toBe('saved')
          expect(session.view.reason).toContain('房间未确认')
          expect(session.view.reason).toContain('自行打开')
        }
      }
    },
  )
  it('迟到排队、接收端提前完成与重复终态不能跳过校验', async () => {
    const { session, received, end } = setup('receive')
    session.queue()
    expect(session.view.phase).toBe('invited')
    session.settle({ status: 'completed' })
    expect(end).not.toHaveBeenCalled()
    await session.accept()
    session.queue()
    session.startReceiving()
    session.queue()
    expect(session.view.phase).toBe('connecting')
    session.settle({ status: 'cancelled' })
    session.settle({ status: 'completed' })
    expect(end).toHaveBeenCalledOnce()
    expect(received).not.toHaveBeenCalled()
  })
})
