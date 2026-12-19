import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TransferPhase, TransferView } from '../TransferSession'
import { needsScreen, TransferWakeLock } from '../transferWakeLock'

class Sentinel extends EventTarget {
  released = false
  revoke() {
    this.released = true
    this.dispatchEvent(new Event('release'))
  }
  release = vi.fn(async () => this.revoke())
}

function setup(request?: () => Promise<Sentinel>) {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.stubGlobal('navigator', request ? { wakeLock: { request } } : {})
  let views: TransferView[] = []
  const screen = new TransferWakeLock(wakeLock => {
    views = views.map(view =>
      needsScreen(view) ? { ...view, wakeLock } : view,
    )
  })
  function update(id: string, phase: TransferPhase, recovery?: 'ice' | 'room') {
    const view: TransferView = {
      id,
      direction: id === 'a' ? 'send' : 'receive',
      file: { name: 'test', size: 1, type: '', sha256: '' },
      revision: 1,
      phase,
      recovery,
      bytes: 0,
    }
    const status = screen.update(view, views)
    if (status) view.wakeLock = status
    views = [...views.filter(item => item.id !== id), view]
  }
  return {
    update,
    status: (id: string) => views.find(item => item.id === id)?.wakeLock,
    hide(value: boolean) {
      hidden.mockReturnValue(value)
      document.dispatchEvent(new Event('visibilitychange'))
    },
    dispose: () => screen.dispose(),
  }
}

const flush = () => vi.advanceTimersByTimeAsync(0)
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('首路开始才申请，双路共用，逐路结束保留当时结果，最后一路校验前释放', async () => {
  const lock = new Sentinel()
  const request = vi.fn(async () => lock)
  const { update, status } = setup(request)
  for (const phase of ['invited', 'preparing', 'queued', 'connecting'] as const)
    update('a', phase)
  await flush()
  expect(request).not.toHaveBeenCalled()
  update('a', 'transferring')
  update('b', 'transferring')
  expect(status('b')).toBe('申请中')
  await flush()
  expect(request).toHaveBeenCalledExactlyOnceWith('screen')
  expect(status('a')).toBe('已生效')
  expect(status('b')).toBe('已生效')
  update('a', 'cancelled')
  await flush()
  expect(status('a')).toBe('传输期间曾生效')
  expect(lock.release).not.toHaveBeenCalled()
  update('b', 'confirming')
  await flush()
  expect(lock.release).toHaveBeenCalledOnce()
  update('b', 'completed')
  expect(status('b')).toBe('传输期间曾生效')
  expect(request).toHaveBeenCalledOnce()
})

it('后台与房间重入等待期间不申请，重返前台只请求一次，离房后不再监听', async () => {
  const first = new Sentinel()
  const second = new Sentinel()
  const request = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
  const { update, hide, status, dispose } = setup(request)
  hide(true)
  update('b', 'transferring')
  expect(status('b')).toBe('页面在后台')
  update('b', 'transferring', 'room')
  hide(false)
  await flush()
  expect(request).not.toHaveBeenCalled()
  expect(status('b')).toBe('等待传输恢复')
  update('b', 'transferring')
  await flush()
  expect(status('b')).toBe('已生效')
  hide(true)
  await flush()
  expect(first.release).toHaveBeenCalledOnce()
  expect(status('b')).toBe('页面在后台')
  hide(false)
  hide(false)
  update('b', 'transferring')
  await flush()
  expect(request).toHaveBeenCalledTimes(2)
  expect(status('b')).toBe('已生效')
  dispose()
  hide(true)
  hide(false)
  await flush()
  expect(second.release).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledTimes(2)
})

it.each(['系统未允许', '浏览器不支持', '系统已释放'])(
  '%s只记诊断，进度、第二路或重复通知不会触发循环申请',
  async reason => {
    const lock = new Sentinel()
    const request = vi.fn(async () => {
      if (reason === '系统未允许') throw new Error('denied')
      return lock
    })
    const { update, hide, status } = setup(
      reason === '浏览器不支持' ? undefined : request,
    )
    update('a', 'transferring')
    await flush()
    if (reason === '系统已释放') lock.revoke()
    expect(status('a')).toBe(reason)
    hide(false)
    update('b', 'transferring')
    update('a', 'transferring')
    await flush()
    expect(status('b')).toBe(reason)
    expect(request).toHaveBeenCalledTimes(reason === '浏览器不支持' ? 0 : 1)
    update('a', 'failed')
    update('b', 'completed')
    await flush()
    expect(lock.release).not.toHaveBeenCalled()
    expect(status('a')).toBe(reason)
    expect(status('b')).toBe(reason)
  },
)

it('取消后申请才成功，先释放旧锁，再满足另一笔接收，迟到的系统事件不覆盖新结果', async () => {
  let grant!: (lock: Sentinel) => void
  const old = new Sentinel()
  const current = new Sentinel()
  const request = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          grant = resolve
        }),
    )
    .mockResolvedValueOnce(current)
  const { update, status } = setup(request)
  update('a', 'transferring')
  await flush()
  update('a', 'cancelled')
  update('b', 'transferring')
  await flush()
  expect(request).toHaveBeenCalledOnce()
  expect(status('a')).toBe('申请未完成')
  grant(old)
  await flush()
  expect(old.release).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledTimes(2)
  expect(status('b')).toBe('已生效')
  expect(status('a')).toBe('申请未完成')
  update('b', 'transferring', 'ice')
  await flush()
  expect(current.release).toHaveBeenCalledOnce()
  expect(status('b')).toBe('等待传输恢复')
})
