import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyMedia, type RoomMedia } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { UpNext } from '../UpNext'
import { queuedStart } from '../episodeSelection'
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
const host = {
  id: 'host',
  alias: 'A',
  clientId: '1',
  username: '房主',
  roomId: 'ABCDE',
}
const openFile = vi.fn()

function HostQueue({ file, more = [] }: { file: File; more?: QueuedMovie[] }) {
  const queue = useUpNext(true, null)
  return (
    <div className="cinema-main">
      <button
        className="replace-tool"
        onClick={() => [local(file), ...more].forEach(queue.add)}
      >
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

describe('待播确认时复核连播范围', () => {
  const episodes = [1, 2, 3].map(cid => ({
    videoId: 'BV1PnnK61E6' + cid,
    cid,
    title: '第' + cid + '集',
    part,
  }))
  const series = (items = episodes, index = 0) => ({
    ...preview,
    videoId: items[index]!.videoId,
    collection: { title: '合集', index, episodes: items },
  })
  const changed = (index: number) =>
    episodes.map((e, i) => (i === index ? { ...e, cid: 4 } : e))

  it('房主预览后作者追加或删除了分 P，不能按旧的范围直接连播', () => {
    const multi = (count: number) => ({
      ...preview,
      parts: Array.from({ length: count }, (_, i) => ({
        ...part,
        id: 'p' + (i + 1),
      })),
    })
    const queued = multi(3)
    expect(queuedStart(queued, multi(3), 1, true)).toBe(1)
    expect(queuedStart(queued, multi(4), 1, true)).toBe(-1)
    expect(queuedStart(queued, multi(2), 1, true)).toBe(-1)
  })

  it('原视频仍可用但合集目录已下架，不得退回单视频的分 P 连播', () => {
    const queued = series()
    const latest = { ...preview, videoId: queued.videoId }
    expect(queuedStart(queued, latest, 0, true)).toBe(-1)
  })

  it('合集连播允许起点前的集数更新，起点或后续集更换 CID 必须重新确认', () => {
    expect(queuedStart(series(), series(changed(0)), 1, true)).toBe(1)
    expect(queuedStart(series(), series(changed(1)), 1, true)).toBe(-1)
    expect(queuedStart(series(), series(changed(2)), 1, true)).toBe(-1)
  })

  it('单播链接指向的原集时允许目录调序，不能改用另一集的同名分 P', () => {
    const reversed = [...episodes].reverse()
    expect(queuedStart(series(), series(reversed, 2), 0, false)).toBe(2)
    expect(queuedStart(series(), series(changed(0)), 0, false)).toBe(-1)
  })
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

it.each(['交出房主权限', '房间断线', '切换影片', '重新进房'])(
  '确认时%s，文件预读完成也不能打开',
  async change => {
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
    act(() => {
      if (change === '交出房主权限') useAppStore.setState({ hostId: 'other' })
      if (change === '房间断线') useAppStore.setState({ connected: false })
      if (change === '切换影片') useAppStore.setState({ media: emptyMedia(2) })
      if (change === '重新进房') useAppStore.setState({ requestId: 'rejoined' })
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => {
      complete(new ArrayBuffer(1))
      await probe
    })
    expect(openFile).not.toHaveBeenCalled()
  },
)

it.each(['已是当前影片', '尚未发布'])(
  '待播本地文件%s，只有确认同片时才立即移除队首',
  async status => {
    const file = new File(['A'], '原件.mp4')
    const same = status === '已是当前影片'
    openFile.mockResolvedValueOnce(same ? 'same' : undefined)
    render(<HostQueue file={file} more={[movie]} />)
    fireEvent.click(screen.getByText('加入待播'))
    fireEvent.click(screen.getByLabelText('待播 2'))
    await act(async () => {
      fireEvent.click(screen.getByText('确认换片'))
    })
    expect(openFile).toHaveBeenCalledExactlyOnceWith(
      file,
      undefined,
      expect.objectContaining({ requestId: 'joined', revision: 1 }),
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByLabelText(same ? '待播 1' : '待播 2')).toHaveAttribute(
      'title',
      expect.stringContaining(same ? '下一部 · 短片' : '下一部 · 原件.mp4'),
    )
  },
)

it('房主重新入房时撤销正在识别的待播确认，保留队首，旧结果不能触发换片', async () => {
  let resolve!: (reply: unknown) => void
  const pending = new Promise(done => {
    resolve = done
  })
  const emitWithAck = vi.fn().mockReturnValueOnce(pending)
  Object.assign(useAppStore.getState().socket!, {
    timeout: vi.fn().mockReturnThis(),
    emitWithAck,
  })
  render(<HostQueue file={new File(['A'], '原件.mp4')} more={[movie]} />)
  fireEvent.click(screen.getByText('加入待播'))
  fireEvent.click(screen.getByLabelText('待播 2'))
  fireEvent.click(screen.getByLabelText('置顶 短片'))
  fireEvent.click(screen.getByText('确认换片'))
  expect(screen.getByLabelText('移除 短片')).toBeDisabled()
  expect(screen.getByLabelText('置顶 原件.mp4')).toBeDisabled()
  act(() => useAppStore.setState({ requestId: 'rejoined' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByLabelText('待播 2'))
  await act(async () => {
    resolve({ success: true, candidate: { ...preview, candidateId: 'old' } })
    await pending
  })
  expect(emitWithAck.mock.calls.map(([event]) => event)).toEqual([
    'identify_video',
  ])
  expect(screen.getByText('确认换片')).toHaveAttribute('title', '短片')
  expect(screen.getByLabelText('移除 短片')).toBeEnabled()
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
})

function playback(ended: boolean, nextTitle?: string) {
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

it('仅在没有可继续的连播、没有其他输入时，片尾询问一次', () => {
  render(<HostQueue file={new File(['A'], '下部.mp4')} />)
  fireEvent.click(screen.getByText('加入待播'))
  playback(true, '第二集')
  expect(screen.queryByRole('dialog')).toBeNull()
  playback(false)
  const input = render(<input aria-label="草稿" />)
  screen.getByLabelText('草稿').focus()
  playback(true)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByLabelText('草稿')).toHaveFocus()
  input.unmount()
  playback(false)
  playback(true)
  fireEvent.click(screen.getByText('稍后再说'))
  playback(true)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(openFile).not.toHaveBeenCalled()
})

it('置顶改变下一部，移除后焦点留在相邻影片，清空后回到选片入口', () => {
  render(
    <HostQueue
      file={new File(['1'], '甲.mp4')}
      more={[movie, local(new File(['2'], '乙.mp4'))]}
    />,
  )
  const add = screen.getByText('加入待播')
  fireEvent.click(add)
  fireEvent.click(screen.getByLabelText('待播 3'))
  fireEvent.click(screen.getByLabelText('置顶 乙.mp4'))
  expect(screen.getByRole('status')).toHaveTextContent(
    '乙.mp4已置顶，下一部是乙.mp4',
  )
  expect(screen.getByRole('list').firstElementChild).toHaveFocus()
  expect(screen.getByText('确认换片')).toHaveAttribute('title', '乙.mp4')
  fireEvent.click(screen.getByLabelText('移除 乙.mp4'))
  expect(screen.getByText('确认换片')).toHaveAttribute('title', '甲.mp4')
  expect(document.activeElement).toHaveTextContent('甲.mp4')
  fireEvent.click(screen.getByLabelText('移除 短片'))
  expect(document.activeElement).toHaveTextContent('甲.mp4')
  fireEvent.click(screen.getByLabelText('移除 甲.mp4'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(add).toHaveFocus()
  expect(openFile).not.toHaveBeenCalled()
})

it('待播分集消失或换片被拒绝时保留队首，成功重试只用新候选且只移除已选影片', async () => {
  const identify = (candidateId: string, parts = [part]) => ({
    success: true,
    candidate: { ...preview, candidateId, parts },
  })
  const emitWithAck = vi
    .fn()
    .mockResolvedValueOnce(identify('wrong', [{ ...part, id: 'p2' }]))
    .mockResolvedValueOnce(identify('expired'))
    .mockResolvedValueOnce({ success: false, error: '候选过期' })
    .mockResolvedValueOnce(identify('fresh'))
    .mockResolvedValueOnce({ success: true })
  Object.assign(useAppStore.getState().socket!, {
    timeout: vi.fn().mockReturnThis(),
    emitWithAck,
  })
  render(<HostQueue file={new File(['1'], '片尾.mp4')} more={[movie]} />)
  fireEvent.click(screen.getByText('加入待播'))
  fireEvent.click(screen.getByLabelText('待播 2'))
  fireEvent.click(screen.getByLabelText('置顶 短片'))
  const confirm = screen.getByText('确认换片')
  fireEvent.click(confirm)
  expect(await screen.findByRole('alert')).toHaveTextContent('这个分集已不可用')
  expect(emitWithAck.mock.calls.map(([event]) => event)).toEqual([
    'identify_video',
  ])
  fireEvent.click(confirm)
  expect(await screen.findByText('候选过期')).toBeVisible()
  expect(confirm).toHaveAttribute('title', '短片')
  fireEvent.click(confirm)
  expect(await screen.findByLabelText('待播 1')).toHaveAttribute(
    'title',
    '下一部 · 片尾.mp4',
  )
  expect(
    emitWithAck.mock.calls
      .filter(([event]) => event === 'select_video')
      .map(([, payload]) => payload),
  ).toEqual([
    { candidateId: 'expired', partId: 'p1', revision: 1 },
    { candidateId: 'fresh', partId: 'p1', revision: 1 },
  ])
})

it.each(['选片', '聊天推荐', '确认直传', '编辑成员'])(
  '%s操作期间播完不弹待播，操作结束后须再次播完才询问',
  task => {
    render(<HostQueue file={new File(['A'], '下部.mp4')} />)
    fireEvent.click(screen.getByText('加入待播'))
    const panel = render(
      task === '选片' ? (
        <section data-source-picker="" />
      ) : task === '聊天推荐' ? (
        <article className="recommendation" data-selecting="" />
      ) : task === '确认直传' ? (
        <section className="transfer-confirm" />
      ) : (
        <article className="member-card">
          <form />
        </article>
      ),
    )
    playback(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    panel.unmount()
    playback(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    playback(false)
    playback(true)
    expect(screen.getByText('这部看完了，接着看？')).toBeVisible()
    expect(openFile).not.toHaveBeenCalled()
  },
)

it('拖回正片撤下片尾询问，手动打开的待播列表不受播放状态影响', () => {
  render(<HostQueue file={new File(['A'], '下部.mp4')} />)
  fireEvent.click(screen.getByText('加入待播'))
  playback(true)
  expect(screen.getByText('稍后再说')).toBeVisible()
  playback(false)
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByLabelText('待播 1'))
  playback(true)
  playback(false)
  expect(screen.getByText('待播列表')).toBeVisible()
  expect(openFile).not.toHaveBeenCalled()
})

it.each(['identify_video', 'select_video'])(
  '待播影片 %s 超时后队列可编辑，改选其他影片时清除旧错误',
  async event => {
    const emitWithAck = vi.fn()
    if (event === 'select_video')
      emitWithAck.mockResolvedValueOnce({
        success: true,
        candidate: { ...preview, candidateId: 'fresh' },
      })
    emitWithAck.mockRejectedValueOnce(new Error('timeout'))
    Object.assign(useAppStore.getState().socket!, {
      timeout: vi.fn().mockReturnThis(),
      emitWithAck,
    })
    render(<HostQueue file={new File(['A'], '原件.mp4')} more={[movie]} />)
    fireEvent.click(screen.getByText('加入待播'))
    fireEvent.click(screen.getByLabelText('待播 2'))
    fireEvent.click(screen.getByLabelText('置顶 短片'))
    fireEvent.click(screen.getByText('确认换片'))
    expect(await screen.findByRole('alert')).toHaveTextContent('无法确认选片')
    expect(emitWithAck.mock.lastCall?.[0]).toBe(event)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    fireEvent.click(screen.getByLabelText('置顶 原件.mp4'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('确认换片')).toHaveAttribute('title', '原件.mp4')
  },
)
