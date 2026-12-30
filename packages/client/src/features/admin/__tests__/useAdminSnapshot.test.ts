import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAdminSnapshot } from '../useAdminSnapshot'
import { historyPath, selectSession } from '../historyQuery'

const selected = { sessionId: 'a'.repeat(20) }
const path = historyPath(
  new URLSearchParams({ view: 'history', selected: selected.sessionId }),
)
const url = '/api/admin/' + path
const summary = {
  selected,
  rows: [selected],
  more: false,
  operations: [],
  events: [],
  tasks: [],
}
const detail = {
  ...summary,
  playback: { selections: 1 },
  events: [{ kind: 'media' }],
  tasks: [{ taskId: '123' }],
  moreEvents: true,
}
const load = vi.fn<typeof fetch>()
const tick = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', load)
})
afterEach(() => {
  load.mockReset()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('按本地日期含首尾查询，改选场次只重置详情页码，列表查询不索取明细', () => {
  const params = new URLSearchParams(
    'view=history&from=2026-11-01&to=2026-11-01&problem=failed&offset=50&eventOffset=200&taskOffset=50&summaryOnly=1',
  )
  const next = selectSession(params, selected.sessionId)
  const query = new URLSearchParams(historyPath(next).split('?')[1])
  expect(Object.fromEntries(query)).toEqual({
    from: String(new Date(2026, 10, 1).getTime()),
    to: String(new Date(2026, 10, 2).getTime()),
    problem: 'failed',
    offset: '50',
    selected: selected.sessionId,
  })
  expect(historyPath(selectSession(next, ''))).toContain('summaryOnly=1')
})

it('已结束场次自动刷新只读列表及操作，手动刷新重新读取明细，记录到期后清空', async () => {
  load
    .mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(Response.json({ ...summary, rows: [], more: true }))
    .mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(
      Response.json({ ...summary, selected: null, rows: [] }),
    )
  const { result } = renderHook(() => useAdminSnapshot(path))
  await tick()
  expect(load.mock.calls[0]?.[0]).toBe(url)
  await tick(5000)
  expect(load.mock.calls[1]?.[0]).toBe(url + '&summaryOnly=1')
  expect(result.current.snapshot?.data).toEqual({
    ...detail,
    rows: [],
    more: true,
  })
  act(() => result.current.refresh())
  await tick()
  expect(load.mock.calls[2]?.[0]).toBe(url)
  await tick(5000)
  expect(result.current.snapshot?.data).toEqual({
    ...summary,
    selected: null,
    rows: [],
  })
})

it('待确认关房继续取详情，登录过期立即清除并停止轮询', async () => {
  load
    .mockResolvedValueOnce(
      Response.json({ ...detail, operations: [{ result: 'pending' }] }),
    )
    .mockResolvedValueOnce(
      Response.json({ ...detail, operations: [{ result: 'closed' }] }),
    )
    .mockResolvedValueOnce(new Response('', { status: 401 }))
  const { result } = renderHook(() => useAdminSnapshot(path))
  await tick(10000)
  expect(load.mock.calls.map(call => call[0])).toEqual([
    url,
    url,
    url + '&summaryOnly=1',
  ])
  expect(result.current.login).toBe(true)
  expect(result.current.snapshot).toBeUndefined()
  await tick(15000)
  expect(load).toHaveBeenCalledTimes(3)
})

it('管理页断网时不误报退出成功，重试时会话已过期就清除记录并停止轮询', async () => {
  load
    .mockResolvedValueOnce(Response.json(detail))
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
  const { result } = renderHook(() => useAdminSnapshot(path))
  await tick()
  await act(() => result.current.logout())
  expect(result.current.error).toContain('退出失败')
  expect(result.current.login).toBe(false)
  expect(result.current.snapshot?.data).toEqual(detail)

  await act(() => result.current.logout())
  expect(result.current.login).toBe(true)
  expect(result.current.snapshot).toBeUndefined()
  expect(result.current.error).toBe('')
  await tick(10_000)
  expect(load.mock.calls.map(([url]) => url)).toEqual([
    url,
    '/api/admin/logout',
    '/api/admin/logout',
  ])
})

it('退出时有自动刷新在途，迟到的明细不能重新显示或恢复轮询', async () => {
  let release!: (response: Response) => void
  load
    .mockResolvedValueOnce(Response.json(detail))
    .mockReturnValueOnce(
      new Promise(resolve => {
        release = resolve
      }),
    )
    .mockResolvedValueOnce(Response.json({ ok: true }))
  const { result } = renderHook(() => useAdminSnapshot(path))
  await tick(5000)
  expect(result.current.snapshot?.data).toEqual(detail)
  expect(load).toHaveBeenCalledTimes(2)
  await act(() => result.current.logout())
  release(Response.json(summary))
  await tick(10_000)
  expect(result.current.login).toBe(true)
  expect(result.current.snapshot).toBeUndefined()
  expect(load).toHaveBeenCalledTimes(3)
})

it.each([200, 401])(
  '标签恢复后已切换场次，旧请求迟到的 %i 不能覆盖新详情或让管理员退出',
  async status => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    let release!: (response: Response) => void
    const delayed = new Promise<Response>(resolve => {
      release = resolve
    })
    const other = {
      ...detail,
      selected: { sessionId: 'b'.repeat(20) },
      events: [{ kind: 'admin' }],
    }
    load
      .mockReturnValueOnce(delayed)
      .mockResolvedValueOnce(Response.json(other))
    const { result, rerender } = renderHook(
      (p: string) => useAdminSnapshot(p),
      {
        initialProps: path,
      },
    )
    hidden.mockReturnValue(true)
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(load.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    rerender('history?selected=' + other.selected.sessionId)
    await tick(10000)
    expect(load).toHaveBeenCalledTimes(1)
    hidden.mockReturnValue(false)
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await tick()
    release(Response.json(detail, { status }))
    await tick()
    expect(result.current.login).toBe(false)
    expect(result.current.snapshot?.data).toEqual(other)
  },
)
