import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import type { LiveMember, LiveRoom } from '@local-party/shared/admin'
import { HistoryDetails, RoomDetails } from '../Details'
import { attention, condition, presence, readiness, stage } from '../labels'

const host: LiveMember = {
  name: '房主甲',
  alias: 'A',
  confirmed: true,
  host: true,
  ready: true,
  mode: 'host',
  playing: true,
  stale: false,
}
const guest: LiveMember = {
  ...host,
  name: '乙',
  alias: 'B',
  host: false,
  mode: 'following',
  playing: false,
}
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
  members: [host],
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

it('关房返回冲突时要求重新确认，不按回执丢失去轮询操作', async () => {
  const { confirm, fetch, done, refresh } = openConfirmation()
  fetch.mockResolvedValueOnce(new Response(null, { status: 409 }))
  await act(async () => {
    fireEvent.click(confirm)
  })
  expect(screen.getByRole('alert')).toHaveTextContent('成员或任务已变化')
  expect(fetch).toHaveBeenCalledOnce()
  expect(refresh).toHaveBeenCalledOnce()
  expect(done).not.toHaveBeenCalled()
})

it('关房返回服务端错误，按原操作号查到已关闭就结束，不重发关房', async () => {
  const { confirm, fetch, done } = openConfirmation()
  fetch
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ result: 'closed' }))
  await act(async () => {
    fireEvent.click(confirm)
  })
  const operation = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).operation
  expect(fetch.mock.calls.map(([url, init]) => [init?.method, url])).toEqual([
    ['POST', '/api/admin/close'],
    ['GET', '/api/admin/operations/' + operation],
  ])
  expect(done).toHaveBeenCalledExactlyOnceWith(room.sessionId)
})

it.each([
  ['refreshing', '房主正在恢复', '正在换址'],
  ['decoding', '房主正在恢复', '等待新地址首帧'],
  ['retry', '房主播放失败', '等待手动重试'],
] as const)(
  '房主播放失败后进入 %s，房间概况和成员诊断按恢复阶段显示',
  (recovery, summary, detail) => {
    const recovering: LiveMember = {
      ...host,
      issue: 'playError',
      recovery,
      ready: false,
      playing: false,
    }
    const current: LiveRoom = {
      ...room,
      stage: 'waiting',
      members: [recovering],
      playback: { source: 'bilibili', estimated: false },
    }
    expect(stage(current)).toBe(summary)
    expect(condition(recovering, current)).toBe(detail)
    expect(attention(current)).toEqual(['房主甲 · ' + detail])
  },
)

it('区分成员等待房主和本机故障，未确认的席位不计入可播放人数', () => {
  const pending = {
    ...guest,
    name: '丙',
    alias: 'C',
    confirmed: false,
    ready: false,
    mode: 'unmatched' as const,
  }
  const waiting: LiveRoom = {
    ...room,
    stage: 'waiting',
    online: 2,
    members: [{ ...host, issue: 'buffering', playing: false }, guest, pending],
  }
  expect(stage(waiting)).toBe('房主缓冲')
  expect(condition(guest, waiting)).toBe('等待房主')
  expect(condition({ ...guest, issue: 'blocked' }, waiting)).toBe('播放受限')
  expect(condition(pending, waiting)).toBe('等待入房确认')
  expect(attention(waiting)).toEqual(['房主甲 · 本机缓冲'])
  expect(presence(waiting)).toBe('2 人在线 · 1 人确认中')
  expect(readiness(waiting)).toBe('2/2 匹配')
})

it('在线片首帧未就绪与跟随暂停分开显示，换片失败不抹掉当前播放状态', () => {
  const loading: LiveMember = { ...guest, mode: 'unmatched', ready: false }
  const current: LiveRoom = {
    ...room,
    online: 2,
    members: [host, loading],
    playback: { source: 'youtube', estimated: false },
    attempt: {
      source: 'bilibili',
      phase: 'resolve',
      at: 1000,
      result: 'timeout',
    },
  }
  expect(attention(current)).toEqual(['换片未成功 · 取址失败'])
  expect(stage(current)).toBe('播放中')
  expect(readiness(current)).toBe('1/2 就绪')
  const paused = { ...current, stage: 'paused' as const }
  expect(condition(loading, paused)).toBe('等待首帧')
  expect(condition(guest, paused)).toBe('跟随暂停')
})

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
