import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LandingPage } from '@/pages/LandingPage'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import {
  getLastRoom,
  saveLastRoom,
  saveNickname,
  saveRoomSession,
  getRoomSession,
} from '@/utils/storage'
import { RoomNotFoundScreen } from '../StatusScreens'
import { RoomEntry } from '../RoomEntry'
import { useRoomLogic } from '../useRoomLogic'
import { parseRoomLink } from '../roomLink'

const check = vi.fn()
const socket = {
  id: 'current',
  connected: true,
  timeout: vi.fn().mockReturnThis(),
  emit: check,
}
const requestRoom = vi.fn()
const connect = vi.fn()
const cancelRoomRequest = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  check.mockImplementation((_event, _data, ack) =>
    ack(null, { status: 'available', remainingMs: null }),
  )
  useAppStore.setState({
    socket: socket as unknown as AppState['socket'],
    requestRoom,
    connect,
    cancelRoomRequest,
    connected: true,
  })
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(navigator, 'clipboard')
  useAppStore.setState(useAppStore.getInitialState(), true)
  localStorage.clear()
  sessionStorage.clear()
})

function CurrentPath() {
  return <p>{useLocation().pathname}</p>
}
function home() {
  return render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/room/:roomId" element={<CurrentPath />} />
      </Routes>
    </MemoryRouter>,
  )
}
function Invitation() {
  const { handleJoin, inviteStatus, joining, joinError } = useRoomLogic('ROOM1')
  return (
    <RoomEntry
      invitation={{
        roomId: 'ROOM1',
        onJoin: handleJoin,
        inviteStatus,
        pending: joining,
        error: joinError,
      }}
    />
  )
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }))
}

it('离线不展示回房，重连后仅在服务端确认原场次可恢复时展示', () => {
  saveLastRoom('ROOM1')
  saveRoomSession('ROOM1', { instanceId: 'old', resumeToken: 'private' })
  useAppStore.setState({ connected: false })
  home()
  expect(screen.queryByText('ROOM1')).toBeNull()
  expect(check).not.toHaveBeenCalled()
  check.mockImplementationOnce(() => {})
  act(() => useAppStore.setState({ connected: true }))
  expect(screen.queryByText('ROOM1')).toBeNull()
  expect(check).toHaveBeenCalledWith(
    'check_room_resume',
    expect.objectContaining({ roomId: 'ROOM1', instanceId: 'old' }),
    expect.any(Function),
  )
  act(() => {
    check.mock.calls[0]![2](null, { status: 'ended' })
  })
  expect(screen.queryByText('ROOM1')).toBeNull()
  expect(screen.queryByText('原场次已结束')).toBeNull()
  expect(getLastRoom()).toBeNull()
  expect(getRoomSession('ROOM1')?.instanceId).toBe('old')
})

it('核对超时保留记录，旧回包不能删除另一个标签页换入的同号新场次', () => {
  saveLastRoom('ROOM1')
  saveRoomSession('ROOM1', { instanceId: 'old', resumeToken: 'a' })
  check.mockImplementationOnce((_event, _data, ack) =>
    ack(new Error('timeout')),
  )
  home()
  expect(getLastRoom()).toBe('ROOM1')
  expect(screen.queryByText('ROOM1')).toBeNull()
  check.mockImplementationOnce(() => {})
  fireEvent(document, new Event('visibilitychange'))
  saveRoomSession('ROOM1', { instanceId: 'new', resumeToken: 'b' })
  fireEvent(window, new Event('storage'))
  act(() => {
    check.mock.calls[1]![2](null, { status: 'ended' })
  })
  expect(getLastRoom()).toBe('ROOM1')
  expect(screen.getByText('ROOM1')).toBeVisible()
})

it('首页开着时按空房剩余时间撤下入口并重新核对', () => {
  vi.useFakeTimers()
  try {
    saveLastRoom('ROOM1')
    saveRoomSession('ROOM1', { instanceId: 'old', resumeToken: 'a' })
    check.mockImplementationOnce((_event, _data, ack) =>
      ack(null, { status: 'available', remainingMs: 5000 }),
    )
    home()
    expect(screen.getByText('ROOM1')).toBeVisible()
    check.mockImplementationOnce((_event, _data, ack) =>
      ack(null, { status: 'ended' }),
    )
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(screen.queryByText('ROOM1')).toBeNull()
    expect(getLastRoom()).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('首页读取昵称和最近访问，移除入口不撤销具体场次的恢复凭据', () => {
  saveNickname('放映员')
  saveLastRoom('ROOM1')
  const previous = { instanceId: 'instance', resumeToken: 'private' }
  saveRoomSession('ROOM1', previous)
  const view = home()
  expect(screen.getByLabelText('你的昵称')).toHaveValue('放映员')
  click('移除上次房间记录')
  expect(getLastRoom()).toBeNull()
  expect(screen.queryByRole('button', { name: /回到房间/ })).toBeNull()
  expect(getRoomSession('ROOM1')).toEqual(previous)
  view.unmount()
  expect(cancelRoomRequest).toHaveBeenCalledOnce()
})

it('首页点击回到房间只切换路由，交给房间会话处理恢复', async () => {
  saveLastRoom('ROOM1')
  saveRoomSession('ROOM1', { instanceId: 'instance', resumeToken: 'private' })
  home()
  click(/回到房间/)
  expect(await screen.findByText('/room/ROOM1')).toBeVisible()
  expect(requestRoom).not.toHaveBeenCalled()
})

it('创建时校验昵称、密码、中文组合输入，成功后使用服务端返回的房号', async () => {
  home()
  change('你的昵称', '   ')
  click('创建并进入')
  expect(screen.getByLabelText('你的昵称')).toHaveFocus()
  expect(screen.getByRole('alert')).toHaveTextContent('请输入昵称')
  expect(requestRoom).not.toHaveBeenCalled()
  change('你的昵称', ' 放映员 ')
  const name = screen.getByLabelText('你的昵称')
  expect(fireEvent.keyDown(name, { key: 'Enter', isComposing: true })).toBe(
    false,
  )
  click(/房间名和密码/)
  change('房间名称', '私人影院')
  change('房间密码', '12a')
  click('创建并进入')
  expect(screen.getByRole('alert')).toHaveTextContent('4 位数字')
  expect(requestRoom).not.toHaveBeenCalled()
  change('房间密码', 'a12-345')
  click('显示密码')
  expect(screen.getByLabelText('房间密码')).toHaveAttribute('type', 'text')
  expect(screen.getByLabelText('房间密码')).toHaveValue('1234')
  requestRoom.mockResolvedValueOnce({ success: true, roomId: 'ROOM1' })
  click('创建并进入')
  expect(await screen.findByText('/room/ROOM1')).toBeVisible()
  expect(requestRoom).toHaveBeenCalledWith({
    kind: 'create',
    input: { username: '放映员', roomName: '私人影院', password: '1234' },
  })
})

it('手动加入先提示房间号，再提示昵称，补填时保留房间号', () => {
  home()
  click('加入房间')
  click('进入房间')
  const address = screen.getByLabelText('房间号或邀请链接')
  expect(address).toHaveFocus()
  expect(address).toHaveAccessibleDescription(/5 位房间号/)
  change('房间号或邀请链接', 'AB123')
  click('进入房间')
  expect(screen.getByLabelText('你的昵称')).toHaveFocus()
  expect(address).toHaveValue('AB123')
  expect(requestRoom).not.toHaveBeenCalled()
  click('创建房间')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('首次打开邀请只在提交后提示昵称，补填后一次进入', async () => {
  render(
    <MemoryRouter initialEntries={['/room/ROOM1?session=specific']}>
      <Invitation />
    </MemoryRouter>,
  )
  const name = screen.getByLabelText('你的昵称')
  expect(screen.queryByRole('alert')).toBeNull()
  click('进入房间')
  expect(name).toHaveFocus()
  expect(name).toHaveAttribute('aria-invalid', 'true')
  expect(name).toHaveAccessibleDescription('请输入昵称')
  expect(requestRoom).not.toHaveBeenCalled()
  change('你的昵称', '小林')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(name).not.toHaveAttribute('aria-invalid', 'true')
  requestRoom.mockResolvedValueOnce({ success: true, roomId: 'ROOM1' })
  await act(async () => click('进入房间'))
  expect(requestRoom).toHaveBeenCalledExactlyOnceWith({
    kind: 'join',
    input: {
      roomId: 'ROOM1',
      instanceId: 'specific',
      username: '小林',
      password: '',
    },
  })
})

it('只接受本站同部署路径链接，fragment 邀请令牌保持编码且失效可改输密码', async () => {
  home()
  change('你的昵称', '访客')
  click('加入房间')
  change('房间号或邀请链接', 'https://example.org/room/abc12#token=fake')
  click('进入房间')
  expect(screen.getByRole('alert')).toHaveTextContent('本站')
  expect(requestRoom).not.toHaveBeenCalled()
  const link = new URL(
    import.meta.env.BASE_URL + 'room/abc12#token=a%2Bb%3D',
    location.href,
  )
  change('房间号或邀请链接', link.href)
  requestRoom.mockResolvedValueOnce({
    success: false,
    code: 'invalid_invite',
    error: '免密邀请已失效',
  })
  click('进入房间')
  expect(await screen.findByRole('alert')).toHaveTextContent('已失效')
  expect(requestRoom).toHaveBeenCalledWith({
    kind: 'join',
    input: {
      roomId: 'ABC12',
      username: '访客',
      token: 'a+b=',
      password: undefined,
    },
  })
  change('房间密码', '1234')
  requestRoom.mockResolvedValueOnce({ success: true, roomId: 'ABC12' })
  click('进入房间')
  expect(await screen.findByText('/room/ABC12')).toBeVisible()
  expect(requestRoom).toHaveBeenLastCalledWith({
    kind: 'join',
    input: {
      roomId: 'ABC12',
      username: '访客',
      password: '1234',
      token: undefined,
    },
  })
})

it('原场次已结束时回到首页，保留说明且不以相同房号重试', async () => {
  render(
    <MemoryRouter initialEntries={['/room/ROOM1?session=old#token=secret']}>
      <Routes>
        <Route path="/room/:roomId" element={<Invitation />} />
        <Route path="/" element={<LandingPage />} />
      </Routes>
    </MemoryRouter>,
  )
  change('你的昵称', '来宾')
  requestRoom.mockResolvedValueOnce({
    success: false,
    code: 'session_ended',
    error: '本场放映已结束。',
  })
  click('进入房间')
  expect(await screen.findByRole('button', { name: '创建房间' })).toBeVisible()
  expect(screen.getByText('原场次已结束')).toBeVisible()
  expect(screen.getByText('请让朋友重新发送邀请。')).toBeVisible()
  expect(document.body).not.toHaveTextContent('secret')
  expect(requestRoom).toHaveBeenCalledWith({
    kind: 'join',
    input: {
      roomId: 'ROOM1',
      instanceId: 'old',
      username: '来宾',
      token: 'secret',
    },
  })
  change('你的昵称', '保留草稿')
  click('关闭场次结束提示')
  expect(screen.queryByText('原场次已结束')).toBeNull()
  expect(screen.getByRole('button', { name: '创建房间' })).toHaveFocus()
  expect(screen.getByLabelText('你的昵称')).toHaveValue('保留草稿')
  expect(requestRoom).toHaveBeenCalledOnce()
})

it('带场次的普通邀请在加入前给出说明，不提前请求进房', () => {
  render(
    <MemoryRouter initialEntries={['/room/ROOM1?session=specific']}>
      <Invitation />
    </MemoryRouter>,
  )
  expect(screen.getByText('无需注册，先填个昵称')).toBeVisible()
  expect(screen.getByText('进房后可修改')).toBeVisible()
  expect(screen.queryByLabelText('房间密码')).toBeNull()
  click('有房间密码？')
  expect(screen.getByLabelText('房间密码')).toBeVisible()
  expect(screen.queryByText('使用免密邀请')).toBeNull()
  expect(requestRoom).not.toHaveBeenCalled()
})

it('来源额度耗尽只提示稍后加入，重试仍使用原免密邀请', async () => {
  render(
    <MemoryRouter initialEntries={['/room/ROOM1#token=valid']}>
      <Invitation />
    </MemoryRouter>,
  )
  change('你的昵称', '来宾')
  const throttled = {
    success: false,
    code: 'rate_limited',
    error: '入房过于频繁，请在 8 秒后重试',
  }
  requestRoom.mockResolvedValueOnce(throttled).mockResolvedValueOnce(throttled)
  click('进入房间')
  expect(await screen.findByRole('alert')).toHaveTextContent(throttled.error)
  expect(screen.queryByLabelText('房间密码')).toBeNull()
  await act(async () => click('进入房间'))
  expect(requestRoom).toHaveBeenLastCalledWith({
    kind: 'join',
    input: expect.objectContaining({ token: 'valid' }),
  })
})

it.each([
  ['invalid_invite', '免密邀请已失效'],
  ['password_cooldown', '入房尝试过多，请在 60 秒后再输入密码'],
])('邀请页收到 %s 后改用密码，重试不会再发旧令牌', async (code, error) => {
  render(
    <MemoryRouter initialEntries={['/room/ROOM1#token=expired']}>
      <Invitation />
    </MemoryRouter>,
  )
  expect(paste(video)).toBe(true)
  expect(screen.queryByText('粘贴视频链接')).toBeNull()
  change('你的昵称', '来宾')
  requestRoom.mockResolvedValueOnce({ success: false, code, error })
  click('进入房间')
  expect(await screen.findByRole('alert')).toHaveTextContent(error)
  expect(requestRoom).toHaveBeenCalledWith({
    kind: 'join',
    input: {
      username: '来宾',
      roomId: 'ROOM1',
      token: 'expired',
      password: undefined,
    },
  })
  change('房间密码', '8888')
  requestRoom.mockResolvedValueOnce({
    success: false,
    code: 'wrong_password',
    error: '密码错误',
  })
  await act(async () => click('进入房间'))
  expect(screen.getByRole('alert')).toHaveTextContent('密码错误')
  expect(screen.getByLabelText('房间密码')).toHaveValue('8888')
  expect(requestRoom).toHaveBeenLastCalledWith({
    kind: 'join',
    input: {
      username: '来宾',
      roomId: 'ROOM1',
      token: undefined,
      password: '8888',
    },
  })
})

it('只认五位房号或同源邀请，不从 URL 查询参数读取凭据', () => {
  expect(parseRoomLink(' aa123 ')).toEqual({ roomId: 'AA123' })
  expect(parseRoomLink('xx')).toBeNull()
  const code = new URL(
    import.meta.env.BASE_URL + 'room/abc12?token=sensitive',
    location.href,
  )
  expect(parseRoomLink(code.href)).toEqual({
    roomId: 'ABC12',
    token: undefined,
  })
  code.username = 'other'
  expect(parseRoomLink(code.href)).toBeNull()
})

it('日月开关同时切换配色与风景，保留昵称，只保存主题', () => {
  const { container } = home()
  change('你的昵称', '本地')
  const toggle = screen.getByRole('switch', { name: '夜场模式' })
  expect(screen.queryByRole('button', { name: '外观' })).toBeNull()
  const art = container.querySelector('.screening-art')
  for (const [theme, scene] of [
    ['dark', 'night'],
    ['light', 'day'],
  ] as const) {
    fireEvent.click(toggle)
    expect(document.documentElement.dataset.theme).toBe(theme)
    expect(art).toHaveAttribute('data-scene', scene)
    expect(localStorage.getItem('lp_theme')).toBe(theme)
    expect(sessionStorage.getItem('lp_lobby_scene')).toBeNull()
  }
  expect(screen.getByLabelText('你的昵称')).toHaveValue('本地')
})

const video = 'https://www.bilibili.com/video/BV1PnnK61E6r/?p=2'
const paste = (text: string, target: HTMLElement = document.body) =>
  fireEvent.paste(target, { clipboardData: { getData: () => text } })

function quickHome() {
  const start = vi.fn()
  saveNickname('放映员')
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<RoomEntry onQuickStart={start} />} />
        <Route path="/room/:roomId" element={<CurrentPath />} />
      </Routes>
    </MemoryRouter>,
  )
  return start
}

function pasteButton(label = '粘贴视频链接') {
  fireEvent.click(screen.getAllByRole('button', { name: label })[0]!)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => {
    resolve = done
  })
  return { promise, resolve }
}

function clipboard() {
  const readText = vi.fn<() => Promise<string>>()
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { readText },
  })
  return readText
}

it('预览仅发送规范链接，换片和移除后忽略旧回复，坏图不阻塞建房', async () => {
  const first = deferred<unknown>()
  const last = deferred<unknown>()
  const result = (title: string) => ({
    success: true,
    summary: {
      title,
      coverUrl: 'https://i0.hdslb.com/cover.jpg',
      multiPart: true,
      part: { label: 'P2 · 第二集', durationSeconds: 32 },
    },
  })
  const emitWithAck = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(result('新影片'))
    .mockReturnValueOnce(last.promise)
  const socket = {
    connected: true,
    timeout: vi.fn().mockReturnThis(),
    emitWithAck,
  }
  useAppStore.setState({ socket: socket as unknown as AppState['socket'] })
  quickHome()
  vi.useFakeTimers()
  const lookup = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
  try {
    paste('【分享】https://b23.tv/sample1?share=private')
    await lookup()
    expect(emitWithAck).toHaveBeenCalledExactlyOnceWith(
      'preview_video',
      'https://b23.tv/sample1',
    )
    paste(video + '&spm_id_from=private')
    await lookup()
    expect(emitWithAck).toHaveBeenLastCalledWith('preview_video', video)
    await act(async () => first.resolve(result('旧影片')))
    const preview = screen.getByRole('group', { name: '影片预览' })
    expect(preview).toHaveTextContent('新影片')
    expect(preview).toHaveTextContent('P2 · 第二集')
    fireEvent.error(preview.querySelector('img')!)
    expect(preview.querySelector('img')).toBeNull()
    expect(screen.getByRole('button', { name: '创建并放入影片' })).toBeEnabled()
    paste('https://b23.tv/sample2')
    expect(preview).not.toHaveTextContent('新影片')
    await lookup()
    click('移除')
    await act(async () => last.resolve(result('迟到')))
    expect(screen.queryByRole('group', { name: '影片预览' })).toBeNull()
    expect(requestRoom).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('直接粘贴立即取预览，优先于迟到的点击读取，建房只在本地交接预览', async () => {
  const late = deferred<string>()
  clipboard().mockReturnValueOnce(late.promise)
  const summary = {
    videoId: 'BV1PnnK61E6r',
    title: '一部影片',
    multiPart: true,
    part: { id: 'p2', label: 'P2 · 第二集', durationSeconds: 32 },
  }
  const socket = {
    connected: true,
    timeout: vi.fn().mockReturnThis(),
    emitWithAck: vi.fn().mockResolvedValue({ success: true, summary }),
  }
  useAppStore.setState({ socket: socket as unknown as AppState['socket'] })
  const start = quickHome()
  vi.useFakeTimers()
  try {
    pasteButton()
    paste(video)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(socket.emitWithAck).toHaveBeenCalledExactlyOnceWith(
      'preview_video',
      video,
    )
    await act(async () => late.resolve('https://youtu.be/M7lc1UVf-VE'))
    expect(screen.getByText('一部影片')).toBeVisible()
    const reply = { success: true, roomId: 'ROOM1' }
    requestRoom.mockResolvedValueOnce(reply)
    await act(async () => click('创建并放入影片'))
    expect(requestRoom).toHaveBeenCalledExactlyOnceWith({
      kind: 'create',
      input: { username: '放映员', roomName: '', password: '' },
    })
    expect(start).toHaveBeenCalledExactlyOnceWith(
      { kind: 'online', url: video, summary },
      reply,
    )
  } finally {
    vi.useRealTimers()
  }
})

it('全局粘贴只接管支持的单条链接，保留分 P，创建成功前不交出候选', async () => {
  const start = quickHome()
  click(/房间名和密码/)
  change('房间名称', '晚场')
  change('房间密码', '1234')
  for (const label of ['你的昵称', '房间名称', '房间密码'])
    expect(paste(video, screen.getByLabelText(label))).toBe(true)
  click('入房后会自动上报什么？')
  expect(paste(video)).toBe(true)
  click('关闭')
  for (const text of ['聊天', 'https://example.org', video + ' ' + video])
    expect(paste(text)).toBe(true)
  expect(screen.getByText('创建并进入')).toBeVisible()
  expect(paste('【分享-哔哩哔哩】' + video + '&spm_id_from=private')).toBe(
    false,
  )
  expect(screen.getByText(/BV1PnnK61E6r.*p=2/)).toBeVisible()
  expect(document.body).not.toHaveTextContent('private')
  expect(requestRoom).not.toHaveBeenCalled()
  requestRoom.mockResolvedValueOnce({
    success: false,
    code: 'timeout',
    error: '超时',
  })
  click('创建并放入影片')
  expect(await screen.findByRole('alert')).toHaveTextContent('超时')
  expect(start).not.toHaveBeenCalled()
  expect(requestRoom).toHaveBeenCalledWith({
    kind: 'create',
    input: { username: '放映员', roomName: '晚场', password: '1234' },
  })
  const reply = { success: true, roomId: 'ROOM1' }
  requestRoom.mockResolvedValueOnce(reply)
  click('创建并放入影片')
  expect(await screen.findByText('/room/ROOM1')).toBeVisible()
  expect(start).toHaveBeenCalledExactlyOnceWith(
    { kind: 'online', url: video },
    reply,
  )
})

it('点击才读取剪贴板，拒绝后可手动输入，移除后保留昵称、房名和密码', async () => {
  const read = clipboard().mockRejectedValueOnce(new Error('denied'))
  quickHome()
  click(/房间名和密码/)
  change('房间名称', '晚场')
  change('房间密码', '1234')
  fireEvent(document, new Event('visibilitychange'))
  expect(read).not.toHaveBeenCalled()
  pasteButton()
  const field = await screen.findByLabelText('粘贴视频链接')
  expect(field).toHaveFocus()
  expect(read).toHaveBeenCalledOnce()
  change('粘贴视频链接', video + ' ' + video)
  expect(screen.getByRole('alert')).toHaveTextContent('请只保留一个视频链接')
  expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false)
  change('粘贴视频链接', 'https://youtu.be/M7lc1UVf-VE?si=foo')
  expect(screen.getByText(/youtu.be\/M7lc1UVf-VE/)).toBeVisible()
  click('移除')
  expect(screen.getByText('创建并进入')).toBeVisible()
  expect(screen.getByLabelText('你的昵称')).toHaveValue('放映员')
  expect(screen.getByLabelText('房间名称')).toHaveValue('晚场')
  expect(screen.getByLabelText('房间密码')).toHaveValue('1234')
  expect(requestRoom).not.toHaveBeenCalled()
})

it('取消或切换模式后忽略剪贴板回执，加入和返回创建都不携带先前候选', async () => {
  const late = deferred<string>()
  const switched = deferred<string>()
  clipboard()
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce('https://b23.tv/Test?share=abc')
    .mockReturnValueOnce(switched.promise)
  quickHome()
  pasteButton()
  pasteButton('取消粘贴')
  await act(async () => late.resolve(video))
  expect(screen.getByText('创建并进入')).toBeVisible()
  await act(async () => pasteButton())
  expect(screen.getByText(/b23.tv\/Test/)).toBeVisible()
  pasteButton()
  click('加入房间')
  expect(paste(video)).toBe(true)
  expect(screen.queryByText(/b23.tv/)).toBeNull()
  click('创建房间')
  await act(async () => switched.resolve(video))
  expect(screen.getByText('创建并进入')).toBeVisible()
})

it('剪贴板结果迟到时不从昵称输入中夺取焦点，也不显示无关原文', async () => {
  const late = deferred<string>()
  clipboard().mockReturnValueOnce(late.promise)
  quickHome()
  pasteButton()
  const nickname = screen.getByLabelText('你的昵称')
  nickname.focus()
  change('你的昵称', '正在输入昵称')
  await act(async () => late.resolve('剪贴板中的私密内容'))
  expect(screen.getByLabelText('粘贴视频链接')).toHaveValue('')
  expect(nickname).toHaveFocus()
  expect(nickname).toHaveValue('正在输入昵称')
  expect(document.body).not.toHaveTextContent('剪贴板中的私密内容')
})

it('只在大图接收单份非空影片，误拖不替换候选，建房期间不重复提交或改选', async () => {
  const start = quickHome()
  const panel = screen.getByRole('region', { name: '拖入本地影片' })
  const file = new File(['123'], '本地.MKV')
  expect(
    fireEvent.drop(screen.getByLabelText('你的昵称'), {
      dataTransfer: { files: [file], types: ['Files'] },
    }),
  ).toBe(false)
  expect(screen.getByText('创建并进入')).toBeVisible()
  const drop = (...files: File[]) =>
    fireEvent.drop(panel, { dataTransfer: { files, types: ['Files'] } })
  const large = new File(['xxx'], '本地.mp4')
  Object.defineProperty(large, 'size', { value: 8 * 1024 ** 3 + 1 })
  drop(large)
  expect(screen.getByText(/超过直传上限/)).toBeVisible()
  expect(screen.getByText('创建并打开影片')).toBeEnabled()
  drop(file)
  expect(screen.queryByText(/超过直传上限/)).toBeNull()
  expect(screen.getByText('本地.MKV')).toBeVisible()
  expect(screen.getByText(/3 B.*验证后/)).toBeVisible()
  drop(file, file)
  expect(screen.getByRole('alert')).toHaveTextContent('一份')
  drop(new File(['123'], '不是影片.txt'))
  expect(screen.getByRole('alert')).toHaveTextContent('视频')
  drop(new File([], '空.mp4'))
  expect(screen.getByRole('alert')).toHaveTextContent('空')
  expect(screen.getByText('本地.MKV')).toBeVisible()
  const pending = deferred<unknown>()
  requestRoom.mockReturnValueOnce(pending.promise)
  click('创建并打开影片')
  click('正在进入…')
  expect(paste(video)).toBe(true)
  expect(requestRoom).toHaveBeenCalledOnce()
  expect(start).not.toHaveBeenCalled()
  const reply = { success: true, roomId: 'ROOM1' }
  await act(async () => pending.resolve(reply))
  expect(start).toHaveBeenCalledExactlyOnceWith({ kind: 'file', file }, reply)
})

it('保持已填昵称，最后五分钟拦截按钮和表单提交，取消后立即可创建', () => {
  vi.useFakeTimers()
  try {
    useAppStore.setState({ maintenanceAt: Date.now() + 1_200_000 })
    home()
    change('你的昵称', '小明')
    const button = screen.getByRole('button', { name: '创建并进入' })
    act(() => {
      vi.advanceTimersByTime(899_999)
    })
    expect(button).toBeEnabled()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(button).toBeDisabled()
    fireEvent.submit(button.closest('form')!)
    expect(requestRoom).not.toHaveBeenCalled()
    act(() => useAppStore.setState({ maintenanceAt: null }))
    expect(screen.getByLabelText('你的昵称')).toHaveValue('小明')
    expect(button).toBeEnabled()
  } finally {
    vi.useRealTimers()
  }
})

it('失效邀请的快捷建房也遵守暂停，仍可返回首页，恢复接入后允许新建', () => {
  const create = vi.fn()
  const back = vi.fn()
  useAppStore.setState({ maintenanceAt: Date.now() + 60_000 })
  render(
    <MemoryRouter>
      <RoomNotFoundScreen roomId="ROOM1" onCreateNew={create} onBack={back} />
    </MemoryRouter>,
  )
  click('立即新建房间')
  expect(create).not.toHaveBeenCalled()
  click('回到首页')
  expect(back).toHaveBeenCalledOnce()
  act(() => useAppStore.setState({ maintenanceAt: null }))
  click('立即新建房间')
  expect(create).toHaveBeenCalledOnce()
})

it('手动粘贴时输入法的 Escape 只取消组字，普通 Escape 撤销草稿，成功粘贴只采用规范链接', async () => {
  clipboard().mockRejectedValue(Error('denied'))
  const start = quickHome()
  pasteButton()
  const field = await screen.findByLabelText('粘贴视频链接')
  fireEvent.compositionStart(field)
  change('粘贴视频链接', video)
  fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
  expect(field).toHaveValue(video)
  expect(screen.queryByText('创建并放入影片')).toBeNull()
  fireEvent.compositionEnd(field)
  expect(screen.getByText('创建并放入影片')).toBeVisible()
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(screen.queryByLabelText('粘贴视频链接')).toBeNull()
  expect(screen.getByText('创建并进入')).toBeVisible()
  pasteButton()
  const retry = await screen.findByLabelText('粘贴视频链接')
  expect(paste('还有一段文字', retry)).toBe(true)
  expect(paste('分享 ' + video + '&share=private', retry)).toBe(false)
  expect(screen.queryByLabelText('粘贴视频链接')).toBeNull()
  const reply = { success: true, roomId: 'ROOM1' }
  requestRoom.mockResolvedValueOnce(reply)
  click('创建并放入影片')
  expect(await screen.findByText('/room/ROOM1')).toBeVisible()
  expect(start).toHaveBeenCalledExactlyOnceWith(
    { kind: 'online', url: video },
    reply,
  )
})

it.each(['平台拒绝', '连接中断'])(
  '首页预览%s时保留手动输入的分 P，建房数据不包含私下选片',
  async reason => {
    const emitWithAck = vi.fn()
    if (reason === '平台拒绝')
      emitWithAck.mockResolvedValueOnce({ success: false, error: '不可用' })
    else emitWithAck.mockRejectedValueOnce(Error('offline'))
    const previewSocket = {
      connected: true,
      timeout: vi.fn().mockReturnThis(),
      emitWithAck,
    }
    useAppStore.setState({
      socket: previewSocket as unknown as AppState['socket'],
    })
    clipboard().mockRejectedValue(Error('denied'))
    const start = quickHome()
    pasteButton()
    const input = await screen.findByLabelText('粘贴视频链接')
    vi.useFakeTimers()
    try {
      change('粘贴视频链接', video)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300)
      })
      expect(emitWithAck).toHaveBeenCalledExactlyOnceWith(
        'preview_video',
        video,
      )
      expect(input).toHaveValue(video)
      const reply = { success: true, roomId: 'ROOM1' }
      requestRoom.mockResolvedValueOnce(reply)
      await act(async () => {
        click('创建并放入影片')
      })
      expect(JSON.stringify(requestRoom.mock.calls)).not.toContain(
        'BV1PnnK61E6r',
      )
      expect(start).toHaveBeenCalledExactlyOnceWith(
        { kind: 'online', url: video },
        reply,
      )
    } finally {
      vi.useRealTimers()
    }
  },
)

it('邀请缺少免密信息，按服务端要求才展开密码并保留昵称', async () => {
  render(
    <MemoryRouter initialEntries={['/room/ROOM1?session=original']}>
      <Invitation />
    </MemoryRouter>,
  )
  change('你的昵称', '小雨')
  expect(screen.queryByLabelText('房间密码')).toBeNull()
  requestRoom.mockResolvedValueOnce({
    success: false,
    code: 'password_required',
    error: '请输入房间密码',
  })
  click('进入房间')
  expect(await screen.findByLabelText('房间密码')).toHaveFocus()
  expect(screen.getByLabelText('你的昵称')).toHaveValue('小雨')
  change('房间密码', '1234')
  requestRoom.mockResolvedValueOnce({ success: true, roomId: 'ROOM1' })
  await act(async () => click('进入房间'))
  expect(requestRoom).toHaveBeenLastCalledWith({
    kind: 'join',
    input: {
      roomId: 'ROOM1',
      instanceId: 'original',
      username: '小雨',
      password: '1234',
    },
  })
})

it.each(['点击', '手动输入', '直接粘贴'])(
  '建房时%s本站邀请，确认切换后保留昵称和原场次，免密信息不交给视频查询',
  async method => {
    const url = new URL(
      import.meta.env.BASE_URL + 'room/ab123?session=original#token=private',
      location.href,
    )
    const read = clipboard()
    const lookup = vi.fn()
    useAppStore.setState({
      socket: {
        ...socket,
        emitWithAck: lookup,
      } as unknown as AppState['socket'],
    })
    home()
    change('你的昵称', '小雨')
    if (method === '直接粘贴') paste(url.href)
    else {
      read.mockResolvedValueOnce(method === '点击' ? url.href : '')
      await act(async () => pasteButton())
      if (method === '手动输入') change('粘贴视频链接', url.href)
    }
    expect(screen.getByText('去加入房间')).toBeVisible()
    expect(lookup).not.toHaveBeenCalled()
    expect(requestRoom).not.toHaveBeenCalled()
    click('去加入房间')
    expect(screen.getByLabelText('你的昵称')).toHaveValue('小雨')
    expect(screen.getByText('使用免密邀请')).toBeVisible()
    expect(requestRoom).not.toHaveBeenCalled()
    requestRoom.mockResolvedValueOnce({ success: true, roomId: 'AB123' })
    await act(async () => click('进入房间'))
    expect(requestRoom).toHaveBeenCalledExactlyOnceWith({
      kind: 'join',
      input: {
        roomId: 'AB123',
        instanceId: 'original',
        username: '小雨',
        token: 'private',
      },
    })
  },
)

it('视频入口不把五个字母或其他站点的同形地址当邀请，取消后不保留入口', async () => {
  const read = clipboard()
  home()
  for (const item of ['hello', 'https://other.invalid/room/ab123']) {
    read.mockResolvedValueOnce(item)
    await act(async () => pasteButton())
    expect(screen.queryByText('去加入房间')).toBeNull()
    click('取消')
  }
  paste(new URL(import.meta.env.BASE_URL + 'room/abc12', location.href).href)
  click('取消')
  expect(screen.queryByText('去加入房间')).toBeNull()
})
