import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import type { LiveRoom } from '@local-party/shared/admin'
import { HistoryDetails, RoomDetails } from '../Details'

const room: LiveRoom = {
  sessionId: 'a'.repeat(20),
  roomLogRef: null,
  code: 'ABCDE',
  name: '放映室',
  started: 1000,
  lastActive: 1000,
  ended: null,
  reason: null,
  peak: 1,
  together: null,
  gap: 0,
  stage: 'playing',
  playback: { source: 'file', position: 15, rate: 1, estimated: false },
  online: 1,
  members: [
    {
      name: '房主甲',
      alias: 'A',
      confirmed: true,
      host: true,
      ready: true,
      mode: 'host',
      playing: true,
      stale: false,
    },
  ],
  impact: '[["A"],[]]',
  tasks: [],
  events: [],
  attention: false,
  missing: false,
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function openConfirmation() {
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  const done = vi.fn()
  const refresh = vi.fn()
  const view = (current: LiveRoom) => (
    <RoomDetails
      room={current}
      at={1000}
      disabled={false}
      done={done}
      refresh={refresh}
    />
  )
  const { rerender } = render(view(room))
  fireEvent.click(screen.getByRole('button', { name: '强制关房' }))
  fireEvent.click(screen.getByRole('button', { name: '关房原因 请选择原因' }))
  fireEvent.click(screen.getByRole('option', { name: '应成员请求' }))
  const confirm = screen.getByRole('button', { name: '确认关闭' })
  return {
    fetch,
    done,
    refresh,
    confirm,
    update: (current: LiveRoom) => rerender(view(current)),
  }
}

it('管理员确认期间更换了成员，即使人数不变也不能提交原确认', () => {
  const { confirm, fetch, update } = openConfirmation()
  update({
    ...room,
    impact: '[["B"],[]]',
    members: room.members.map(m => ({ ...m, alias: 'B', name: '房主乙' })),
  })
  expect(confirm).toBeDisabled()
  fireEvent.click(confirm)
  expect(fetch).not.toHaveBeenCalled()
})

it.each(['pending', 'unknown', 'offline'])(
  '关房回执丢失，查证结果为 %s 时只允许查看记录，不再发送关房请求',
  async result => {
    const { confirm, fetch, done, refresh } = openConfirmation()
    fetch.mockRejectedValueOnce(new TypeError('offline'))
    if (result === 'offline')
      fetch.mockRejectedValueOnce(new TypeError('offline'))
    else fetch.mockResolvedValueOnce(Response.json({ result }))
    fireEvent.click(confirm)
    const history = await screen.findByRole('button', { name: '查看记录' })
    expect(screen.queryByRole('button', { name: '确认关闭' })).toBeNull()
    expect(done).not.toHaveBeenCalled()
    expect(refresh).toHaveBeenCalledOnce()
    fireEvent.click(history)
    expect(done).toHaveBeenCalledWith(room.sessionId)
    const operation = JSON.parse(
      String(fetch.mock.calls[0]?.[1]?.body),
    ).operation
    expect(operation).toMatch(/^[a-f0-9]{32}$/)
    expect(fetch.mock.calls.map(([url, init]) => [init?.method, url])).toEqual([
      ['POST', '/api/admin/close'],
      ['GET', '/api/admin/operations/' + operation],
    ])
  },
)

it('房主缺报时只展示最后进度，不把进度当作实时播放或缓冲故障', () => {
  render(
    <RoomDetails
      room={{
        ...room,
        missing: true,
        members: room.members.map(m => ({ ...m, stale: true })),
      }}
      at={10000}
      disabled={false}
      done={vi.fn()}
      refresh={vi.fn()}
    />,
  )
  expect(screen.getByText(/最后进度/)).toBeVisible()
  expect(screen.getByText(/未收到预期反馈/)).toBeVisible()
  expect(screen.queryByText(/房主缓冲|房主进度/)).toBeNull()
})

it('场次详情到期后仍可按操作号核对未确认的关房结果', () => {
  const operation = 'b'.repeat(32)
  render(
    <MemoryRouter>
      <HistoryDetails
        loading={false}
        page={{
          rows: [],
          selected: null,
          events: [],
          tasks: [],
          more: false,
          moreEvents: false,
          moreTasks: false,
          operations: [
            {
              operation,
              sessionId: room.sessionId,
              at: 1000,
              result: 'unknown',
              reason: 'support',
              people: 1,
              tasks: 0,
            },
          ],
        }}
      />
    </MemoryRouter>,
  )
  expect(screen.getByText(room.sessionId)).toBeVisible()
  expect(screen.getByText(/结果未确认/)).toBeVisible()
  expect(screen.getByText('操作编号 ' + operation)).toBeVisible()
})
