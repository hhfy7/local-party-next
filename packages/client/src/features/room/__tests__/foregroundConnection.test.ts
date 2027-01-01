import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { watchForegroundConnection } from '../foregroundConnection'

function setup(connected: boolean, readyState = connected ? 'open' : 'closed') {
  const socket = {
    connected,
    active: true,
    id: connected ? 'first' : undefined,
    io: { engine: { readyState } },
    timeout: vi.fn().mockReturnThis(),
    emit: vi.fn(),
    disconnect: vi.fn(),
    connect: vi.fn(),
  }
  const stop = watchForegroundConnection(
    socket as unknown as Parameters<typeof watchForegroundConnection>[0],
  )
  return { socket, stop }
}

const visible = () => document.dispatchEvent(new Event('visibilitychange'))
const online = () => window.dispatchEvent(new Event('online'))
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('恢复前台和联网合并为一次，跳过退避等待，清理后不再重试', () => {
  const { socket, stop } = setup(false)
  try {
    visible()
    online()
    expect(socket.disconnect).toHaveBeenCalledOnce()
    expect(socket.connect).toHaveBeenCalledOnce()
  } finally {
    stop()
  }
  vi.advanceTimersByTime(5000)
  online()
  expect(socket.connect).toHaveBeenCalledOnce()
})

it('已连接时只探活，健康回包和上一连接迟到的超时都不能中断新连接', () => {
  const { socket, stop } = setup(true)
  try {
    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true }),
    )
    expect(socket.emit).toHaveBeenCalledWith(
      'measure_latency',
      expect.any(Function),
    )
    socket.emit.mock.calls[0]![1](null, Date.now())
    expect(socket.disconnect).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2000)
    visible()
    socket.id = 'second'
    socket.emit.mock.calls[1]![1](new Error())
    expect(socket.disconnect).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2000)
    online()
    socket.emit.mock.calls[2]![1](new Error())
    expect(socket.connect).toHaveBeenCalledOnce()
  } finally {
    stop()
  }
})

it('不打断正常握手，只重启挂起的同一次连接', () => {
  const { socket, stop } = setup(false, 'opening')
  try {
    visible()
    vi.advanceTimersByTime(1000)
    expect(socket.disconnect).not.toHaveBeenCalled()
    socket.io.engine = { readyState: 'opening' }
    vi.advanceTimersByTime(500)
    expect(socket.disconnect).not.toHaveBeenCalled()
    online()
    vi.advanceTimersByTime(1500)
    expect(socket.connect).toHaveBeenCalledOnce()
  } finally {
    stop()
  }
})

it('隐藏、离线、已被服务端断开时不主动重连', () => {
  const { socket, stop } = setup(false)
  try {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    visible()
    online()
    hidden.mockRestore()
    const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    visible()
    network.mockRestore()
    socket.active = false
    online()
    expect(socket.connect).not.toHaveBeenCalled()
  } finally {
    stop()
  }
})

it('普通页面首次显示不抢跑，只有从浏览器缓存恢复时才加速重连', () => {
  const { socket, stop } = setup(false)
  try {
    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: false }),
    )
    expect(socket.connect).not.toHaveBeenCalled()
    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true }),
    )
    expect(socket.connect).toHaveBeenCalledOnce()
  } finally {
    stop()
  }
})

it('等待握手期间已经成功连上，同一传输上的新会话不能被计时器重置', () => {
  const { socket, stop } = setup(false, 'opening')
  try {
    visible()
    vi.advanceTimersByTime(1499)
    socket.io.engine.readyState = 'open'
    socket.connected = true
    socket.id = 'joined'
    vi.advanceTimersByTime(1)
    expect(socket.disconnect).not.toHaveBeenCalled()
    expect(socket.connect).not.toHaveBeenCalled()
  } finally {
    stop()
  }
})

it('握手等待期间又切后台，旧计时器取消，回来后给本轮握手完整宽限期', () => {
  const { socket, stop } = setup(false, 'opening')
  try {
    visible()
    vi.advanceTimersByTime(500)
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    visible()
    hidden.mockRestore()
    visible()
    vi.advanceTimersByTime(1000)
    expect(socket.disconnect).not.toHaveBeenCalled()
    vi.advanceTimersByTime(500)
    expect(socket.connect).toHaveBeenCalledOnce()
  } finally {
    stop()
  }
})

it('第二次探活已成功，即使连接 ID 相同也忽略第一轮的迟到超时', () => {
  const { socket, stop } = setup(true)
  try {
    visible()
    vi.advanceTimersByTime(1200)
    online()
    expect(socket.emit).toHaveBeenCalledTimes(2)
    socket.emit.mock.calls[1]![1](null, Date.now())
    socket.emit.mock.calls[0]![1](new Error('timeout'))
    expect(socket.disconnect).not.toHaveBeenCalled()
  } finally {
    stop()
  }
})

it('握手等待中服务端停止自动重连，不能擅自重新连接', () => {
  const { socket, stop } = setup(false, 'opening')
  try {
    visible()
    socket.active = false
    vi.advanceTimersByTime(1500)
    expect(socket.connect).not.toHaveBeenCalled()
  } finally {
    stop()
  }
})

it('移除监听后探活才超时，不得再重置连接', () => {
  const { socket, stop } = setup(true)
  visible()
  stop()
  socket.emit.mock.calls[0]![1](new Error('timeout'))
  expect(socket.disconnect).not.toHaveBeenCalled()
  expect(socket.connect).not.toHaveBeenCalled()
})

it('一秒内断网又联网，旧探活超时不能踢掉同一连接，新网络仍需探活', () => {
  const { socket, stop } = setup(true)
  try {
    visible()
    const previous = socket.emit.mock.calls[0]![1]
    vi.advanceTimersByTime(200)
    window.dispatchEvent(new Event('offline'))
    vi.advanceTimersByTime(200)
    online()
    previous(new Error('old timeout'))
    expect(socket.disconnect).not.toHaveBeenCalled()
    expect(socket.emit).toHaveBeenCalledTimes(2)
    socket.emit.mock.calls[1]![1](new Error('current timeout'))
    expect(socket.connect).toHaveBeenCalledOnce()
  } finally {
    stop()
  }
})

it('握手中短暂切网，新的网络有完整的 1.5 秒握手时间', () => {
  const { socket, stop } = setup(false, 'opening')
  try {
    visible()
    vi.advanceTimersByTime(400)
    window.dispatchEvent(new Event('offline'))
    vi.advanceTimersByTime(200)
    online()
    vi.advanceTimersByTime(1499)
    expect(socket.disconnect).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(socket.connect).toHaveBeenCalledOnce()
  } finally {
    stop()
  }
})

it('用户回拨系统时间后仍按实际经过的一秒合并唤醒', () => {
  const { socket, stop } = setup(true)
  try {
    visible()
    vi.setSystemTime(Date.now() - 60_000)
    vi.advanceTimersByTime(999)
    online()
    expect(socket.emit).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1)
    online()
    expect(socket.emit).toHaveBeenCalledTimes(2)
  } finally {
    stop()
  }
})
