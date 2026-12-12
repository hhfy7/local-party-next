import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyMedia, type User } from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { RoomPage } from './RoomPage'

const host = { id: 'host', clientId: 'a', roomId: 'ABCDE', username: '甲' }
const member = { id: 'guest', clientId: 'b', roomId: 'ABCDE', username: '乙' }
const film = { fileHash: 'a'.repeat(64), fileName: 'movie.mp4', fileSize: 1 }
const media = {
  ...emptyMedia(2),
  source: { kind: 'file' as const, file: film },
}
const emit = vi.fn()
vi.mock('@/features/player/videoIdentity', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/player/videoIdentity')>()),
  readVideoIdentity: vi.fn(async (file: File) => ({
    ...film,
    fileName: file.name,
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
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true
    },
    close(this: HTMLDialogElement) {
      this.open = false
    },
  })
})
afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  emit.mockClear()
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
  const change = (state: Partial<User>) =>
    act(() =>
      useAppStore.setState({
        media,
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
})

it('P1-02 / P1-03 拖入文件待首帧后发布，发送分享前核实名单，确认离开才结束邀请', async () => {
  const { container } = enter()
  const drop = (name: string) =>
    fireEvent.drop(container.querySelector('.stage-frame')!, {
      dataTransfer: { files: [new File(['1'], name)] },
    })
  await act(async () => {
    drop('movie.mp4')
  })
  const video = container.querySelector('video')!
  expect(video).toHaveAttribute('src', 'blob:movie.mp4')
  expect(emit).not.toHaveBeenCalledWith('publish_file', expect.anything())
  Object.defineProperty(video, 'readyState', { value: 2 })
  fireEvent.loadedData(video)
  expect(emit).toHaveBeenCalledWith('publish_file', {
    requestId: 'entered',
    file: film,
    revision: 0,
  })
  act(() => useAppStore.setState({ media }))
  drop('next.mp4')
  fireEvent.click(screen.getByRole('button', { name: '返回' }))
  expect(video).toHaveAttribute('src', 'blob:movie.mp4')
  fireEvent.click(screen.getByRole('button', { name: /分享影片/ }))
  expect(screen.getByLabelText('邀请 乙')).toBeChecked()
  expect(
    emit.mock.calls.some(([event]) => event === 'send_transfer_offer'),
  ).toBe(false)
  fireEvent.click(screen.getByText('邀请 1 位成员'))
  expect(
    emit.mock.calls.filter(([event]) => event === 'send_transfer_offer'),
  ).toHaveLength(1)
  fireEvent.click(screen.getByLabelText('离开房间'))
  expect(screen.getByRole('dialog')).toHaveTextContent('取消正在进行的传输')
  fireEvent.click(screen.getByText('返回'))
  expect(screen.getByRole('heading', { level: 1 })).toBeVisible()
  fireEvent.click(screen.getByLabelText('离开房间'))
  fireEvent.click(screen.getByText('确认离开'))
  expect(await screen.findByText('首页')).toBeVisible()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:movie.mp4')
})
