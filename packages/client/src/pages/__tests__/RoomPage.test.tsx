import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import toast from 'react-hot-toast'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import {
  emptyMedia,
  MAX_TRANSFER_BYTES,
  type ShareMessage,
  type User,
} from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { verifyVideoFrame } from '@/features/player/verifyVideoFrame'
import { saveNickname } from '@/utils/storage'
import { RoomPage } from '../RoomPage'

const host = {
  id: 'host',
  alias: 'A',
  clientId: 'a',
  roomId: 'ABCDE',
  username: '甲',
}
const member = {
  id: 'guest',
  alias: 'B',
  clientId: 'b',
  roomId: 'ABCDE',
  username: '乙',
}
const film = { fileHash: 'a'.repeat(64), fileName: 'movie.mp4', fileSize: 1 }
const media = {
  ...emptyMedia(2),
  source: { kind: 'file' as const, file: film },
}
const invitation: ShareMessage = {
  type: 'share',
  senderAlias: 'A',
  recipientAlias: 'B',
  id: 'message',
  transferId: 'direct',
  timestamp: 1,
  sender: host.username,
  recipient: member.username,
  recipientClientId: member.clientId,
  content: film.fileName,
  size: film.fileSize,
  revision: media.revision,
  position: 12,
  state: { status: 'offered' },
}
const emit = vi.fn()
vi.mock('@/features/player/verifyVideoFrame', () => ({
  verifyVideoFrame: vi.fn(async () => {}),
}))
vi.mock('@/features/player/videoIdentity', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/player/videoIdentity')>()),
  readVideoIdentity: vi.fn(async (file: File) => ({
    ...film,
    fileName: file.name,
    fileSize: file.size,
  })),
}))
vi.mock('@/utils/storage', async importOriginal => ({
  ...(await importOriginal<typeof import('@/utils/storage')>()),
  getVideoHandle: async () => null,
  clearVideoHandle: async () => {},
}))

function Address() {
  const { pathname, hash } = useLocation()
  return <output>{pathname + hash}</output>
}
function enter(user: User = host, path = '/room/ABCDE') {
  const socket = {
    id: user.id,
    connected: true,
    active: true,
    emit,
    on: vi.fn(),
    off: vi.fn(),
    timeout: vi.fn().mockReturnThis(),
    emitWithAck: vi.fn().mockResolvedValue(Date.now()),
  }
  useAppStore.setState({
    instanceId: 'first',
    requestId: 'entered',
    socket: socket as unknown as AppState['socket'],
    connected: true,
    roomId: 'ABCDE',
    roomName: '放映室',
    hostId: 'host',
    users: [host, member],
    currentUser: user,
  })
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Address />
      <Routes>
        <Route path="/room/:roomId" element={<RoomPage />} />
        <Route path="/" element={<p>首页</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const fileInput = () =>
  document.querySelector<HTMLInputElement>('#hidden-file-input')!
const sent = (name: string) =>
  emit.mock.calls.filter(([event]) => event === name)

function cancelDialog() {
  fireEvent(
    screen.getByRole('dialog'),
    new Event('cancel', { cancelable: true }),
  )
}

async function drop(name: string, contents = '1') {
  await act(async () => {
    fireEvent.drop(document.querySelector('.stage-frame')!, {
      dataTransfer: { files: [new File([contents], name)] },
    })
  })
}

function showFrame() {
  const video = document.querySelector('video')!
  Object.defineProperties(video, {
    readyState: { configurable: true, value: 2 },
    videoWidth: { configurable: true, value: 640 },
    videoHeight: { configurable: true, value: 360 },
  })
  fireEvent.loadedData(video)
}

function openMatchingPicker() {
  const input = fileInput()
  const pick = vi.spyOn(input, 'click')
  fireEvent.click(button('打开同一份视频'))
  expect(pick).toHaveBeenCalledOnce()
  return async (name: string) => {
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['1'], name)] } })
    })
  }
}

async function openFilm() {
  useAppStore.setState({ media })
  enter()
  await drop(film.fileName)
  expect(sent('publish_file')).toHaveLength(0)
}

function browserFeature(target: object, key: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, value })
  onTestFinished(() => {
    if (original) Object.defineProperty(target, key, original)
    else Reflect.deleteProperty(target, key)
  })
}

async function confirmReplacement() {
  await act(async () => {
    fireEvent.click(button('确认更换'))
  })
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'textTracks', 'get').mockReturnValue(
    Object.assign(new EventTarget(), { length: 0 }) as TextTrackList,
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(URL, 'createObjectURL').mockImplementation(
    blob => 'blob:' + (blob as File).name,
  )
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('P1-05 小写邀请入房去除令牌，收起侧栏再退出只发送本次离开', async () => {
  enter(host, '/room/abcde#token=in-room')
  expect(await screen.findByText('/room/ABCDE')).toBeVisible()
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('放映室')
  fireEvent.click(screen.getByLabelText('收起房间侧栏'))
  expect(screen.getByLabelText('房间面板')).toHaveAttribute(
    'data-open',
    'false',
  )
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByLabelText('房间面板')).toHaveAttribute('data-open', 'true')
  fireEvent.click(screen.getByLabelText('离开房间'))
  expect(await screen.findByText('首页')).toBeVisible()
  expect(emit.mock.calls).toEqual([['leave_room', 'entered']])
})

it('P1-08 同片解码状态决定可播放人数，本地暂停和手动播放不重开邀请', async () => {
  await act(async () => {
    enter()
  })
  const peer = { ...member, matchedRevision: 2 }
  const change = (
    state: Partial<User>,
    hostState: 'playing' | 'waiting' = 'playing',
  ) =>
    act(() =>
      useAppStore.setState({
        media: {
          ...media,
          playback: {
            revision: media.revision,
            state: hostState,
            kind: hostState === 'playing' ? 'play' : 'waiting',
            sequence: hostState === 'playing' ? 1 : 2,
            timestamp: 0,
            rate: 1,
            sampledAt: Date.now(),
            lastSeek: null,
          },
        },
        users: [
          { ...host, matchedRevision: 2, playbackStatus: 'ready' },
          { ...peer, ...state },
        ],
      }),
    )
  const list = within(screen.getByLabelText('房间成员'))
  for (const [followState, message] of [
    ['paused', '临时暂停'],
    ['blocked', '等待手动播放'],
    ['waiting', '缓冲等待'],
    ['following', '跟随房主'],
  ] as const) {
    change({ playbackStatus: 'ready', followState })
    expect(list.getByText('2/2 可播放')).toBeVisible()
    expect(list.getByRole('article', { name: '乙' })).toHaveTextContent(message)
  }
  for (const playbackStatus of ['loading', 'failed'] as const) {
    change({ playbackStatus })
    expect(list.getByText('1/2 可播放')).toBeVisible()
    expect(list.getByRole('article', { name: '乙' })).toHaveTextContent(
      playbackStatus === 'failed' ? '加载异常' : '加载中',
    )
  }
  change({ matchedRevision: 1, playbackStatus: 'ready' })
  expect(list.getByText('需要同一文件')).toBeVisible()
  change({ playbackStatus: 'ready', followState: 'waiting' }, 'waiting')
  expect(list.getByRole('article', { name: '甲' })).toHaveTextContent(
    '缓冲等待',
  )
  expect(list.getByRole('article', { name: '乙' })).toHaveTextContent(
    '等待房主',
  )
  expect(list.getByText('2/2 可播放')).toBeVisible()
})

it('P1-02 / P1-03 拖入文件待首帧后发布，双人分享一键邀请，确认离开才结束邀请', async () => {
  const { container } = enter()
  await drop(film.fileName)
  expect(sent('publish_file')).toHaveLength(0)
  expect(document.querySelector('video')).toBeNull()
  await act(async () => {
    fireEvent.click(button('确认打开'))
  })
  const video = container.querySelector('video')!
  expect(video).toHaveAttribute('src', 'blob:movie.mp4')
  expect(sent('publish_file')).toHaveLength(0)
  showFrame()
  expect(emit).toHaveBeenCalledWith(
    'publish_file',
    {
      requestId: 'entered',
      file: film,
      revision: 0,
    },
    expect.any(Function),
  )
  act(() => useAppStore.setState({ media }))
  await drop('next.mp4')
  fireEvent.click(button('返回'))
  expect(video).toHaveAttribute('src', 'blob:movie.mp4')
  fireEvent.click(button('分享给乙 · 1 B'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(sent('send_transfer_offer')).toHaveLength(1)
  fireEvent.click(screen.getByLabelText('离开房间'))
  expect(screen.getByRole('dialog')).toHaveTextContent('取消正在进行的传输')
  fireEvent.click(screen.getByText('返回'))
  expect(screen.getByRole('heading', { level: 1 })).toBeVisible()
  fireEvent.click(screen.getByLabelText('离开房间'))
  fireEvent.click(screen.getByText('确认离开'))
  expect(await screen.findByText('首页')).toBeVisible()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:movie.mp4')
})

it('本机首片发布晚到时保留换片输入，真正换片后撤销草稿', async () => {
  enter()
  await drop(film.fileName)
  await act(async () => {
    fireEvent.click(button('确认打开'))
  })
  fireEvent.click(button('换片'))
  fireEvent.click(button('粘贴视频链接'))
  const field = screen.getByLabelText('视频链接')
  fireEvent.change(field, { target: { value: 'https://www.bilibili.com/' } })
  showFrame()
  expect(sent('publish_file')).toHaveLength(1)
  act(() => useAppStore.setState({ media: { ...media, revision: 1 } }))
  expect(screen.getByLabelText('视频链接')).toHaveValue(
    'https://www.bilibili.com/',
  )
  expect(field).toHaveFocus()
  act(() => useAppStore.setState({ media: emptyMedia(2) }))
  expect(screen.queryByLabelText('选片')).not.toBeInTheDocument()
})

it('换片仅提交一次，确认新片前保留原播放器，旧回执不影响新状态', async () => {
  await openFilm()
  const current = document.querySelector('video')!
  await drop('new.mp4', '22')
  await confirmReplacement()
  const file = { ...film, fileName: 'new.mp4', fileSize: 2 }
  expect(sent('publish_file')).toEqual([
    [
      'publish_file',
      {
        requestId: 'entered',
        revision: 2,
        file,
      },
      expect.any(Function),
    ],
  ])
  expect(current).toHaveAttribute('src', 'blob:movie.mp4')
  expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:movie.mp4')
  act(() =>
    useAppStore.setState({
      media: { ...emptyMedia(3), source: { kind: 'file', file } },
    }),
  )
  act(() => {
    sent('publish_file')[0]![2](new Error('timeout'))
  })
  expect(screen.queryByText(/核对/)).toBeNull()
  expect(document.querySelector('video')).toHaveAttribute('src', 'blob:new.mp4')
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:movie.mp4')
  showFrame()
  expect(sent('publish_file')).toHaveLength(1)
})

it('候选验证期间移交再归还，旧结果不能换片', async () => {
  await openFilm()
  let finish!: () => void
  vi.mocked(verifyVideoFrame).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  await drop('new.mp4', '22')
  await confirmReplacement()
  act(() => {
    useAppStore.setState({ hostId: member.id })
    useAppStore.setState({ hostId: host.id })
  })
  await act(async () => finish())
  expect(sent('publish_file')).toHaveLength(0)
  expect(document.querySelector('video')).toHaveAttribute(
    'src',
    'blob:movie.mp4',
  )
})

it('未收到广播或回执时先核对，回房仍是原片可放弃，不自动补发', async () => {
  await openFilm()
  await drop('new.mp4', '22')
  await confirmReplacement()
  act(() => {
    sent('publish_file')[0]![2](new Error('timeout'))
  })
  expect(button('核对房间影片')).toBeEnabled()
  act(() => useAppStore.setState({ requestId: 'next' }))
  expect(screen.getByText(/房间仍是/)).toHaveTextContent('movie.mp4')
  fireEvent.click(button('放弃换片'))
  expect(screen.queryByText(/房间仍是/)).toBeNull()
  expect(sent('publish_file')).toHaveLength(1)
  expect(document.querySelector('video')).toHaveAttribute(
    'src',
    'blob:movie.mp4',
  )
})

it('核对中断线，新连接尚未入房不能重发，重新确认后只用新入房请求发布一次', async () => {
  await openFilm()
  await drop('new.mp4', '22')
  await confirmReplacement()
  await act(() => sent('publish_file')[0]![2](new Error('timeout')))
  fireEvent.click(button('核对房间影片'))
  const reply = sent('request_media')[0]![2]
  const returned = { ...host, id: 'new-host-socket' }
  act(() => {
    useAppStore.setState({ connected: false })
    useAppStore.getState().socket!.id = returned.id
    useAppStore.setState({ connected: true })
    reply(null, { success: true, revision: 2 })
  })
  expect(screen.queryByText('重新确认换片')).toBeNull()
  expect(sent('publish_file')).toHaveLength(1)
  act(() =>
    useAppStore.setState({
      currentUser: returned,
      requestId: 'returned',
      users: [returned, member],
      hostId: returned.id,
    }),
  )
  fireEvent.click(button('重新确认换片'))
  expect(button('确认更换')).toBeEnabled()
  expect(sent('publish_file')).toHaveLength(1)
  await confirmReplacement()
  const attempts = sent('publish_file')
  expect(attempts.map(([, data]) => data.requestId)).toEqual([
    'entered',
    'returned',
  ])
  expect(attempts[1]![1].file).toEqual(attempts[0]![1].file)
  expect(document.querySelector('video')).toHaveAttribute(
    'src',
    'blob:movie.mp4',
  )
  act(() => {
    useAppStore.setState({
      media: {
        ...emptyMedia(3),
        source: { kind: 'file', file: attempts[1]![1].file },
      },
    })
  })
  expect(document.querySelector('video')).toHaveAttribute('src', 'blob:new.mp4')
})

it('候选首帧验证失败保留原片和发布入口，重新选择成功后才发送', async () => {
  await openFilm()
  vi.mocked(verifyVideoFrame).mockRejectedValueOnce(Error('decode'))
  await drop('bad.mp4', '22')
  await confirmReplacement()
  expect(toast.error).toHaveBeenCalledWith('新影片无法播放，已保留原片')
  expect(sent('publish_file')).toHaveLength(0)
  expect(document.querySelector('video')).toHaveAttribute(
    'src',
    'blob:movie.mp4',
  )
  await drop('good.mp4', '333')
  await confirmReplacement()
  expect(sent('publish_file').map(([, data]) => data.file.fileName)).toEqual([
    'good.mp4',
  ])
})

it('回执成功但本机未见广播，主动核对只读当前片，迟到回执无效', async () => {
  await openFilm()
  await drop('new.mp4', '22')
  await confirmReplacement()
  act(() => {
    sent('publish_file')[0]![2](null, {
      success: true,
      changed: true,
      revision: 3,
    })
  })
  fireEvent.click(button('核对房间影片'))
  expect(sent('request_media')).toEqual([
    ['request_media', 'entered', expect.any(Function)],
  ])
  const file = { ...film, fileName: 'new.mp4', fileSize: 2 }
  act(() => {
    useAppStore.setState({
      media: { ...emptyMedia(3), source: { kind: 'file', file } },
    })
    sent('request_media')[0]![2](null, { success: true, revision: 3 })
  })
  expect(document.querySelector('video')).toHaveAttribute('src', 'blob:new.mp4')
  expect(screen.queryByText(/核对房间影片/)).toBeNull()
  expect(sent('publish_file')).toHaveLength(1)
})

it('发布后断线，接任者保留了新片，原房主回房只匹配已验证的副本', async () => {
  await openFilm()
  await drop('new.mp4', '22')
  await confirmReplacement()
  act(() => useAppStore.setState({ connected: false }))
  const file = { ...film, fileName: 'new.mp4', fileSize: 2 }
  act(() =>
    useAppStore.setState({
      connected: true,
      requestId: 'returned',
      hostId: member.id,
      media: { ...emptyMedia(4), source: { kind: 'file', file } },
    }),
  )
  expect(document.querySelector('video')).toHaveAttribute('src', 'blob:new.mp4')
  showFrame()
  expect(sent('report_file_match').pop()?.[1]).toMatchObject({
    revision: 4,
    matched: true,
    status: 'ready',
  })
  act(() => useAppStore.setState({ hostId: host.id, media: emptyMedia(5) }))
  expect(screen.queryByRole('button', { name: '选这部' })).toBeNull()
  expect(sent('publish_file')).toHaveLength(1)
})

it('版本被拒绝时先核对，房间已换成其他片则结束旧操作，旧确认不能覆盖新片', async () => {
  await openFilm()
  await drop('new.mp4', '22')
  await confirmReplacement()
  act(() => {
    sent('publish_file')[0]![2](null, {
      success: false,
      code: 'invalid_media',
      error: '版本已过期',
    })
  })
  expect(screen.queryByText(/房间仍是/)).toBeNull()
  fireEvent.click(button('核对房间影片'))
  act(() => {
    useAppStore.setState({
      media: {
        ...emptyMedia(4),
        source: {
          kind: 'file',
          file: { ...film, fileName: 'C.mp4', fileHash: 'c'.repeat(64) },
        },
      },
    })
    sent('request_media')[0]![2](null, { success: true, revision: 4 })
  })
  expect(screen.getByText('继续看《C》')).toBeVisible()
  expect(screen.queryByText('重新确认换片')).toBeNull()
  expect(sent('publish_file')).toHaveLength(1)
})

it.each(['invalid_input', 'forbidden'])(
  '换片因 %s 被拒绝时结束本次尝试，不给出重发旧请求的按钮',
  async code => {
    await openFilm()
    await drop('new.mp4', '22')
    await confirmReplacement()
    act(() => {
      sent('publish_file')[0]![2](null, {
        success: false,
        code,
        error: '本次选择无效',
      })
    })
    expect(toast.error).toHaveBeenCalledWith('本次选择无效')
    expect(screen.queryByText('重新确认换片')).toBeNull()
    expect(document.querySelector('video')).toHaveAttribute(
      'src',
      'blob:movie.mp4',
    )
    expect(sent('publish_file')).toHaveLength(1)
  },
)

it.each(['超时', '房间版本超前'])(
  '%s后仍未核对到本机原片，只有核对成功才给出重新确认',
  async scenario => {
    await openFilm()
    await drop('new.mp4', '22')
    await confirmReplacement()
    act(() => {
      sent('publish_file')[0]![2](new Error('timeout'))
    })
    fireEvent.click(button('核对房间影片'))
    act(() => {
      const reply = sent('request_media')[0]![2]
      if (scenario === '超时') reply(new Error('timeout'))
      else reply(null, { success: true, revision: 3 })
    })
    expect(screen.queryByText('重新确认换片')).toBeNull()
    fireEvent.click(button('核对房间影片'))
    act(() => {
      sent('request_media')[1]![2](null, { success: true, revision: 2 })
    })
    expect(button('重新确认换片')).toBeEnabled()
    expect(sent('publish_file')).toHaveLength(1)
  },
)

it.each(['更换场次', '更换本人身份'])(
  '核对中%s，即使房间版本相同也不能沿用旧片确认',
  async change => {
    await openFilm()
    await drop('new.mp4', '22')
    await confirmReplacement()
    act(() => {
      sent('publish_file')[0]![2](new Error('timeout'))
    })
    fireEvent.click(button('核对房间影片'))
    const reply = sent('request_media')[0]![2]
    act(() => {
      useAppStore.setState(
        change === '更换场次'
          ? { instanceId: 'second' }
          : { currentUser: { ...host, clientId: 'other' } },
      )
      reply(null, { success: true, revision: 2 })
    })
    expect(screen.queryByText('重新确认换片')).toBeNull()
    expect(screen.queryByText('核对房间影片')).toBeNull()
    expect(sent('publish_file')).toHaveLength(1)
    const video = document.querySelector('video')
    if (change === '更换场次') {
      expect(video).toBeNull()
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:movie.mp4')
    } else expect(video).toHaveAttribute('src', 'blob:movie.mp4')
  },
)

it('换片超时后核对被拒绝，保留原片并结束本次选择，不能继续重发', async () => {
  await openFilm()
  await drop('new.mp4', '22')
  await confirmReplacement()
  act(() => {
    sent('publish_file')[0]![2](new Error('timeout'))
  })
  fireEvent.click(button('核对房间影片'))
  act(() => {
    sent('request_media')[0]![2](null, {
      success: false,
      code: 'forbidden',
      error: '入房凭据已变化',
    })
  })
  expect(toast.error).toHaveBeenCalledWith('入房凭据已变化')
  expect(screen.queryByText('核对房间影片')).toBeNull()
  expect(screen.queryByText('重新确认换片')).toBeNull()
  expect(button('换片')).toBeEnabled()
  expect(document.querySelector('video')).toHaveAttribute(
    'src',
    'blob:movie.mp4',
  )
  expect(sent('publish_file')).toHaveLength(1)
})

it('离线返回的文件选择器与离线拖入都不能覆盖接任者手上的原片', async () => {
  await openFilm()
  const input = fileInput()
  const pick = vi.spyOn(input, 'click')
  fireEvent.click(button('换片'))
  fireEvent.click(button('打开本地视频'))
  expect(pick).toHaveBeenCalledOnce()
  act(() => useAppStore.setState({ connected: false }))
  fireEvent.change(input, { target: { files: [new File(['22'], 'late.mp4')] } })
  await drop('offline.mp4', '22')
  expect(button('换片')).toBeDisabled()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:movie.mp4')
  expect(document.querySelector('video')).toHaveAttribute(
    'src',
    'blob:movie.mp4',
  )
})

it('离线恢复入口不可更换原片，回房后只能确认本次选择', async () => {
  useAppStore.setState({ media })
  enter()
  act(() => useAppStore.setState({ connected: false }))
  expect(button('更换影片')).toBeDisabled()
  expect(button('重新打开原文件')).toBeDisabled()
  act(() => useAppStore.setState({ connected: true, requestId: 'again' }))
  expect(button('更换影片')).toBeEnabled()
  fireEvent.click(button('更换影片'))
  await drop('other.mp4', '22')
  expect(screen.getByRole('dialog')).toHaveTextContent('other.mp4')
  act(() => useAppStore.setState({ requestId: 'third' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(sent('publish_file')).toHaveLength(0)
})

it('待播里改了名字的同片只消费当前条目，不释放原播放器', async () => {
  await openFilm()
  await drop('copy.mp4')
  fireEvent.click(button('加入待播'))
  fireEvent.click(button('待播 1'))
  await act(async () => {
    fireEvent.click(button('确认换片'))
  })
  expect(screen.queryByRole('button', { name: '待播 1' })).toBeNull()
  expect(sent('publish_file')).toHaveLength(0)
  expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:movie.mp4')
})

it('拖入后房间已换片，旧确认不能撤回新片，首帧就绪也不能覆盖新片', async () => {
  await openFilm()
  await drop('stale.mp4', '22')
  expect(screen.getByRole('dialog')).toHaveTextContent('stale.mp4')
  act(() =>
    useAppStore.setState({
      media: {
        ...emptyMedia(3),
        source: {
          kind: 'file',
          file: { ...film, fileName: 'latest.mp4', fileHash: 'b'.repeat(64) },
        },
      },
    }),
  )
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.querySelector('video')).toBeNull()
  expect(sent('publish_file')).toHaveLength(0)
  expect(button('重新打开原文件')).toBeVisible()
})

it('取消拖入或在本地选择器选错影片时，确认前不公开文件信息并保留原片', async () => {
  await openFilm()
  const pick = vi.spyOn(fileInput(), 'click')
  await drop('abandoned.mp4')
  cancelDialog()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  fireEvent.click(button('换片'))
  fireEvent.click(screen.getByText('打开本地视频'))
  expect(pick).toHaveBeenCalledOnce()
  fireEvent.change(fileInput(), {
    target: { files: [new File(['private'], 'private.mp4')] },
  })
  expect(screen.getByRole('dialog')).toHaveTextContent('private.mp4')
  expect(screen.getByRole('dialog')).not.toHaveTextContent('abandoned.mp4')
  expect(screen.getByRole('dialog')).toHaveTextContent('验证后成员可见')
  cancelDialog()
  expect(JSON.stringify(emit.mock.calls)).not.toContain('private.mp4')
  expect(document.querySelector('video')).toHaveAttribute(
    'src',
    'blob:movie.mp4',
  )
  expect(sent('publish_file')).toHaveLength(0)
})

it('待播不打开或公开本地文件，交出房主权限后清空列表', async () => {
  await openFilm()
  await drop('private.mp4', '22')
  fireEvent.click(button('加入待播'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(URL.createObjectURL).toHaveBeenCalledOnce()
  expect(sent('publish_file')).toHaveLength(0)
  expect(JSON.stringify(emit.mock.calls)).not.toContain('private.mp4')
  fireEvent.click(button('待播 1'))
  expect(screen.getByRole('dialog')).toHaveTextContent('private.mp4')
  act(() => useAppStore.setState({ hostId: member.id }))
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => useAppStore.setState({ hostId: host.id }))
  expect(screen.queryByRole('button', { name: /^待播 / })).toBeNull()
  expect(document.querySelector('video')).toHaveAttribute(
    'src',
    'blob:movie.mp4',
  )
})

const videoId = 'BV1PnnK61E6r'
const recommendation = {
  type: 'recommendation',
  alias: 'B',
  id: 'link',
  content: '',
  timestamp: 1,
  memberId: member.clientId,
  username: member.username,
  provider: { id: 'bilibili', name: '哔哩哔哩' },
  state: {
    status: 'ready',
    video: {
      videoId,
      title: '推荐',
      part: { id: 'p1', label: 'P1', durationSeconds: 10 },
      multiple: true,
      multiPart: true,
    },
  },
} as const

it.each(['清聊', '移交房主', '分 P 已失效', '首片开始发布'])(
  '推荐放入房间时%s，不使用迟到或不匹配的候选',
  async reason => {
    enter()
    if (reason === '首片开始发布') await openPreview()
    act(() => useAppStore.setState({ messages: [recommendation] }))
    let reply: (value: unknown) => void
    const ack = vi.fn().mockImplementationOnce(
      () =>
        new Promise(resolve => {
          reply = resolve
        }),
    )
    const socket = useAppStore.getState().socket!
    socket.emitWithAck = ack
    fireEvent.click(button('选这部'))
    expect(ack).toHaveBeenCalledWith(
      'identify_video',
      'https://www.bilibili.com/video/' + videoId + '/',
    )
    await act(async () => {
      if (reason === '首片开始发布') showFrame()
      if (reason === '清聊') useAppStore.setState({ messages: [] })
      if (reason === '移交房主') useAppStore.setState({ hostId: member.id })
      reply({
        success: true,
        candidate: {
          candidateId: 'candidate',
          provider: recommendation.provider,
          videoId,
          parts: [{ id: reason === '分 P 已失效' ? 'p2' : 'p1' }],
        },
      })
    })
    if (reason === '分 P 已失效')
      expect(screen.getByRole('alert')).toHaveTextContent('分集已不可用')
    else if (reason === '首片开始发布')
      expect(sent('publish_file')).toHaveLength(1)
    else expect(screen.queryByRole('button', { name: '选这部' })).toBeNull()
    expect(ack.mock.calls.map(([event]) => event)).not.toContain('select_video')
  },
)

async function openPreview() {
  await drop('first.mp4')
  await act(async () => {
    fireEvent.click(button('确认打开'))
  })
}

async function checkUnpublishedPreview() {
  enter()
  await openPreview()
  showFrame()
  act(() => {
    sent('publish_file')[0]![2](new Error('timeout'))
  })
  fireEvent.click(button('核对房间影片'))
  act(() => {
    sent('request_media')[0]![2](null, { success: true, revision: 0 })
  })
  expect(button('重试')).toBeEnabled()
}

it('核对未送达后经历交接，可以主动将保留的预览放入空房', async () => {
  await checkUnpublishedPreview()
  act(() => useAppStore.setState({ hostId: member.id, media: emptyMedia(1) }))
  act(() => useAppStore.setState({ hostId: host.id, media: emptyMedia(2) }))
  expect(sent('publish_file')).toHaveLength(1)
  fireEvent.click(button('选这部'))
  showFrame()
  expect(sent('publish_file')).toHaveLength(2)
  expect(sent('publish_file')[1]![1]).toMatchObject({ revision: 2 })
})

it('已核对首片未送达，可以直接改选另一部，不必先取消重试', async () => {
  await checkUnpublishedPreview()
  await drop('other.mp4', '22')
  expect(button('确认更换')).toBeEnabled()
  await confirmReplacement()
  showFrame()
  expect(sent('publish_file').map(([, data]) => data.file.fileName)).toEqual([
    'first.mp4',
    'other.mp4',
  ])
})

it('核对首片未送达后再次重连，只保留可用的重试入口', async () => {
  await checkUnpublishedPreview()
  act(() => useAppStore.setState({ connected: false }))
  act(() => useAppStore.setState({ connected: true, requestId: 'back' }))
  expect(screen.getAllByRole('button', { name: '重试' })).toHaveLength(1)
  await act(async () => {
    fireEvent.click(button('重试'))
  })
  showFrame()
  expect(sent('publish_file')).toHaveLength(2)
  expect(sent('publish_file')[1]![1]).toMatchObject({
    requestId: 'back',
    revision: 0,
  })
})

it('待播在一次渲染内交接又归还仍然清空，普通重连则保留', async () => {
  await openFilm()
  await drop('queue.mp4', '22')
  fireEvent.click(button('加入待播'))
  act(() => useAppStore.setState({ connected: false }))
  act(() => useAppStore.setState({ connected: true, requestId: 'back' }))
  expect(button('待播 1')).toBeEnabled()
  act(() => {
    useAppStore.setState({
      hostId: member.id,
      media: { ...media, revision: 3 },
    })
    useAppStore.setState({ hostId: host.id, media: { ...media, revision: 4 } })
  })
  expect(screen.queryByRole('button', { name: '待播 1' })).toBeNull()
})

it('同连接同版本重新入房必须关闭私下选片', async () => {
  await openFilm()
  fireEvent.click(button('换片'))
  expect(screen.getByLabelText('选片')).toBeVisible()
  act(() => useAppStore.setState({ requestId: 'next' }))
  expect(screen.queryByLabelText('选片')).toBeNull()
})

it('同连接同版本重新入房必须撤销推荐换片的旧确认', async () => {
  await openFilm()
  act(() => useAppStore.setState({ messages: [recommendation] }))
  const card = within(screen.getByRole('article', { name: '影片推荐' }))
  fireEvent.click(card.getByRole('button', { name: '换片' }))
  expect(card.getByRole('button', { name: '确认换片' })).toBeEnabled()
  act(() => useAppStore.setState({ requestId: 'last' }))
  expect(card.queryByRole('button', { name: '确认换片' })).toBeNull()
})

it.each(['失败前', '失败后'])(
  '在线选片先提交，本地首帧在%s到达，只允许手动重试首片',
  async when => {
    enter()
    await openPreview()
    let finish!: (value: unknown) => void
    const selected = new Promise(resolve => {
      finish = resolve
    })
    const ack = vi.fn().mockImplementation(async (event: string) => {
      if (event === 'select_video') return selected
      if (event !== 'identify_video') return Date.now()
      return {
        success: true,
        candidate: {
          candidateId: 'candidate',
          provider: recommendation.provider,
          videoId,
          parts: [recommendation.state.video.part],
        },
      }
    })
    useAppStore.getState().socket!.emitWithAck = ack
    act(() => useAppStore.setState({ messages: [recommendation] }))
    await act(async () => {
      fireEvent.click(button('选这部'))
    })
    expect(ack).toHaveBeenCalledWith('select_video', expect.any(Object))
    if (when === '失败前') showFrame()
    expect(sent('publish_file')).toHaveLength(0)
    await act(async () =>
      finish({ success: false, code: 'busy', error: '稍后再试' }),
    )
    if (when === '失败后') showFrame()
    expect(sent('publish_file')).toHaveLength(0)
    await act(async () => {
      fireEvent.click(button('重试'))
    })
    showFrame()
    expect(sent('publish_file')).toHaveLength(1)
  },
)

async function openChatPicker() {
  enter()
  await openPreview()
  const first = recommendation.state.video.part
  const ack = vi.fn().mockResolvedValue({
    success: true,
    candidate: {
      candidateId: 'preview',
      provider: recommendation.provider,
      videoId,
      title: '推荐',
      partLabel: '分 P',
      selectedPartId: 'p1',
      parts: [first, { ...first, id: 'p2', label: 'P2' }],
    },
  })
  useAppStore.getState().socket!.emitWithAck = ack
  act(() => useAppStore.setState({ messages: [recommendation] }))
  fireEvent.click(button('选集'))
  const card = within(screen.getByRole('article', { name: '影片推荐' }))
  const commit = await card.findByRole('button', { name: '选这部' })
  return { card, commit, ack }
}

it('首片预览时从聊天选集提交失败，保留原选集和失败原因', async () => {
  const { card, commit, ack } = await openChatPicker()
  ack.mockResolvedValueOnce({ success: false, code: 'busy', error: '稍后再试' })
  await act(async () => {
    fireEvent.click(commit)
  })
  expect(card.getByRole('alert')).toHaveTextContent('稍后再试')
  expect(commit).toBeEnabled()
  showFrame()
  expect(sent('publish_file')).toHaveLength(0)
})

it('首片首帧迟到，已打开的聊天选集也要等房间确认才能提交', async () => {
  const { card, commit, ack } = await openChatPicker()
  showFrame()
  expect(sent('publish_file')).toHaveLength(1)
  expect(commit).toBeDisabled()
  fireEvent.click(commit)
  expect(ack.mock.calls.map(([event]) => event)).not.toContain('select_video')
  act(() => useAppStore.setState({ media: { ...media, revision: 1 } }))
  expect(await card.findByRole('button', { name: '换片' })).toBeEnabled()
})

it('聊天推荐不能覆盖换片草稿，清除原消息后关闭对应预览', async () => {
  await openFilm()
  fireEvent.click(button('换片'))
  fireEvent.click(button('粘贴视频链接'))
  fireEvent.change(screen.getByLabelText('视频链接'), {
    target: { value: '草稿' },
  })
  act(() => useAppStore.setState({ messages: [recommendation] }))
  expect(button('选集')).toBeDisabled()
  fireEvent.click(button('选集'))
  expect(screen.getByLabelText('视频链接')).toHaveValue('草稿')
  fireEvent.click(button('取消选片'))
  fireEvent.click(button('选集'))
  const card = screen.getByRole('article', { name: '影片推荐' })
  expect(within(card).getByRole('region', { name: '选片' })).toBeVisible()
  expect(screen.queryByLabelText('视频链接')).toBeNull()
  act(() => useAppStore.setState({ messages: [] }))
  expect(screen.queryByLabelText('选片')).toBeNull()
  expect(sent('publish_file')).toHaveLength(0)
})

it('选片期间交出房主权限后，收起选片和分享入口，成员拖入字幕也无法同步', async () => {
  await openFilm()
  fireEvent.click(button('换片'))
  expect(screen.getByLabelText('选片')).toBeVisible()
  act(() =>
    useAppStore.setState({
      hostId: member.id,
      media: { ...media, revision: 3 },
    }),
  )
  expect(screen.queryByLabelText('选片')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /^分享(影片|给)/ }),
  ).not.toBeInTheDocument()
  expect(screen.queryByLabelText('选择字幕文件')).not.toBeInTheDocument()
  await drop('mine.VTT', 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n对白')
  expect(toast.error).toHaveBeenCalledWith('请先完成当前视频的验证')
  expect(useAppStore.getState().socket?.emitWithAck).not.toHaveBeenCalledWith(
    'sync_subtitle',
    expect.anything(),
  )
})

it('本地文件超过直传上限时只引导成员准备原件，换回小文件可请房主分享', () => {
  useAppStore.setState({
    media: {
      ...media,
      source: {
        kind: 'file',
        file: { ...film, fileSize: MAX_TRANSFER_BYTES + 1 },
      },
    },
  })
  enter(member)
  expect(screen.getByText(/超过直传上限/)).toBeVisible()
  expect(screen.queryByText(/请房主分享给你/)).toBeNull()
  expect(button('打开同一份视频')).toBeEnabled()
  act(() => useAppStore.setState({ media }))
  expect(screen.getByText(/请房主分享给你/)).toBeVisible()
})

it('成员选同片时误选图片或拖入音频，不加载文件或改变匹配状态', async () => {
  useAppStore.setState({ media })
  await act(async () => {
    enter(member)
  })
  emit.mockClear()
  await openMatchingPicker()('photo.png')
  await drop('audio.mp3')
  expect(toast.error).toHaveBeenCalledTimes(2)
  expect(toast.error).toHaveBeenCalledWith('请选择视频文件')
  expect(URL.createObjectURL).not.toHaveBeenCalled()
  expect(sent('report_file_match')).toHaveLength(0)
  expect(sent('publish_file')).toHaveLength(0)
})

it('成员打开错片后可从匹配入口重选，改名的同片只汇报就绪，不发布文件', async () => {
  useAppStore.setState({ media })
  enter(member)
  await drop('wrong.mp4', '22')
  expect(screen.getByText('房主选了本地视频')).toBeVisible()
  expect(emit).toHaveBeenCalledWith('report_file_match', {
    revision: 2,
    matched: false,
  })
  const select = openMatchingPicker()
  await select('copy.mp4')
  showFrame()
  expect(screen.queryByText('房主选了本地视频')).not.toBeInTheDocument()
  expect(emit).toHaveBeenCalledWith('report_file_match', {
    revision: 2,
    matched: true,
    status: 'ready',
    duration: 100,
  })
  expect(sent('publish_file')).toHaveLength(0)
})

it('成员打开同片选择器后接任房主，迟到的文件选择不能自动发布', async () => {
  useAppStore.setState({ media })
  await act(async () => {
    enter(member)
  })
  const select = openMatchingPicker()
  act(() =>
    useAppStore.setState({
      hostId: member.id,
      users: [member],
      media: emptyMedia(3),
    }),
  )
  await select('late.mp4')
  expect(document.querySelector('video')).toBeNull()
  expect(sent('publish_file')).toHaveLength(0)
})

it('在线片只允许房主换片，成员拖入本地视频不能替换播放源', async () => {
  const url = 'https://test.bilivideo.com/video.mp4'
  useAppStore.setState({
    media: {
      ...emptyMedia(3),
      source: {
        kind: 'online',
        player: 'native',
        provider: { id: 'bilibili', name: '哔哩哔哩' },
        videoId: 'BV1WJyFzvEzD',
        title: '影片',
        part: { id: 'p1', label: 'P1', durationSeconds: 100 },
        stream: { version: 1, url },
      },
    },
  })
  enter(member)
  expect(screen.queryByRole('button', { name: '换片' })).not.toBeInTheDocument()
  expect(fileInput()).toBeDisabled()
  await drop('mine.mp4')
  expect(toast.error).toHaveBeenCalledWith('只有房主可以更换在线影片')
  expect(document.querySelector('video')).toHaveAttribute('src', url)
  expect(URL.createObjectURL).not.toHaveBeenCalled()
})

it('房主拖入损坏的字幕时显示行号，保留原片和原字幕', async () => {
  await openFilm()
  browserFeature(HTMLTrackElement.prototype, 'track', { mode: 'hidden' })
  vi.mocked(useAppStore.getState().socket!.emitWithAck).mockResolvedValueOnce({
    success: true,
    chunk: new TextEncoder().encode('WEBVTT'),
  })
  await act(async () =>
    useAppStore.setState({
      media: {
        ...media,
        subtitle: { name: '原轨.srt', version: 'old', size: 6, gzip: false },
      },
    }),
  )
  await drop('损坏.VTT', 'WEBVTT\n00:00:xx.000 --> 00:00:03.000\n坏')
  await vi.waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith('字幕第 2 行前缺少空行'),
  )
  expect(screen.getByLabelText('更换字幕 · 原轨.srt')).toBeVisible()
  expect(document.querySelector('video track')).toHaveAttribute(
    'label',
    '原轨.srt',
  )
  expect(document.querySelector('video')).toHaveAttribute(
    'src',
    'blob:movie.mp4',
  )
  expect(useAppStore.getState().socket?.emitWithAck).not.toHaveBeenCalledWith(
    'sync_subtitle',
    expect.anything(),
  )
})

it.each([
  ['断线并恢复', { connected: false }, { connected: true, requestId: 'back' }],
  ['本次入房发生变化', { requestId: 'again' }, {}],
  ['保留同片的移交再归还', { hostId: member.id }, { hostId: host.id }],
  ['同片版本变化', { media: { ...media, revision: 3 } }, {}],
] as const)(
  '分享面板在%s后不会沿用旧确认，重新打开可发起新邀请',
  async (_, change, recover) => {
    await openFilm()
    const third = {
      ...member,
      id: 'third',
      alias: 'C',
      clientId: 'c',
      username: '丙',
    }
    act(() => useAppStore.setState({ users: [host, member, third] }))
    fireEvent.click(button('分享影片给成员'))
    fireEvent.click(screen.getByLabelText('邀请 丙'))
    act(() => useAppStore.setState(change))
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => useAppStore.setState(recover))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sent('send_transfer_offer')).toHaveLength(0)
    fireEvent.click(button('分享影片给成员'))
    expect(screen.getByLabelText('邀请 丙')).not.toBeChecked()
    fireEvent.click(screen.getByLabelText('邀请 丙'))
    fireEvent.click(button(/邀请 1 位成员/))
    expect(sent('send_transfer_offer')).toHaveLength(1)
    expect(sent('send_transfer_offer')[0]?.[3]).toMatchObject([
      { receiverId: third.id },
    ])
  },
)

it('连续收到移交和归还也必须关闭之前的分享面板', async () => {
  await openFilm()
  const third = {
    ...member,
    id: 'third',
    alias: 'C',
    clientId: 'c',
    username: '丙',
  }
  act(() => useAppStore.setState({ users: [host, member, third] }))
  fireEvent.click(button('分享影片给成员'))
  fireEvent.click(screen.getByLabelText('邀请 丙'))
  act(() => {
    useAppStore.setState({ hostId: member.id })
    useAppStore.setState({ hostId: host.id })
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(sent('send_transfer_offer')).toHaveLength(0)
})

it('房主已勾选的成员在确认前匹配成功，邀请名单立即剔除该成员', async () => {
  await openFilm()
  const third = {
    ...member,
    id: 'third',
    alias: 'C',
    clientId: 'c',
    username: '丙',
    matchedRevision: 2,
  }
  act(() => useAppStore.setState({ users: [host, member, third] }))
  fireEvent.click(button(/分享影片/))
  const picker = within(screen.getByRole('dialog'))
  expect(picker.getByLabelText('邀请 乙')).not.toBeChecked()
  fireEvent.click(picker.getByLabelText('邀请 乙'))
  act(() =>
    useAppStore.setState({
      users: [host, { ...member, matchedRevision: 2 }, third],
    }),
  )
  expect(picker.getAllByText('已匹配')).toHaveLength(2)
  const send = picker.getByRole('button', { name: '邀请 0 位成员' })
  expect(send).toBeDisabled()
  fireEvent.click(send)
  cancelDialog()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /^分享(影片|给)/ }),
  ).not.toBeInTheDocument()
  expect(sent('send_transfer_offer')).toHaveLength(0)
})

it('分享卡过高才自动放大，手动还原后同一笔不再顶开，新邀请可再次放大', async () => {
  await openFilm()
  const panel = screen.getByLabelText('房间面板')
  const expand = button('放大聊天区')
  browserFeature(expand, 'offsetWidth', 64)
  const log = screen.getByRole('log')
  browserFeature(log, 'clientHeight', 180)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return new DOMRect(0, 0, 320, this === log ? 180 : 220)
    },
  )
  const offer = (card: ShareMessage) =>
    act(() => useAppStore.setState({ messages: [card] }))
  offer(invitation)
  expect(panel).toHaveAttribute('data-expanded', 'true')
  fireEvent.click(button('还原播放区'))
  offer({ ...invitation, state: { status: 'accepted' } })
  expect(panel).toHaveAttribute('data-expanded', 'false')
  const next = { ...invitation, id: 'next', transferId: 'retry' }
  offer(next)
  expect(panel).toHaveAttribute('data-expanded', 'true')
  offer({ ...next, state: { status: 'rejected' } })
  expect(panel).toHaveAttribute('data-expanded', 'false')
  fireEvent.click(expand)
  offer(invitation)
  offer({ ...invitation, state: { status: 'completed' } })
  expect(panel).toHaveAttribute('data-expanded', 'true')
})

it('公开分享卡不会打断成员，私有邀请到达才自动展开聊天并允许拒绝', async () => {
  await act(async () => {
    enter(member)
  })
  const panel = screen.getByLabelText('房间面板')
  fireEvent.click(button('成员 · 2'))
  fireEvent.click(screen.getByLabelText('收起房间侧栏'))
  act(() => useAppStore.setState({ media, messages: [invitation] }))
  expect(panel).toHaveAttribute('data-open', 'false')
  expect(panel).toHaveAttribute('data-tab', 'users')
  expect(screen.queryByRole('button', { name: '拒绝' })).not.toBeInTheDocument()
  act(() =>
    useAppStore.setState({
      transferOffer: {
        id: invitation.transferId,
        receiverId: member.id,
        file: {
          name: film.fileName,
          size: film.fileSize,
          type: 'video/mp4',
          sha256: film.fileHash,
        },
        revision: media.revision,
      },
    }),
  )
  expect(panel).toHaveAttribute('data-open', 'true')
  expect(panel).toHaveAttribute('data-tab', 'chat')
  fireEvent.click(button('拒绝'))
  expect(emit).toHaveBeenCalledWith('end_transfer', invitation.transferId, {
    status: 'rejected',
  })
})

it('成员从匹配画面查看分享，展开聊天并聚焦自己的那张邀请卡', async () => {
  const other = {
    ...invitation,
    id: 'another',
    transferId: 'another-transfer',
    recipient: '丙',
    recipientClientId: 'c',
  }
  useAppStore.setState({ media, messages: [other, invitation] })
  await act(async () => {
    enter(member)
  })
  fireEvent.click(button('成员 · 2'))
  fireEvent.click(screen.getByLabelText('收起房间侧栏'))
  fireEvent.click(button('查看视频分享'))
  const panel = screen.getByLabelText('房间面板')
  expect(panel).toHaveAttribute('data-open', 'true')
  expect(panel).toHaveAttribute('data-tab', 'chat')
  expect(screen.getByLabelText(/文件传输，分享给 乙/)).toHaveFocus()
})

it('全屏退出受阻时查看邀请，保留收起的侧栏并提示先退出全屏', async () => {
  useAppStore.setState({ media, messages: [invitation] })
  await act(async () => {
    enter(member)
  })
  fireEvent.click(screen.getByLabelText('收起房间侧栏'))
  browserFeature(document, 'fullscreenElement', screen.getByRole('main'))
  browserFeature(
    document,
    'exitFullscreen',
    vi.fn().mockRejectedValue(new Error('blocked')),
  )
  await act(async () => {
    fireEvent.click(button('查看视频分享'))
  })
  expect(toast.error).toHaveBeenCalledWith('请先退出全屏查看分享')
  expect(screen.getByLabelText('房间面板')).toHaveAttribute(
    'data-open',
    'false',
  )
  expect(screen.getByLabelText(/文件传输，分享给 乙/)).not.toHaveFocus()
})

it('首页确认的原片在发布前重新入房，必须手动重试才可使用新连接发布', async () => {
  useAppStore.setState({
    quickStart: {
      requestId: 'entered',
      revision: 0,
      candidate: { kind: 'file', file: new File(['x'], '首页片.mp4') },
    },
  })
  enter()
  await screen.findByText('首页片.mp4')
  act(() => useAppStore.setState({ requestId: 'rejoined' }))
  showFrame()
  expect(sent('publish_file')).toHaveLength(0)
  expect(screen.getByText(/影片还未放入房间/)).toBeVisible()
  await act(async () => {
    fireEvent.click(button('重试'))
  })
  showFrame()
  expect(sent('publish_file')).toEqual([
    [
      'publish_file',
      expect.objectContaining({ requestId: 'rejoined', revision: 0 }),
      expect.any(Function),
    ],
  ])
})

function renderGate() {
  const requestRoom = vi.fn()
  const release = vi.fn()
  useAppStore.setState({
    connect: vi.fn(),
    visitRoom: vi.fn(() => release),
    requestRoom,
    autoJoining: true,
  })
  function Target() {
    const { pathname, search, hash } = useLocation()
    return <output>{pathname + search + hash}</output>
  }
  render(
    <MemoryRouter initialEntries={['/room/ABCDE#token=old']}>
      <Routes>
        <Route path="/room/NEXT1" element={<Target />} />
        <Route path="/room/:roomId" element={<RoomPage />} />
        <Route path="/" element={<p>首页</p>} />
      </Routes>
    </MemoryRouter>,
  )
  return { requestRoom, release }
}

it('自动回房未完成时可返回首页并结束本次访问，之后的旧错误不触发建房', async () => {
  const { requestRoom, release } = renderGate()
  expect(screen.getByText('正在进入房间…')).toBeVisible()
  fireEvent.click(button('返回首页'))
  expect(await screen.findByText('首页')).toBeVisible()
  expect(release).toHaveBeenCalledOnce()
  act(() =>
    useAppStore.setState({
      autoError: { success: false, code: 'room_missing', error: '旧场已结束' },
    }),
  )
  expect(screen.queryByText('立即新建房间')).toBeNull()
  expect(requestRoom).not.toHaveBeenCalled()
})

it('失效邀请新建房间时保留昵称，失败可重试，成功后只使用新房号与场次', async () => {
  saveNickname('小林')
  onTestFinished(() => localStorage.removeItem('lp_username'))
  const { requestRoom } = renderGate()
  act(() =>
    useAppStore.setState({
      autoJoining: false,
      autoError: { success: false, code: 'room_missing', error: '旧场已结束' },
    }),
  )
  requestRoom.mockResolvedValueOnce({
    success: false,
    code: 'timeout',
    error: '建房超时',
  })
  const create = button('立即新建房间')
  await act(async () => {
    fireEvent.click(create)
  })
  expect(toast.error).toHaveBeenCalledWith('建房超时')
  expect(create).toBeEnabled()
  expect(requestRoom).toHaveBeenCalledExactlyOnceWith({
    kind: 'create',
    input: { username: '小林', roomName: '小林的房间' },
  })
  let complete!: (result: unknown) => void
  requestRoom.mockReturnValueOnce(
    new Promise(resolve => {
      complete = resolve
    }),
  )
  fireEvent.click(create)
  expect(create).toBeDisabled()
  expect(button('回到首页')).toBeDisabled()
  fireEvent.click(create)
  await act(async () =>
    complete({ success: true, roomId: 'NEXT1', instanceId: 'new-session' }),
  )
  expect(screen.getByText('/room/NEXT1?session=new-session')).toBeVisible()
  expect(requestRoom).toHaveBeenCalledTimes(2)
})

it('成员只在本人在线且房主未确认回房时看到保留位置，移除时带真实原因返回首页', async () => {
  enter(member)
  const pending = { ...host, awaitingReceipt: true as const }
  act(() =>
    useAppStore.setState({
      users: [pending, member],
      media: {
        ...media,
        playback: {
          revision: 2,
          sequence: 1,
          state: 'paused',
          kind: 'pause',
          timestamp: 65,
          rate: 1,
          sampledAt: 10,
          lastSeek: null,
        },
      },
    }),
  )
  expect(screen.getByText(/已暂停在 01:05/)).toBeVisible()
  act(() => useAppStore.setState({ connected: false }))
  expect(screen.queryByText(/房主暂时离线/)).toBeNull()
  act(() => useAppStore.setState({ connected: true, users: [host, member] }))
  expect(screen.queryByText(/房主暂时离线/)).toBeNull()
  act(() => useAppStore.setState({ kicked: '您已被房主移出房间' }))
  expect(await screen.findByText('首页')).toBeVisible()
  expect(toast.error).toHaveBeenCalledWith(
    '您已被房主移出房间',
    expect.anything(),
  )
})

it('已打开的影片不会被空文件替换，也不会向其他成员发出换片通知', async () => {
  await openFilm()
  await drop('empty.mp4', '')
  expect(toast.error).toHaveBeenCalledWith('请选择非空视频文件')
  expect(sent('publish_file')).toHaveLength(0)
  expect(document.querySelector('video')).toHaveAttribute(
    'src',
    'blob:movie.mp4',
  )
})
