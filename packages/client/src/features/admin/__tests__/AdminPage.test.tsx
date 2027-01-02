import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { defaultSettings } from '@local-party/shared/admin'
import AdminPage from '../AdminPage'
import { board, room, transfer } from './mockData'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function openAdmin(fetch: typeof globalThis.fetch, search: string) {
  vi.stubGlobal('fetch', fetch)
  render(
    <MemoryRouter initialEntries={['/admin?' + search]}>
      <AdminPage />
    </MemoryRouter>,
  )
}

it('关房确认期间自动刷新发现只读或断网，保留房间但禁止提交，恢复后重新检查', async () => {
  vi.useFakeTimers()
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(board))
    .mockResolvedValueOnce(Response.json({ ...board, writable: false }))
    .mockResolvedValueOnce(Response.json(board))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json(board))
  openAdmin(fetch, 'selected=' + room.sessionId)
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  await advance(0)
  fireEvent.click(screen.getByRole('button', { name: '强制关房' }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: '关房原因 请选择原因' }))
  fireEvent.click(screen.getByRole('option', { name: '应成员请求' }))
  const confirm = dialog.getByRole('button', { name: '确认关闭' })
  expect(confirm).toBeEnabled()
  for (const disabled of [true, false, true, false]) {
    // The modal blocks clicks on the dashboard. Let its normal polling run.
    await advance(5000)
    expect(confirm).toBeInTheDocument()
    if (disabled) {
      expect(confirm).toBeDisabled()
      fireEvent.click(confirm)
    } else expect(confirm).toBeEnabled()
  }
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(
    Array(5).fill('/api/admin/live'),
  )
})

it('同房号的新场次不能替换已选旧场，按场次进入历史记录才展示旧场关房结果', async () => {
  const next = { ...room, sessionId: 'b'.repeat(20) }
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ ...board, rooms: [next] }))
    .mockResolvedValueOnce(
      Response.json({
        rows: [],
        selected: null,
        events: [],
        tasks: [],
        more: false,
        moreTasks: false,
        moreEvents: false,
        operations: [
          {
            sessionId: room.sessionId,
            operation: 'c'.repeat(32),
            at: 1000,
            result: 'unknown',
            reason: 'support',
            people: 1,
            tasks: 0,
          },
        ],
      }),
    )
  openAdmin(fetch, 'selected=' + room.sessionId)
  const history = await screen.findByRole('button', { name: '查看记录' })
  expect(screen.queryByRole('button', { name: '强制关房' })).toBeNull()
  fireEvent.click(history)
  expect(await screen.findByText(/结果未确认/)).toBeVisible()
  expect(fetch.mock.calls[1]?.[0]).toBe(
    '/api/admin/history?selected=' + room.sessionId,
  )
  expect(screen.getByText(room.sessionId)).toBeVisible()
})

it('从匹配任务返回全部分享时保留场次和事件页，从最新分享重新读取', async () => {
  const id = 'b'.repeat(20)
  const page = {
    rows: [],
    selected: { ...room, ended: 2000, reason: 'empty' },
    tasks: [
      {
        taskId: id,
        started: 1000,
        updated: 2000,
        sender: 'A',
        receiver: 'B',
        status: 'completed',
        transferLogRef: null,
      },
    ],
    events: [],
    more: false,
    moreTasks: false,
    moreEvents: false,
    operations: [],
  }
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ ...page, taskMatch: true }))
    .mockResolvedValueOnce(Response.json(page))
  openAdmin(
    fetch,
    'view=history&query=' +
      id +
      '&selected=' +
      room.sessionId +
      '&taskOffset=50&eventOffset=200',
  )
  fireEvent.click(await screen.findByRole('button', { name: '查看全部分享' }))
  expect(await screen.findByRole('heading', { name: '影片分享' })).toBeVisible()
  expect(fetch.mock.lastCall?.[0]).toBe(
    '/api/admin/history?selected=' + room.sessionId + '&eventOffset=200',
  )
})

it('粘贴同时含场次和任务的诊断时按任务查历史，清掉上次的详情和分页', async () => {
  const page = {
    rows: [],
    selected: null,
    events: [],
    tasks: [],
    more: false,
    moreTasks: false,
    moreEvents: false,
    operations: [],
  }
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () => Response.json(page))
  openAdmin(
    fetch,
    'view=history&selected=' +
      room.sessionId +
      '&offset=50&taskOffset=50&eventOffset=200',
  )
  const field = await screen.findByLabelText('搜索历史房间')
  const id = 'B'.repeat(20)
  fireEvent.paste(field, {
    clipboardData: {
      getData: () =>
        '场次编号 ' + room.sessionId + '\n任务编号 ' + id + '\n接收异常',
    },
  })
  expect(field).toHaveValue(id.toLowerCase())
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '查询' }))
  })
  expect(fetch.mock.calls[1]?.[0]).toBe(
    '/api/admin/history?query=' + id.toLowerCase() + '&summaryOnly=1',
  )
  expect(screen.queryByRole('button', { name: '上一页' })).toBeNull()
})

async function confirmBeforeBack() {
  const other = {
    ...room,
    sessionId: 'b'.repeat(20),
    code: 'FGHIJ',
    name: '另一个放映室',
  }
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({ ...board, rooms: [room, other] }),
  )
  vi.stubGlobal('fetch', fetch)
  const router = createMemoryRouter(
    [{ path: '/admin', element: <AdminPage /> }],
    {
      initialEntries: [other, room].map(r => '/admin?selected=' + r.sessionId),
    },
  )
  render(<RouterProvider router={router} />)
  fireEvent.click(await screen.findByRole('button', { name: '强制关房' }))
  fireEvent.click(screen.getByRole('button', { name: '关房原因 请选择原因' }))
  fireEvent.click(screen.getByRole('option', { name: '应成员请求' }))
  const confirm = screen.getByRole('button', { name: '确认关闭' })
  expect(confirm).toBeEnabled()
  return { confirm, fetch, router, other }
}

it('关房确认中浏览器后退到成员和任务相同的另一场，必须重新选择原因', async () => {
  const { fetch, router, other } = await confirmBeforeBack()
  await act(async () => {
    await router.navigate(-1)
  })
  expect(screen.getByRole('heading', { name: other.name })).toBeVisible()
  expect(screen.queryByRole('button', { name: '确认关闭' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '强制关房' }))
  expect(screen.getByRole('button', { name: '确认关闭' })).toBeDisabled()
  expect(fetch).toHaveBeenCalledOnce()
})

it.each(['回执', '查证'])(
  '关房后浏览器已退到另一场，迟到的%s不能让管理员跳回旧场',
  async source => {
    const { confirm, fetch, router, other } = await confirmBeforeBack()
    let reply!: (response: Response) => void
    if (source === '查证') fetch.mockRejectedValueOnce(new TypeError('offline'))
    fetch.mockReturnValueOnce(
      new Promise(resolve => {
        reply = resolve
      }),
    )
    await act(async () => {
      fireEvent.click(confirm)
    })
    expect(fetch.mock.lastCall?.[0]).toMatch(
      source === '查证' ? /operations\// : /\/close$/,
    )
    await act(async () => {
      await router.navigate(-1)
    })
    const selected = screen.getByRole('heading', { name: other.name })
    await act(async () => reply(Response.json({ result: 'closed' })))
    expect(selected).toBeVisible()
    expect(router.state.location.search).toBe('?selected=' + other.sessionId)
    expect(
      fetch.mock.calls.filter(([, init]) => init?.method === 'POST'),
    ).toHaveLength(1)
  },
)

it('非安全上下文遇到登录要求只提示安全入口，不收集口令', async () => {
  vi.stubGlobal('isSecureContext', false)
  const fetch = vi.fn(async () => new Response(null, { status: 401 }))
  openAdmin(fetch, '')
  expect(await screen.findByRole('alert')).toHaveTextContent('HTTPS')
  expect(screen.queryByLabelText('管理口令')).toBeNull()
  expect(fetch).toHaveBeenCalledOnce()
})

it('登录遇到限流或断网会清空口令，重试回到原场次，退出后不留房间信息', async () => {
  vi.stubGlobal('isSecureContext', true)
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { 'Retry-After': '61' } }),
    )
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json(board))
    .mockResolvedValueOnce(Response.json({}))
  openAdmin(fetch, 'selected=' + room.sessionId)
  const input = await screen.findByLabelText('管理口令')
  const submit = async () => {
    fireEvent.change(input, { target: { value: 'test password' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '登录' }))
    })
  }
  for (const message of ['2 分钟后重试', '无法连接管理服务']) {
    await submit()
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(input).toHaveValue('')
    expect(screen.queryByText(room.name)).toBeNull()
  }
  await submit()
  expect(fetch.mock.calls[3]).toMatchObject([
    '/api/admin/login',
    {
      method: 'POST',
      cache: 'no-store',
      headers: { 'X-Local-Party': 'admin' },
      body: JSON.stringify({ password: 'test password' }),
    },
  ])
  expect(screen.getByRole('heading', { name: room.name })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '退出' }))
  expect(await screen.findByLabelText('管理口令')).toHaveValue('')
  expect(screen.queryByText(room.name)).toBeNull()
  expect(fetch.mock.lastCall?.[0]).toBe('/api/admin/logout')
})

it('实时条件只筛选列表，切换片源清掉旧关房入口，等待回收不计入活跃房间', async () => {
  const online = {
    ...room,
    sessionId: 'b'.repeat(20),
    name: '远程专场',
    code: 'FGHIJ',
    playback: { source: 'youtube', estimated: false },
    members: [{ ...room.members[0], name: '小明' }],
    attention: true,
    missing: true,
    tasks: [transfer],
  }
  const empty = {
    ...room,
    sessionId: 'c'.repeat(20),
    name: '空房',
    stage: 'empty',
    online: 0,
    members: [],
  }
  const fetch = vi.fn(async () =>
    Response.json({ ...board, rooms: [room, online, empty] }),
  )
  openAdmin(fetch, '')
  const input = await screen.findByLabelText('搜索实时房间')
  const filter = (value: string) =>
    fireEvent.change(input, { target: { value } })
  expect(screen.getByText('等待回收 · 1')).toBeVisible()
  expect(screen.getByText('活跃房间').nextElementSibling).toHaveTextContent('2')
  expect(screen.getByText('P2P 任务').nextElementSibling).toHaveTextContent('1')
  filter('  fghij ')
  expect(screen.getByText(online.name)).toBeVisible()
  expect(screen.queryByText(room.name)).toBeNull()
  filter('小明')
  expect(screen.getByText('反馈已过期')).toBeVisible()
  filter('')
  fireEvent.click(screen.getByText(room.name))
  expect(screen.getByRole('button', { name: '强制关房' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: '影片来源 全部来源' }))
  fireEvent.click(screen.getByRole('option', { name: 'YouTube' }))
  expect(screen.getByText(online.name)).toBeVisible()
  expect(screen.queryByText(room.name)).toBeNull()
  expect(screen.queryByText(empty.name)).toBeNull()
  expect(screen.queryByRole('button', { name: '强制关房' })).toBeNull()
  expect(screen.getByText('活跃房间').nextElementSibling).toHaveTextContent('2')
  expect(fetch).toHaveBeenCalledOnce()
})

const history = {
  rows: [],
  selected: null,
  events: [],
  tasks: [],
  more: false,
  moreTasks: false,
  moreEvents: false,
  operations: [],
}

function invite(suffix: string) {
  return new URL(
    import.meta.env.BASE_URL + 'room/abcde' + suffix,
    location.href,
  ).href
}

it('历史粘贴长邀请只提交场次，保留异常筛选，清掉详情和分页', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json(history),
  )
  openAdmin(
    fetch,
    'view=history&problem=failed&offset=50&selected=' + room.sessionId,
  )
  const field = await screen.findByLabelText('搜索历史房间')
  const id = 'b'.repeat(20)
  const link = invite('?session=' + id + '#token=' + 'secret'.repeat(400))
  fireEvent.paste(field, { clipboardData: { getData: () => link } })
  expect(field).toHaveValue(id)
  expect(fetch).toHaveBeenCalledOnce()
  expect(field).toHaveAttribute('maxlength', '2048')
  await act(async () => {
    fireEvent.click(screen.getByText('查询'))
  })
  expect(fetch.mock.lastCall?.[0]).toBe(
    '/api/admin/history?sessionId=' + id + '&problem=failed&summaryOnly=1',
  )
  const current = screen.getByLabelText('搜索历史房间')
  fireEvent.change(current, { target: { value: invite('#token=private') } })
  expect(current).toHaveValue(room.code)
  await act(async () => {
    fireEvent.click(screen.getByText('查询'))
  })
  expect(fetch.mock.lastCall?.[0]).toBe(
    '/api/admin/history?query=ABCDE&problem=failed&summaryOnly=1',
  )
})

it('实时粘贴旧邀请不匹配同号新房或同名房间，转查历史仍限定原场次', async () => {
  const id = 'b'.repeat(20)
  const fetch = vi.fn<typeof globalThis.fetch>(async url =>
    Response.json(
      String(url).includes('history?')
        ? history
        : { ...board, rooms: [{ ...room, name: id }] },
    ),
  )
  openAdmin(fetch, '')
  const field = await screen.findByLabelText('搜索实时房间')
  fireEvent.change(field, {
    target: { value: invite('?session=' + room.sessionId) },
  })
  expect(field).toHaveValue(room.sessionId)
  expect(field).toHaveAttribute('placeholder', '房号、房间名、昵称或邀请链接')
  expect(await screen.findByText(id)).toBeVisible()
  fireEvent.paste(field, {
    clipboardData: {
      getData: () => invite('?session=' + id + '#token=secret'),
    },
  })
  expect(field).toHaveValue(id)
  expect(screen.queryByText(id)).toBeNull()
  expect(fetch.mock.lastCall?.[0]).toBe('/api/admin/live?number=' + id)
  fireEvent.click(await screen.findByText('按此编号查房间记录'))
  expect(await screen.findByLabelText('搜索历史房间')).toHaveValue(id)
  expect(fetch.mock.lastCall?.[0]).toBe(
    '/api/admin/history?sessionId=' + id + '&summaryOnly=1',
  )
})

it('外站邀请和残缺的场次不能提交原链接或退回房号，改搜昵称后可继续查', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json(history),
  )
  openAdmin(fetch, 'view=history')
  const field = await screen.findByLabelText('搜索历史房间')
  for (const value of [
    invite('?session=bad#token=private'),
    invite('?session='),
    invite('?session=' + room.sessionId).replace(
      location.origin,
      'https://example.invalid',
    ),
  ]) {
    fireEvent.change(field, { target: { value } })
    expect(screen.getByRole('alert')).toHaveTextContent('本站邀请链接')
    fireEvent.click(screen.getByText('查询'))
    expect(fetch).toHaveBeenCalledOnce()
  }
  fireEvent.change(field, { target: { value: '小明' } })
  await act(async () => {
    fireEvent.click(screen.getByText('查询'))
  })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fetch.mock.lastCall?.[0]).toBe(
    '/api/admin/history?query=' + encodeURIComponent('小明') + '&summaryOnly=1',
  )
})

it('按旧分享编号找回最近列表之外的失败任务，换编号时迟到的空结果不能覆盖新查询', async () => {
  const reference = 'd'.repeat(12)
  const recent = { ...transfer, status: 'failed', transferLogRef: reference }
  let late!: (response: Response) => void
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(board))
    .mockReturnValueOnce(
      new Promise(resolve => {
        late = resolve
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ ...board, rooms: [{ ...room, recentTasks: [recent] }] }),
    )
  openAdmin(fetch, '')
  const input = await screen.findByLabelText('搜索实时房间')
  fireEvent.change(input, { target: { value: 'a'.repeat(12) } })
  fireEvent.change(input, {
    target: { value: '分享日志编号 ' + reference.toUpperCase() },
  })
  expect(await screen.findByText(/最近分享失败/)).toHaveTextContent(
    recent.receiverName!,
  )
  expect(fetch.mock.lastCall?.[0]).toBe('/api/admin/live?number=' + reference)
  expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
  await act(async () => late(Response.json({ ...board, rooms: [] })))
  expect(screen.getByText(room.name)).toBeVisible()
  expect(screen.queryByText('按此编号查房间记录')).toBeNull()
})

it('已回收的房间仍可从实时编号查到未确认的关房操作，直达原操作详情', async () => {
  const id = 'b'.repeat(20)
  const operation = {
    sessionId: id,
    operation: 'e'.repeat(32),
    at: 1000,
    result: 'unknown',
    reason: 'support',
    people: 2,
    tasks: 1,
  }
  const fetch = vi.fn<typeof globalThis.fetch>(async url =>
    Response.json(
      String(url).includes('history?')
        ? { ...history, operations: [operation] }
        : board,
    ),
  )
  openAdmin(fetch, '')
  const input = await screen.findByLabelText('搜索实时房间')
  await act(async () => {
    fireEvent.change(input, { target: { value: '场次编号 ' + id } })
  })
  fireEvent.click(screen.getByText('按此编号查房间记录'))
  fireEvent.click(await screen.findByText('仅有关房操作 · ' + id))
  expect(await screen.findByText(/结果未确认/)).toBeVisible()
  expect(screen.getByText('操作编号 ' + operation.operation)).toBeVisible()
  expect(fetch.mock.calls.slice(-2).map(([url]) => url)).toEqual([
    '/api/admin/history?query=' + id + '&summaryOnly=1',
    '/api/admin/history?query=' + id + '&selected=' + id,
  ])
})

it('历史查询只在提交时生效，翻页保留筛选并清掉所选场次，重置回到完整列表', async () => {
  const row = {
    ...room,
    roomName: '故障场次',
    roomCode: room.code,
    ended: null,
    reason: 'interrupted',
    sources: ['file'],
    selections: 1,
    total: 3,
    completed: 2,
    loadFailures: 2,
    loadRecovered: 1,
    sourceFailures: 4,
    problems: ['sourceFailed'],
  }
  const fetch = vi.fn<typeof globalThis.fetch>(async url => {
    const query = new URL(String(url), 'https://localhost').searchParams
    const match = query.has('problem') && query.get('offset') !== '50'
    return Response.json({
      ...history,
      rows: match ? [row] : [],
      more: match,
      selected: query.has('selected') ? row : null,
    })
  })
  openAdmin(fetch, 'view=history')
  const input = await screen.findByLabelText('搜索历史房间')
  fireEvent.change(input, { target: { value: ' ABCDE ' } })
  fireEvent.click(screen.getByRole('button', { name: '异常类型 全部异常类型' }))
  fireEvent.click(screen.getByRole('option', { name: '片源请求失败' }))
  expect(fetch).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByText('查询'))
  const record = await screen.findByRole('button', { name: /故障场次/ })
  expect(record).toHaveTextContent('实际结束时间未知')
  expect(record).toHaveTextContent(
    '分享完成 2/3 · 首帧恢复 1/2 次 · 片源请求失败 4 次',
  )
  fireEvent.click(record)
  expect(
    await screen.findByRole('heading', { name: /场次记录 · 故障场次/ }),
  ).toBeVisible()
  fireEvent.click(screen.getByText('下一页'))
  expect(await screen.findByText('未找到已结束的场次')).toBeVisible()
  expect(screen.queryByText(/场次记录 ·/)).toBeNull()
  expect(screen.getByText('下一页')).toBeDisabled()
  expect(fetch.mock.lastCall?.[0]).toBe(
    '/api/admin/history?query=ABCDE&problem=sourceFailed&offset=50&summaryOnly=1',
  )
  fireEvent.click(screen.getByText('上一页'))
  expect(await screen.findByRole('button', { name: /故障场次/ })).toBeVisible()
  fireEvent.click(screen.getByText('重置'))
  expect(await screen.findByText('未找到已结束的场次')).toBeVisible()
  expect(screen.getByLabelText('搜索历史房间')).toHaveValue('')
  expect(fetch.mock.lastCall?.[0]).toBe('/api/admin/history?summaryOnly=1')
})

it('同一场次的分享和事件分别翻页，事件页为空时仍可返回，不丢掉分享位置', async () => {
  const taskId = 'b'.repeat(20)
  const fetch = vi.fn<typeof globalThis.fetch>(async input => {
    const params = new URL(String(input), 'https://localhost').searchParams
    const olderTask = params.get('taskOffset') === '50'
    const emptyEvents = params.get('eventOffset') === '200'
    return Response.json({
      ...history,
      selected: { ...room, ended: 2000, reason: 'empty' },
      tasks: [
        {
          ...transfer,
          status: 'completed',
          taskId: olderTask ? taskId : transfer.taskId,
        },
      ],
      events: emptyEvents
        ? []
        : [{ at: 1000, kind: 'joined', member: 'A', memberName: '到场成员' }],
      moreTasks: !olderTask,
      moreEvents: !emptyEvents,
    })
  })
  const selected = 'selected=' + room.sessionId
  openAdmin(fetch, 'view=history&' + selected)
  fireEvent.click(await screen.findByText('较早分享'))
  expect(await screen.findByText(taskId)).toBeVisible()
  expect(screen.getByText('较早分享')).toBeDisabled()
  expect(screen.getByText(/到场成员/)).toBeVisible()

  fireEvent.click(screen.getByText('较早事件'))
  await waitFor(() => expect(screen.getByText('较新事件')).toBeEnabled())
  expect(screen.queryByText(/到场成员/)).toBeNull()
  expect(screen.getByText(taskId)).toBeVisible()
  const url = new URL(String(fetch.mock.lastCall?.[0]), 'https://localhost')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    selected: room.sessionId,
    eventOffset: '200',
    taskOffset: '50',
  })

  fireEvent.click(screen.getByText('较新事件'))
  expect(await screen.findByText(/到场成员/)).toBeVisible()
  expect(screen.getByText(taskId)).toBeVisible()
  fireEvent.click(screen.getByText('较新分享'))
  expect(await screen.findByText(transfer.taskId)).toBeVisible()
  expect(fetch.mock.lastCall?.[0]).toBe('/api/admin/history?' + selected)
})

it('系统设置保留未填完或无效的原文，只有范围内的十进制整数才能保存', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      Response.json({ revision: 1, values: defaultSettings }),
    )
  openAdmin(fetch, 'view=settings')
  const form = await screen.findByRole('form', { name: '房间与邀请' })
  const input = within(form).getByLabelText('免密邀请有效期')
  const save = within(form).getByRole('button', { name: '保存' })
  for (const value of ['', ' ', '0', '-1', '1.5', '1e2', '0x10', '1441']) {
    fireEvent.change(input, { target: { value } })
    expect(input).toHaveValue(value)
    expect(input).toHaveAccessibleDescription(/1–1440/)
    expect(save).toBeDisabled()
    fireEvent.submit(form)
  }
  expect(fetch).toHaveBeenCalledTimes(1)
  for (const value of ['1', '1440']) {
    fireEvent.change(input, { target: { value } })
    expect(within(form).queryByRole('alert')).toBeNull()
    expect(save).toBeEnabled()
  }
})

it('系统设置不轮询，校验关联时长，分组保存不覆盖另一组草稿，恢复默认需再保存', async () => {
  vi.useFakeTimers()
  const changed = { ...defaultSettings, inviteMinutes: 7 }
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      Response.json({ revision: 4, values: defaultSettings }),
    )
    .mockResolvedValueOnce(Response.json({ revision: 5, values: changed }))
    .mockResolvedValueOnce(
      Response.json({ revision: 6, values: { ...changed, banIpMinutes: 0 } }),
    )
  openAdmin(fetch, 'view=settings')
  await act(async () => vi.advanceTimersByTimeAsync(12000))
  expect(fetch).toHaveBeenCalledTimes(1)
  const room = within(screen.getByRole('form', { name: '房间与邀请' }))
  const risk = within(screen.getByRole('form', { name: '安全与风控' }))
  const field = (name: string) => screen.getByRole('textbox', { name })
  const change = (name: string, value: string) =>
    fireEvent.change(field(name), { target: { value } })
  const save = room.getByRole('button', { name: '保存' })
  change('房主离线保护', '301')
  expect(save).toBeDisabled()
  expect(room.getByRole('alert')).toHaveTextContent('不能超过')
  change('房主离线保护', '60')
  change('免密邀请有效期', '7')
  change('移除后同 IP 禁入', '0')
  await act(async () => {
    fireEvent.click(save)
  })
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
    revision: 4,
    values: changed,
  })
  expect(field('移除后同 IP 禁入')).toHaveValue('0')
  await act(async () => {
    fireEvent.click(risk.getByRole('button', { name: '保存' }))
  })
  expect(JSON.parse(String(fetch.mock.calls[2]?.[1]?.body))).toEqual({
    revision: 5,
    values: { ...changed, banIpMinutes: 0 },
  })
  fireEvent.click(room.getByRole('button', { name: '恢复默认值' }))
  expect(field('免密邀请有效期')).toHaveValue('3')
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(save).toBeEnabled()
})

it('版本冲突时不覆盖他人修改，重新读取后登录过期清除设置', async () => {
  vi.stubGlobal('isSecureContext', true)
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      Response.json({ revision: 1, values: defaultSettings }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(
      Response.json({
        revision: 2,
        values: { ...defaultSettings, inviteMinutes: 10 },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
  openAdmin(fetch, 'view=settings')
  async function submit() {
    const form = within(await screen.findByRole('form', { name: '房间与邀请' }))
    fireEvent.change(form.getByLabelText('免密邀请有效期'), {
      target: { value: '6' },
    })
    fireEvent.click(form.getByRole('button', { name: '保存' }))
  }
  await submit()
  fireEvent.click(
    await screen.findByRole('button', { name: '放弃修改并重新读取' }),
  )
  await waitFor(() =>
    expect(screen.getByLabelText('免密邀请有效期')).toHaveValue('10'),
  )
  await submit()
  expect(await screen.findByLabelText('管理口令')).toBeVisible()
  expect(screen.queryByLabelText('免密邀请有效期')).toBeNull()
})
