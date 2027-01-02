import { deferred } from '@/__tests__/utils/deferred'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import {
  findLiveTask,
  matchesLiveRoom,
  type LiveMember,
  type LiveRoom,
} from '@local-party/shared/admin'
import { guest, host, platform, room, transfer } from './mockData'
import {
  Guidance,
  PlatformSummary,
  PlaybackHistory,
  PlaybackPanel,
} from '../PlaybackQuality'
import { TransferEvidence } from '../TransferEvidence'
import { HistoryDetails, RoomDetails } from '../Details'
import { attention, condition, presence, readiness, stage } from '../labels'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('单场反复识别失败与另两场偶发取址失败不能叠加告警，同阶段跨场失败达到阈值才提醒', () => {
  const summary = (failed: number) => (
    <PlatformSummary
      rooms={[]}
      platform={{
        ...platform,
        requests: [
          { phase: 'identify', total: 6, failed: 4, affected: 1 },
          { phase: 'resolve', total: 5, failed, affected: 2 },
        ],
      }}
    />
  )
  const { rerender } = render(summary(2))
  expect(screen.queryByText(/多场请求失败/)).toBeNull()
  rerender(summary(3))
  expect(screen.getByText(/多场请求失败/)).toBeVisible()
})

it('平台统计区分手动重试、自动恢复和反复失败，等待新地址出帧不计入待重试', () => {
  const retry: LiveMember = {
    ...guest,
    ready: false,
    issue: 'playError',
    recovery: 'retry',
  }
  const decoding: LiveMember = { ...retry, alias: 'C', recovery: 'decoding' }
  const current: LiveRoom = {
    ...room,
    playback: { source: 'bilibili', estimated: false },
    members: [host, retry, decoding],
  }
  const { container } = render(
    <PlatformSummary
      rooms={[current]}
      platform={{
        ...platform,
        affectedMembers: 3,
        repeatedMembers: 2,
        recoveries: 4,
        automaticRecoveries: 3,
        meanRecoveryMs: 1250,
        requests: [{ phase: 'refresh', total: 0, failed: 0, affected: 0 }],
      }}
    />,
  )
  expect(screen.getByText(/1 人待重试/)).toBeVisible()
  expect(screen.getByText(/2 人反复加载失败/)).toBeVisible()
  expect(container).toHaveTextContent('暂无样本')
  expect(container).toHaveTextContent(
    '首帧恢复 4 次（自动 3 次） · 上报后平均用时 1.3 秒',
  )
})

it('换片超时仍展示原片进度、预估时长和取址耗时，重试成功后清除失败提示', () => {
  const current: LiveRoom = {
    ...room,
    playback: {
      source: 'bilibili',
      part: 2,
      position: 15,
      duration: 60,
      rate: 1.5,
      estimated: true,
      identifyMs: 23,
      resolveMs: 1200,
    },
  }
  const { container, rerender } = render(
    <PlaybackPanel
      room={{
        ...current,
        attempt: {
          source: 'bilibili',
          phase: 'resolve',
          at: 1000,
          elapsed: 12000,
          result: 'timeout',
        },
      }}
    />,
  )
  expect(container).toHaveTextContent('00:15 / 约 01:00')
  expect(screen.getByRole('progressbar')).toHaveAttribute('value', '25')
  expect(container).toHaveTextContent('成功 · 1.2 秒')
  expect(container).toHaveTextContent('取址失败 · 平台请求超时')
  expect(container).toHaveTextContent('当前影片未更换')
  rerender(<PlaybackPanel room={current} />)
  expect(container).not.toHaveTextContent('平台请求超时')
})

it('历史分开显示取址、首帧恢复和已确认缓冲，缺报不补算恢复', () => {
  const { container } = render(
    <PlaybackHistory
      summary={{
        selections: 4,
        recentSources: ['file', 'bilibili'],
        requests: [{ phase: 'refresh', total: 4, failed: 1 }],
        loadFailures: 3,
        loadRecovered: 2,
        automaticRecoveries: 1,
        manualRetries: 2,
        meanRecoveryMs: 2500,
        affected: 2,
        buffering: 3,
        bufferRecovered: 1,
        bufferMs: 63000,
      }}
    />,
  )
  expect(container).toHaveTextContent('换址 4 次 · 成功 3 次 · 失败 1 次')
  expect(container).toHaveTextContent('首帧恢复 2 次（自动 1 次）')
  expect(container).toHaveTextContent('上报后平均用时 2.5 秒 · 手动重试 2 次')
  expect(container).toHaveTextContent(
    '缓冲 3 次 · 已恢复 1 次 · 已确认的成员缓冲时间合计 1 分 3 秒',
  )
})

it('哔哩哔哩房主缓冲时，仍在跟随的成员不计入等待人数', () => {
  const held: LiveMember = { ...guest, alias: 'C', mode: 'waiting' }
  const waiting: LiveRoom = {
    ...room,
    stage: 'waiting',
    online: 3,
    playback: { source: 'bilibili', estimated: false },
    members: [{ ...host, issue: 'buffering', playing: false }, guest, held],
  }
  const { container } = render(<Guidance room={waiting} at={5000} />)
  expect(container).toHaveTextContent('1 人等待中')
  expect(condition(guest, waiting)).toBe('跟随房主')
  expect(condition(held, waiting)).toBe('等待中')
})

it('接收端写完仍需等待房间确认，中断和完成不能继续显示正在校验', () => {
  const task = {
    taskId: 'c'.repeat(20),
    sender: 'A',
    receiver: 'B',
    started: 1,
    updated: 2,
    step: 'confirming',
    status: 'confirming',
    failure: null,
    side: 'receiver',
    diagnosis: { arrivedAt: 2 },
  } as const
  const { rerender } = render(<TransferEvidence task={task} now={3} />)
  expect(screen.getByText(/正在校验或保存/)).toBeVisible()
  const committed = {
    ...task,
    diagnosis: { ...task.diagnosis, committedAt: 4 },
  }
  rerender(<TransferEvidence task={committed} now={5} />)
  expect(screen.getByText(/等待房间确认/)).toBeVisible()
  expect(screen.queryByText(/房间已确认传输完成/)).toBeNull()
  const interrupted = {
    ...committed,
    diagnosis: { ...committed.diagnosis, interrupted: true },
  }
  rerender(<TransferEvidence task={interrupted} now={6} />)
  expect(screen.getByText(/等待原页面恢复/)).toBeVisible()
  rerender(
    <TransferEvidence task={{ ...interrupted, status: 'completed' }} now={7} />,
  )
  expect(screen.getByText(/房间已确认传输完成/)).toBeVisible()
  expect(screen.queryByText(/等待原页面恢复|正在校验或保存/)).toBeNull()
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

it('关房请求未返回时重复点击和取消都不发起第二笔关房，成功回执只跳一次历史', async () => {
  const { confirm, fetch, done, refresh } = openConfirmation()
  const { promise, resolve: complete } = deferred<Response>()
  fetch.mockReturnValueOnce(promise)
  fireEvent.click(confirm)
  expect(confirm).toBeDisabled()
  fireEvent.click(confirm)
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(screen.getByRole('button', { name: '正在关闭…' })).toBeDisabled()
  expect(fetch).toHaveBeenCalledOnce()
  expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body))).toMatchObject({
    sessionId: room.sessionId,
    impact: room.impact,
  })
  await act(async () => complete(Response.json({ result: 'closed' })))
  expect(done).toHaveBeenCalledExactlyOnceWith(room.sessionId)
  expect(refresh).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledOnce()
})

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

it.each(['直接冲突', '丢失回执后查到冲突'])(
  '关房%s时旧确认失效，重新选择原因使用新的操作号',
  async source => {
    const { confirm, fetch, done, refresh } = openConfirmation()
    if (source === '直接冲突')
      fetch.mockResolvedValueOnce(new Response(null, { status: 409 }))
    else
      fetch
        .mockRejectedValueOnce(new TypeError('offline'))
        .mockResolvedValueOnce(Response.json({ result: 'changed' }))
    await act(async () => {
      fireEvent.click(confirm)
    })
    expect(screen.getByRole('alert')).toHaveTextContent('成员或任务已变化')
    expect(confirm).toBeDisabled()
    fireEvent.click(confirm)
    expect(fetch).toHaveBeenCalledTimes(source === '直接冲突' ? 1 : 2)
    expect(refresh).toHaveBeenCalledOnce()
    expect(done).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: '强制关房' }))
    const again = screen.getByRole('button', { name: '确认关闭' })
    expect(again).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '关房原因 请选择原因' }))
    fireEvent.click(screen.getByRole('option', { name: '应成员请求' }))
    fetch.mockResolvedValueOnce(Response.json({ result: 'closed' }))
    await act(async () => {
      fireEvent.click(again)
    })
    const ids = fetch.mock.calls
      .filter(([, init]) => init?.method === 'POST')
      .map(([, init]) => JSON.parse(String(init?.body)).operation)
    expect(ids).toHaveLength(2)
    expect(ids[0]).not.toBe(ids[1])
    expect(done).toHaveBeenCalledExactlyOnceWith(room.sessionId)
  },
)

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

function details(view: LiveRoom, number?: string) {
  return (
    <RoomDetails
      room={view}
      at={12000}
      disabled={false}
      done={vi.fn()}
      refresh={vi.fn()}
      number={number}
    />
  )
}
it('旧房间编号只匹配场次，旧分享编号冲突时优先定位活动任务', () => {
  const roomLogRef = 'a'.repeat(12)
  const transferLogRef = 'b'.repeat(12)
  const active = { ...transfer, transferLogRef }
  const recent = {
    ...active,
    taskId: 'e'.repeat(20),
    status: 'completed' as const,
  }
  const view = { ...room, roomLogRef, tasks: [active], recentTasks: [recent] }
  expect(matchesLiveRoom(view, roomLogRef)).toBe(true)
  expect(findLiveTask(view, roomLogRef)).toBeUndefined()
  expect(findLiveTask(view, transferLogRef)).toBe(active)
  expect(findLiveTask(view, recent.taskId)).toBe(recent)
  expect(matchesLiveRoom(view, active.taskId.slice(0, 12))).toBe(false)
})

it('同名双方能从成员跳到同一笔分享，按旧编号匹配也只显示一份，复制受阻可手动取当前任务号', async () => {
  const members = [host, guest].map(user => ({ ...user, name: '同名' }))
  vi.stubGlobal('navigator', {
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
  })
  render(
    details({ ...room, members, tasks: [transfer] }, transfer.transferLogRef!),
  )
  expect(
    screen.getByText('同名（第 1 位加入） → 同名（第 2 位加入）'),
  ).toBeVisible()
  const copy = screen.getByRole('button', { name: '复制任务编号' })
  for (const name of ['发给 同名 · 接收中 25% ↓', '来自 同名 · 接收中 25% ↓']) {
    const link = screen.getByRole('button', { name })
    link.focus()
    fireEvent.click(link)
    expect(document.activeElement).toContainElement(copy)
    expect(document.activeElement).toHaveTextContent('匹配的分享')
  }
  await act(async () => {
    fireEvent.click(copy)
  })
  expect(window.getSelection()?.toString()).toBe(transfer.taskId)
})

it('反馈过期、写入停滞或进入校验时不沿用旧速度，仍显示已写入的进度和真正的失败方', () => {
  const view = (change: Partial<typeof transfer>) =>
    details({ ...room, tasks: [{ ...transfer, ...change }] })
  const { rerender } = render(view({}))
  expect(screen.getByText('1 KB/s')).toBeVisible()
  rerender(view({ stale: true }))
  expect(screen.queryByText('1 KB/s')).toBeNull()
  expect(screen.getByText('反馈已过期')).toBeVisible()
  expect(screen.getByRole('progressbar', { name: '已写入' })).toHaveValue(25)
  rerender(view({ stalled: true, diagnosis: { stalledSince: 2000 } }))
  expect(screen.getByText('传输停滞 · 10 秒无新写入')).toBeVisible()
  expect(screen.queryByText('1 KB/s')).toBeNull()
  rerender(view({ status: 'confirming', step: 'confirming', percent: 100 }))
  expect(screen.getByRole('progressbar')).toHaveValue(100)
  expect(screen.queryByText('1 KB/s')).toBeNull()
  rerender(
    details({
      ...room,
      recentTasks: [
        {
          ...transfer,
          status: 'failed',
          side: 'receiver',
          failure: 'quota',
          diagnosis: { percent: 25 },
        },
      ],
    }),
  )
  expect(screen.getByText('接收端 · 接收中 · 存储空间不足')).toBeVisible()
  expect(screen.queryByText('进行中的分享')).toBeNull()
})

it('成员偏差以房主为基准，清除过期采样时不再显示旧片进度和缓冲时长', () => {
  const { rerender } = render(details(room))
  for (const [offset, label] of [
    [-2, '落后至少 3 秒'],
    [-1, '落后 1 至不足 3 秒'],
    [0, '相差不到 1 秒'],
    [1, '领先 1 至不足 3 秒'],
    [2, '领先至少 3 秒'],
  ] as const) {
    rerender(
      details({
        ...room,
        members: [
          host,
          {
            ...guest,
            sample: { position: 15, sequence: 7, offset },
            buffers: { count: 2, ms: 2500 },
          },
        ],
      }),
    )
    expect(screen.getByText(new RegExp(label))).toHaveTextContent('00:15')
  }
  expect(
    screen.getByText('本片缓冲 2 次 · 已恢复的等待共 2.5 秒'),
  ).toBeVisible()
  rerender(details({ ...room, members: [host, guest] }))
  expect(screen.queryByText(/领先|本片缓冲/)).toBeNull()
})

it('时间线按新到旧还原当时身份和故障，失联后未知的恢复不能计为已恢复等待', () => {
  render(
    details({
      ...room,
      events: [
        {
          member: 'B',
          at: 1000,
          kind: 'renamed',
          memberName: '新名',
          previousName: '旧名',
          outcome: null,
        },
        {
          member: 'B',
          at: 2000,
          kind: 'sourceFailed',
          phase: 'resolve',
          source: 'bilibili',
          result: 'timeout',
          elapsed: 1200,
          outcome: null,
        },
        {
          member: 'B',
          at: 3000,
          kind: 'buffering',
          memberName: '新名',
          outcome: 'unknown',
          elapsed: 9000,
        },
        {
          member: 'B',
          at: 4000,
          kind: 'left',
          departure: 'removed',
          memberName: '新名',
          outcome: null,
        },
      ],
    }),
  )
  const rows = screen.getAllByRole('listitem')
  expect(rows[0]).toHaveTextContent('新名 · 离开房间 · 被房主移出')
  expect(rows[1]).toHaveTextContent('本机缓冲 · 恢复未知')
  expect(rows[1]).not.toHaveTextContent('9 秒')
  expect(rows[2]).toHaveTextContent(
    'B（当时未记录昵称） · 取址失败 · 平台请求超时 · 哔哩哔哩 · 1.2 秒',
  )
  expect(rows[3]).toHaveTextContent('旧名 → 新名 · 改名')
})

it('播放地址恢复各阶段只提示当前动作，缺报优先，首帧恢复后撤下故障', () => {
  const view = (change: Partial<LiveMember>) => (
    <Guidance
      room={{
        ...room,
        playback: { source: 'bilibili', estimated: false },
        members: [host, { ...guest, ...change }],
      }}
      at={12000}
    />
  )
  const failure = {
    ready: false,
    issue: 'playError',
    issueSince: 1000,
  } as const
  const { container, rerender } = render(
    view({ ...failure, recovery: 'refreshing' }),
  )
  expect(container).toHaveTextContent('正在重新获取播放地址')
  rerender(view({ ...failure, recovery: 'decoding' }))
  expect(container).toHaveTextContent('等待这台设备解出首帧')
  expect(container).not.toHaveTextContent('点「重试」')
  rerender(view({ ...failure, recovery: 'retry' }))
  expect(container).toHaveTextContent('点「重试」')
  expect(container).not.toHaveTextContent('等待这台设备解出首帧')
  rerender(view({ ...failure, recovery: 'retry', stale: true }))
  expect(container).toHaveTextContent('请核对连接状态')
  expect(container).not.toHaveTextContent('点「重试」')
  rerender(view({ ready: true }))
  expect(container).toBeEmptyDOMElement()
})

it('本地片房主缓冲，仅统计已确认、可播放且没有独立故障的跟随者', () => {
  const waiting: LiveRoom = {
    ...room,
    stage: 'waiting',
    members: [
      { ...host, playing: false, issue: 'buffering' },
      guest,
      { ...guest, alias: 'C', mode: 'waiting' },
      { ...guest, alias: 'D', mode: 'paused' },
      { ...guest, alias: 'E', issue: 'blocked' },
      { ...guest, alias: 'F', stale: true },
      { ...guest, alias: 'G', ready: false },
      { ...guest, alias: 'H', confirmed: false },
    ],
  }
  const { container } = render(<Guidance room={waiting} at={12000} />)
  expect(container).toHaveTextContent('2 人等待房主')
  expect(container).toHaveTextContent('请该成员手动点播放')
  expect(container).toHaveTextContent('请核对连接状态')
})

it.each([
  ['youtube', 'unsupported', '允许嵌入播放'],
  ['youtube', 'timeout', 'YouTube 配置'],
  ['bilibili', 'unsupported', '支持单段 MP4'],
  ['bilibili', 'part', '核对链接中的分 P 序号'],
] as const)(
  '%s 首次选片失败 %s，提示对应处理方式，不误称已有影片',
  (source, result, tip) => {
    const empty = { ...room }
    delete empty.playback
    const { container } = render(
      <PlaybackPanel
        room={{
          ...empty,
          attempt: { source, phase: 'identify', at: 1000, result },
        }}
      />,
    )
    expect(container).toHaveTextContent('最近选片')
    expect(container).toHaveTextContent(tip)
    expect(container).not.toHaveTextContent('当前影片未更换')
    expect(screen.queryByRole('progressbar')).toBeNull()
  },
)
