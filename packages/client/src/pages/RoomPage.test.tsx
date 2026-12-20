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
import { emptyMedia, type ShareMessage, type User } from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { RoomPage } from './RoomPage'

const host = { id: 'host', clientId: 'a', roomId: 'ABCDE', username: '甲' }
const member = { id: 'guest', clientId: 'b', roomId: 'ABCDE', username: '乙' }
const film = { fileHash: 'a'.repeat(64), fileName: 'movie.mp4', fileSize: 1 }
const media = {
  ...emptyMedia(2),
  source: { kind: 'file' as const, file: film },
}
const invitation: ShareMessage = {
  type: 'share',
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
  fireEvent.click(button('打开同一文件'))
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
  expect(emit).toHaveBeenCalledWith('publish_file', {
    requestId: 'entered',
    file: film,
    revision: 0,
  })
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
  fireEvent.click(button('粘贴选片'))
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

it('房主确认拖入的新片后撤回原片，等新版本的首帧就绪再发布', async () => {
  await openFilm()
  await drop('new.mp4', '22')
  expect(screen.getByRole('dialog')).toHaveTextContent('new.mp4')
  expect(sent('publish_file')).toHaveLength(0)
  await confirmReplacement()
  expect(emit).toHaveBeenCalledWith('publish_file', {
    requestId: 'entered',
    revision: 2,
    file: null,
  })
  fireEvent.click(button('换片'))
  act(() => useAppStore.setState({ media: emptyMedia(3) }))
  expect(screen.getByRole('region', { name: '选片' })).toBeVisible()
  expect(sent('publish_file')).toHaveLength(1)
  showFrame()
  expect(sent('publish_file')).toHaveLength(2)
  const file = { ...film, fileName: 'new.mp4', fileSize: 2 }
  expect(emit).toHaveBeenCalledWith('publish_file', {
    requestId: 'entered',
    revision: 3,
    file,
  })
  // Even the expected revision cannot keep a draft over a different file.
  act(() =>
    useAppStore.setState({
      media: {
        ...emptyMedia(4),
        source: { kind: 'file', file: { ...file, fileHash: 'b'.repeat(64) } },
      },
    }),
  )
  expect(screen.queryByRole('region', { name: '选片' })).toBeNull()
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

it.each(['清聊', '移交房主', '分 P 已失效'])(
  '推荐放入房间时%s，不使用迟到或不匹配的候选',
  async reason => {
    enter()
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
    fireEvent.click(button('放入房间'))
    expect(ack).toHaveBeenCalledWith(
      'identify_video',
      'https://www.bilibili.com/video/' + videoId + '/',
    )
    await act(async () => {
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
    else expect(screen.queryByRole('button', { name: '放入房间' })).toBeNull()
    expect(ack).toHaveBeenCalledOnce()
  },
)

it('聊天推荐不能覆盖换片草稿，清除原消息后关闭对应预览', async () => {
  await openFilm()
  fireEvent.click(button('换片'))
  fireEvent.click(button('粘贴选片'))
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
  expect(screen.getByText('与房主匹配影片')).toBeVisible()
  expect(emit).toHaveBeenCalledWith('report_file_match', {
    revision: 2,
    matched: false,
  })
  const select = openMatchingPicker()
  await select('copy.mp4')
  showFrame()
  expect(screen.queryByText('与房主匹配影片')).not.toBeInTheDocument()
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

it('房主已勾选的成员在确认前匹配成功，邀请名单立即剔除该成员', async () => {
  await openFilm()
  const third = {
    ...member,
    id: 'third',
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
  fireEvent.click(button('查看影片邀请'))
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
    fireEvent.click(button('查看影片邀请'))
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
    ],
  ])
})
