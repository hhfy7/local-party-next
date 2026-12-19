import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyMedia, type RoomMedia } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { UpNext } from '../UpNext'
import { type QueuedMovie, useUpNext } from '../useUpNext'

const part = { id: 'p1', label: 'P1 · 序章', durationSeconds: 12 }
const video = {
  provider: { id: 'bilibili', name: '哔哩哔哩' },
  videoId: 'BV1PnnK61E6r',
  title: '短片',
} as const
const preview = { ...video, parts: [part], partLabel: '分 P' }
const movie: QueuedMovie = {
  kind: 'online',
  video: preview,
  part,
}
const local = (file: File): QueuedMovie => ({
  kind: 'file',
  file,
  handle: undefined,
})
const host = { id: 'host', clientId: '1', username: '房主', roomId: 'ABCDE' }
const openFile = vi.fn()

function HostQueue({ file }: { file: File }) {
  const queue = useUpNext(true, null)
  return (
    <div className="cinema-main">
      <button className="replace-tool" onClick={() => queue.add(local(file))}>
        加入待播
      </button>
      {queue.items.length > 0 && (
        <UpNext queue={queue} openFile={openFile} disabled={false} />
      )}
    </div>
  )
}

beforeEach(() => {
  useAppStore.setState({
    connected: true,
    hostId: host.id,
    currentUser: host,
    requestId: 'joined',
    instanceId: 'room',
    media: {
      ...emptyMedia(1),
      source: {
        ...video,
        kind: 'online',
        player: 'native',
        part,
        stream: { version: 1, url: 'fixture' },
      },
    },
    socket: { id: host.id, connected: true } as ReturnType<
      typeof useAppStore.getState
    >['socket'],
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
  openFile.mockReset()
})

it('同一批加入相同视频和分 P 只记一次，移除后迟到的置顶不会把旧目标放回', () => {
  const { result } = renderHook(() => useUpNext(true, null))
  act(() => {
    result.current.add(movie)
    result.current.add({ ...movie })
    result.current.add({
      kind: 'online',
      video: preview,
      part: { ...part, id: 'p2', label: 'P2 · 下一集' },
    })
  })
  expect(result.current.items).toHaveLength(2)
  const first = result.current.items[0]
  if (!first) throw new Error('待播影片缺失')
  act(() => {
    result.current.remove(first)
    result.current.first(first)
  })
  expect(result.current.items).toHaveLength(1)
  expect(result.current.items[0]).toMatchObject({ part: { id: 'p2' } })
})

it('本地同名文件只移除已发布的原件，交出房主后列表清空', () => {
  const original = new File(['A'], '同名.mp4')
  const copy = new File(['B'], '同名.mp4')
  const initialProps: { host: boolean; published: File | null } = {
    host: true,
    published: null,
  }
  const { result, rerender } = renderHook(
    ({ host, published }) => useUpNext(host, published),
    { initialProps },
  )
  act(() => {
    result.current.add(local(original))
    result.current.add(local(copy))
  })
  const second = result.current.items[1]
  expect(result.current.items).toHaveLength(2)
  rerender({ host: true, published: original })
  expect(result.current.items).toEqual([second])
  rerender({ host: false, published: null })
  act(() => result.current.add(movie))
  expect(result.current.items).toEqual([])
})

it('预读已失效的本地待播文件时仍保留原片、顺序和重选入口', async () => {
  const file = new File(['A'], '已移动.mp4')
  const probe = vi.spyOn(file, 'slice').mockImplementation(() => {
    throw new Error('文件已移动')
  })
  const original = useAppStore.getState().media
  render(<HostQueue file={file} />)
  fireEvent.click(screen.getByText('加入待播'))
  fireEvent.click(screen.getByRole('button', { name: '待播 1' }))
  expect(screen.getByText('关闭')).toHaveFocus()
  expect(probe).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('确认换片'))
  expect(await screen.findByRole('alert')).toHaveTextContent('无法读取原文件')
  expect(screen.getByRole('listitem')).toHaveTextContent('已移动.mp4')
  expect(screen.getByRole('button', { name: '移除 已移动.mp4' })).toBeEnabled()
  expect(useAppStore.getState().media).toBe(original)
  expect(openFile).not.toHaveBeenCalled()
})

it('确认时交出房主权限，文件预读完成也不能打开', async () => {
  const file = new File(['A'], '原件.mp4')
  let complete!: (data: ArrayBuffer) => void
  const probe = new Promise<ArrayBuffer>(resolve => {
    complete = resolve
  })
  vi.spyOn(file, 'slice').mockReturnValue(
    Object.assign(new Blob(), {
      arrayBuffer: () => probe,
    }),
  )
  render(<HostQueue file={file} />)
  fireEvent.click(screen.getByText('加入待播'))
  fireEvent.click(screen.getByRole('button', { name: '待播 1' }))
  fireEvent.click(screen.getByText('确认换片'))
  expect(screen.getByText('正在确认…')).toBeDisabled()
  act(() => useAppStore.setState({ hostId: 'other' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  await act(async () => {
    complete(new ArrayBuffer(1))
    await probe
  })
  expect(openFile).not.toHaveBeenCalled()
})

it('仅在没有可继续的连播、没有其他输入时，片尾询问一次', () => {
  render(<HostQueue file={new File(['A'], '下部.mp4')} />)
  fireEvent.click(screen.getByText('加入待播'))
  const update = (ended: boolean, nextTitle?: string) => {
    const media: RoomMedia = {
      ...emptyMedia(1),
      source: {
        kind: 'online',
        player: 'native',
        ...video,
        part,
        stream: { version: 1, url: 'fixture' },
        series: {
          startRevision: 1,
          index: nextTitle ? 0 : 1,
          total: 2,
          ...(nextTitle && { nextTitle }),
        },
      },
      playback: {
        revision: 1,
        sequence: 5,
        timestamp: 12,
        lastSeek: null,
        sampledAt: 5000,
        rate: 1,
        kind: ended ? 'ended' : 'play',
        state: ended ? 'ended' : 'playing',
      },
    }
    act(() => useAppStore.setState({ media }))
  }
  update(true, '第二集')
  expect(screen.queryByRole('dialog')).toBeNull()
  update(false)
  const input = render(<input aria-label="草稿" />)
  screen.getByLabelText('草稿').focus()
  update(true)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByLabelText('草稿')).toHaveFocus()
  input.unmount()
  update(false)
  update(true)
  fireEvent.click(screen.getByText('稍后再说'))
  update(true)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(openFile).not.toHaveBeenCalled()
})
