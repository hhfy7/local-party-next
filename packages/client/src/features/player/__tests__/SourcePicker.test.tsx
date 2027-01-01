import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyMedia } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { useSourcePicker } from '../useSourcePicker'
import { useUpNext } from '../useUpNext'
import { SourcePicker } from '../SourcePicker'
import { InitialSelection } from '../InitialSelection'

const emitWithAck = vi.fn()
const link = 'https://www.bilibili.com/video/BV1PnnK61E6r'
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(350)
  })
const candidate = {
  success: true,
  candidate: {
    videoId: 'BV1PnnK61E6r',
    candidateId: 'review',
    provider: { id: 'bilibili', name: '哔哩哔哩' },
    partLabel: '分集',
    title: '预览影片',
    coverUrl: 'https://i0.hdslb.com/preview.jpg',
    selectedPartId: 'p1',
    parts: [
      { id: 'p1', durationSeconds: 10, label: '第一集' },
      { id: 'p2', durationSeconds: 20, label: '第二集' },
    ],
  },
}
const part = candidate.candidate.parts[0]!
const first = { videoId: 'BV1PnnK61E6r', cid: 101, title: '预览影片', part }
const second = { videoId: 'BV1PnnK61E6s', cid: 201, title: '续集', part }
function series(candidateId: string, episodes = [first, second]) {
  return {
    success: true,
    candidate: {
      ...candidate.candidate,
      candidateId,
      collection: {
        title: '测试合集',
        index: episodes.indexOf(first),
        episodes,
      },
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  useAppStore.setState({
    connected: true,
    requestId: 'joined',
    instanceId: 'room',
    hostId: 'host',
    currentUser: {
      id: 'host',
      alias: 'A',
      clientId: '1',
      username: '房主',
      roomId: 'ABCDE',
    },
    media: emptyMedia(1),
    socket: {
      connected: true,
      id: 'host',
      timeout: () => ({ emitWithAck }),
    } as unknown as ReturnType<typeof useAppStore.getState>['socket'],
  })
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(navigator, 'clipboard')
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
  vi.useRealTimers()
  emitWithAck.mockReset()
})

function startOnline(preview = true) {
  const summary = { ...first, multiple: true, multiPart: true }
  const start = {
    candidate: {
      kind: 'online' as const,
      url: link,
      ...(preview && { summary }),
    },
    requestId: 'joined',
    revision: 1,
  }
  useAppStore.setState({ quickStart: start })
  const chooseAgain = vi.fn()
  render(
    <InitialSelection
      start={start}
      openFile={vi.fn()}
      chooseAgain={chooseAgain}
    />,
  )
  return chooseAgain
}

it('首页快捷建房断线后只在手动重试时重新识别，旧候选迟到不能覆盖新合集的起点', async () => {
  let old!: (value: unknown) => void
  emitWithAck
    .mockReturnValueOnce(
      new Promise(resolve => {
        old = resolve
      }),
    )
    .mockResolvedValueOnce(series('new', [second, first]))
    .mockResolvedValueOnce({ success: true })
  startOnline()
  await settle()
  expect(screen.getByText(first.title)).toBeVisible()
  expect(emitWithAck).toHaveBeenCalledExactlyOnceWith(
    'identify_video',
    link + '/',
  )
  act(() => useAppStore.setState({ connected: false }))
  const retry = screen.getByRole('button', { name: '重试' })
  expect(retry).toBeDisabled()
  act(() => useAppStore.setState({ connected: true, requestId: 'new-join' }))
  await settle()
  expect(screen.getByRole('alert')).toHaveTextContent('连接已恢复')
  expect(emitWithAck).toHaveBeenCalledOnce()
  fireEvent.click(retry)
  await settle()
  await act(async () => old(series('old')))
  expect(emitWithAck.mock.calls.slice(1)).toEqual([
    ['identify_video', link + '/'],
    [
      'select_video',
      { candidateId: 'new', partId: 'p1', episodeIndex: 1, revision: 1 },
    ],
  ])
  expect(screen.queryByRole('alert')).toBeNull()
})

it('首页无预览时在原房逐次重试，识别失败不发布，选片被拒绝后可以重新选片', async () => {
  emitWithAck
    .mockRejectedValueOnce(Error('timeout'))
    .mockResolvedValueOnce({ success: false, error: '无法识别影片' })
    .mockResolvedValueOnce(candidate)
    .mockResolvedValueOnce({ success: false, error: '候选已过期' })
  const chooseAgain = startOnline(false)
  expect(screen.getByText(link)).toBeVisible()
  for (const [index, message] of ['加载超时', '无法识别影片'].entries()) {
    await settle()
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(emitWithAck).toHaveBeenCalledTimes(index + 1)
    expect(emitWithAck).toHaveBeenLastCalledWith('identify_video', link + '/')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
  }
  await settle()
  expect(emitWithAck).toHaveBeenCalledTimes(4)
  expect(emitWithAck).toHaveBeenLastCalledWith('select_video', {
    candidateId: 'review',
    partId: 'p1',
    revision: 1,
  })
  expect(screen.getByRole('alert')).toHaveTextContent('候选已过期')
  fireEvent.click(screen.getByRole('button', { name: '重新选片' }))
  expect(useAppStore.getState().quickStart).toBeNull()
  expect(chooseAgain).toHaveBeenCalledOnce()
})

it('首页确认和实际发出请求之间已有新片，不能凭最初的授权覆盖它', async () => {
  startOnline()
  act(() => useAppStore.setState({ media: emptyMedia(2) }))
  await settle()
  expect(emitWithAck).not.toHaveBeenCalled()
  expect(screen.getByRole('alert')).toHaveTextContent('房间已变化')
})

it('输入仅发出最后一条识别请求，迟到的 YouTube 错误不会覆盖哔哩哔哩预览', async () => {
  let finishFirst!: (value: unknown) => void
  const first = new Promise(resolve => {
    finishFirst = resolve
  })
  emitWithAck.mockReturnValueOnce(first).mockResolvedValueOnce({
    success: true,
    candidate: {
      provider: { name: '哔哩哔哩' },
      title: '新影片',
      selectedPartId: 'p2',
      parts: [{ id: 'p2', durationSeconds: 20, label: '第二集' }],
    },
  })
  render(
    <SourcePicker
      initialLink=""
      revision={1}
      onPick={vi.fn()}
      onClose={vi.fn()}
    />,
  )
  const field = screen.getByLabelText('视频链接')
  const edit = (value: string) => fireEvent.change(field, { target: { value } })
  edit('https://youtu.be/M7lc1UVf-VE')
  await settle()
  edit(link + '?p=3')
  edit(link + '?p=2')
  await settle()
  expect(emitWithAck).toHaveBeenCalledTimes(2)
  expect(emitWithAck).toHaveBeenLastCalledWith('identify_video', link + '/?p=2')
  expect(screen.getByText('新影片')).toBeVisible()
  await act(async () =>
    finishFirst({ success: false, error: '暂不支持 YouTube 播放' }),
  )
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.getByText('新影片')).toBeVisible()
})

function HostPicker() {
  const queue = useUpNext(true, null)
  const { active, open, paste, close } = useSourcePicker()
  return (
    <>
      <input aria-label="聊天消息" />
      <button onClick={() => open()}>换片</button>
      <button onClick={paste}>候场粘贴</button>
      {active && (
        <SourcePicker
          queue={queue}
          clipboard={active.clipboard}
          initialLink={active.link}
          revision={active.revision}
          onPick={vi.fn()}
          onClose={close}
        />
      )}
    </>
  )
}

function clipboard() {
  const readText = vi.fn<() => Promise<string>>()
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { readText },
  })
  return readText
}

const immediate = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })

it('点击粘贴才读取，直接识别完整分享文案，非视频粘贴不覆盖候选', async () => {
  const read = clipboard().mockResolvedValue(
    '【分享】' + link + '?from=private',
  )
  emitWithAck.mockResolvedValue(candidate)
  render(<HostPicker />)
  fireEvent.click(screen.getByText('换片'))
  fireEvent(document, new Event('visibilitychange'))
  expect(read).not.toHaveBeenCalled()
  await act(async () => fireEvent.click(screen.getByText('粘贴选片')))
  expect(read).toHaveBeenCalledOnce()
  expect(screen.queryByLabelText('视频链接')).toBeNull()
  await immediate()
  expect(emitWithAck).toHaveBeenCalledExactlyOnceWith(
    'identify_video',
    link + '/',
  )
  expect(screen.getByText('预览影片')).toBeVisible()
  for (const text of ['https://example.org/private', link + ' ' + link]) {
    expect(
      fireEvent.paste(document.body, {
        clipboardData: { getData: () => text },
      }),
    ).toBe(true)
  }
  await settle()
  expect(screen.getByText('预览影片')).toBeVisible()
  expect(emitWithAck).toHaveBeenCalledOnce()
})

it.each([
  ['未授权', () => Promise.reject(new Error('denied'))],
  ['剪贴板为空', () => Promise.resolve(' ')],
  ['内容无效', () => Promise.resolve('我的私密内容')],
] as const)(
  '%s 时可原位手动粘贴，输入法组合期间不提前识别',
  async (scenario, read) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    clipboard().mockImplementation(read)
    emitWithAck.mockResolvedValue(candidate)
    render(<HostPicker />)
    await act(async () => fireEvent.click(screen.getByText('候场粘贴')))
    const input = screen.getByLabelText('视频链接')
    expect(input).toHaveFocus()
    expect(input).toHaveValue('')
    expect(document.body).not.toHaveTextContent('我的私密内容')
    if (scenario === '未授权')
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        '读取视频链接剪贴板失败',
        expect.objectContaining({ method: 'readText', reason: 'Error' }),
      )
    else expect(warn).not.toHaveBeenCalled()
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: link } })
    await settle()
    expect(emitWithAck).not.toHaveBeenCalled()
    fireEvent.compositionEnd(input)
    fireEvent.paste(input, { clipboardData: { getData: () => link + '?p=2' } })
    await immediate()
    expect(emitWithAck).toHaveBeenCalledExactlyOnceWith(
      'identify_video',
      link + '/?p=2',
    )
  },
)

it.each(['新粘贴', '取消', '移交'] as const)(
  '%s 后忽略迟到的剪贴板结果',
  async action => {
    let finish!: (value: string) => void
    clipboard().mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve
        }),
    )
    emitWithAck.mockResolvedValue(candidate)
    render(<HostPicker />)
    fireEvent.click(screen.getByText('候场粘贴'))
    expect(screen.queryByLabelText('视频链接')).toBeNull()
    if (action === '新粘贴') {
      fireEvent.paste(document.body, { clipboardData: { getData: () => link } })
      await immediate()
      expect(screen.getByText('预览影片')).toBeVisible()
    } else if (action === '取消') {
      fireEvent.click(screen.getByLabelText('取消选片'))
    } else {
      act(() => useAppStore.setState({ hostId: 'another' }))
    }
    await act(async () => finish('https://youtu.be/M7lc1UVf-VE'))
    await settle()
    expect(emitWithAck.mock.calls).toEqual(
      action === '新粘贴' ? [['identify_video', link + '/']] : [],
    )
  },
)

it('A5 聊天粘贴和非链接不选片，旧确认不能关闭新版本选片面板', async () => {
  let complete!: () => void
  emitWithAck.mockResolvedValueOnce(candidate).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        complete = () => resolve({ success: true })
      }),
  )
  render(<HostPicker />)
  const paste = (el: HTMLElement, text: string) =>
    fireEvent.paste(el, { clipboardData: { getData: () => text } })
  paste(screen.getByLabelText('聊天消息'), link)
  paste(document.body, '普通消息')
  expect(screen.queryByRole('region', { name: '选片' })).toBeNull()
  paste(document.body, link)
  await settle()
  expect(screen.getByText('预览影片')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '第二集' }))
  fireEvent.click(screen.getByRole('button', { name: '放入房间' }))
  expect(emitWithAck).toHaveBeenLastCalledWith('select_video', {
    candidateId: 'review',
    revision: 1,
    partId: 'p2',
  })
  expect(screen.getByRole('button', { name: '取消选片' })).toBeDisabled()
  act(() => useAppStore.setState({ media: emptyMedia(2) }))
  fireEvent.click(screen.getByRole('button', { name: '换片' }))
  await act(async () => complete())
  expect(screen.getByText('选择新影片')).toBeVisible()
  act(() => useAppStore.setState({ hostId: 'someone-else' }))
  paste(document.body, link)
  expect(screen.queryByRole('region', { name: '选片' })).toBeNull()
})

function publishLocalFile() {
  act(() =>
    useAppStore.setState({
      media: {
        ...emptyMedia(2),
        source: {
          kind: 'file',
          file: {
            fileName: 'movie.mp4',
            fileSize: 100,
            fileHash: 'a'.repeat(64),
          },
        },
      },
    }),
  )
}

it('本地发布使旧候选失效，保留链接和分集，用新版本重新识别，迟到确认不关闭面板', async () => {
  const close = vi.fn()
  let finish!: () => void
  emitWithAck
    .mockResolvedValueOnce(candidate)
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = () =>
            resolve({ success: false, code: 'invalid_media', error: '已过期' })
        }),
    )
    .mockResolvedValueOnce({
      success: true,
      candidate: { ...candidate.candidate, candidateId: 'fresh' },
    })
    .mockResolvedValueOnce({ success: true })
  const picker = (revision: number) => (
    <SourcePicker
      revision={revision}
      initialLink=""
      onPick={vi.fn()}
      onClose={close}
    />
  )
  const { rerender } = render(picker(1))
  fireEvent.change(screen.getByLabelText('视频链接'), {
    target: { value: link },
  })
  await settle()
  fireEvent.click(screen.getByText('第二集'))
  fireEvent.click(screen.getByText('放入房间'))
  publishLocalFile()
  rerender(picker(2))
  expect(screen.getByLabelText('视频链接')).toHaveValue(link)
  expect(screen.queryByText('确认换片')).toBeNull()
  await settle()
  await act(async () => finish())
  expect(screen.queryByRole('alert')).toBeNull()
  expect(close).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(screen.getByText('确认换片'))
  })
  expect(emitWithAck).toHaveBeenLastCalledWith('select_video', {
    revision: 2,
    candidateId: 'fresh',
    partId: 'p2',
  })
  expect(close).toHaveBeenCalledOnce()
})

async function refreshSelectedEpisode(episodes: (typeof first)[]) {
  emitWithAck
    .mockResolvedValueOnce(series('old'))
    .mockResolvedValueOnce(series('fresh', episodes))
    .mockResolvedValueOnce({ success: true })
  const picker = (revision: number) => (
    <SourcePicker
      revision={revision}
      initialLink={link}
      onPick={vi.fn()}
      onClose={vi.fn()}
    />
  )
  const { rerender } = render(picker(1))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: /^选集 / }))
  fireEvent.click(screen.getByRole('option', { name: /续集/ }))
  publishLocalFile()
  rerender(picker(2))
  await settle()
}

it.each([
  { episodes: [first, second], episodeIndex: 1 },
  { episodes: [second, first], episodeIndex: 0 },
])(
  '本地发布后仍预览和提交所选的 BV，使用新目录下标 $episodeIndex',
  async ({ episodes, episodeIndex }) => {
    await refreshSelectedEpisode(episodes)
    expect(screen.getByRole('heading', { name: '续集' })).toBeVisible()
    await act(async () => {
      fireEvent.click(screen.getByText('确认换片'))
    })
    expect(emitWithAck).toHaveBeenLastCalledWith('select_video', {
      revision: 2,
      candidateId: 'fresh',
      partId: 'p1',
      episodeIndex,
    })
  },
)

it('本地发布后所选集的 CID 发生变化，提示重新选择才能换片', async () => {
  await refreshSelectedEpisode([first, { ...second, cid: 202 }])
  expect(screen.getByRole('alert')).toHaveTextContent('合集已更新，请重新选片')
  expect(screen.queryByText('确认换片')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /^选集 / }))
  fireEvent.click(screen.getByRole('option', { name: /续集/ }))
  expect(screen.queryByRole('alert')).toBeNull()
  await act(async () => {
    fireEvent.click(screen.getByText('确认换片'))
  })
  expect(emitWithAck).toHaveBeenLastCalledWith('select_video', {
    revision: 2,
    candidateId: 'fresh',
    partId: 'p1',
    episodeIndex: 1,
  })
})

it('识别失败重试，过期候选不能继续提交，手动重识别确认当前版本', async () => {
  const close = vi.fn()
  emitWithAck
    .mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce(candidate)
    .mockResolvedValueOnce({
      success: false,
      code: 'invalid_media',
      error: '候选已失效',
    })
    .mockResolvedValueOnce(candidate)
    .mockResolvedValueOnce({ success: true })
  render(
    <SourcePicker
      revision={1}
      initialLink={link}
      onPick={vi.fn()}
      onClose={close}
    />,
  )
  await settle()
  expect(screen.getByRole('alert')).toHaveTextContent('识别超时')
  fireEvent.click(screen.getByText('重新识别'))
  await settle()
  const cover = screen.getByRole('presentation')
  fireEvent.error(cover)
  expect(cover).not.toBeInTheDocument()
  await act(async () => {
    fireEvent.click(screen.getByText('放入房间'))
  })
  expect(screen.queryByText('放入房间')).toBeNull()
  expect(screen.getByRole('alert')).toHaveTextContent('候选已失效')
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('重新识别'))
  await settle()
  await act(async () => {
    fireEvent.click(screen.getByText('放入房间'))
  })
  expect(close).toHaveBeenCalledOnce()
})

it('合集和分 P 共存时分别预览，中文输入法确认不会误选或开播', async () => {
  const parts = ['中字', '英语', '原声', '讲解'].map((title, i) => ({
    id: 'p' + (i + 1),
    label: 'P' + (i + 1) + ' · ' + title,
    durationSeconds: 10,
  }))
  emitWithAck
    .mockResolvedValueOnce({
      success: true,
      candidate: {
        ...candidate.candidate,
        partLabel: '分 P',
        parts,
        collection: {
          title: '编程故事',
          index: 0,
          episodes: [
            { ...first, part: parts[0] },
            { ...second, title: '2025 年回顾', part: parts[0] },
          ],
        },
      },
    })
    .mockResolvedValueOnce({ success: true })
  render(
    <SourcePicker
      revision={1}
      initialLink={link}
      onPick={vi.fn()}
      onClose={vi.fn()}
    />,
  )
  await settle()
  const open = (name: string | RegExp) =>
    fireEvent.click(screen.getByRole('button', { name }))
  open(/^选择分 P /)
  fireEvent.click(screen.getByRole('option', { name: /原声/ }))
  open(/^选集 /)
  open('筛选')
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: '2025' } })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(screen.getByRole('option')).toHaveTextContent('2025 年回顾')
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(screen.queryByRole('button', { name: /^选择分 P / })).toBeNull()
  open(/^选集 /)
  fireEvent.click(screen.getByRole('option', { name: /预览影片/ }))
  expect(screen.getByRole('button', { name: /^选择分 P / })).toHaveTextContent(
    'P3 · 原声',
  )
  expect(emitWithAck).toHaveBeenCalledTimes(1)
  await act(async () => {
    open('放入房间')
  })
  expect(emitWithAck).toHaveBeenLastCalledWith('select_video', {
    revision: 1,
    candidateId: 'review',
    partId: 'p3',
    episodeIndex: 0,
  })
})

it('候选与本地文件入口分开，编辑链接不再提交旧候选，Escape 关闭后返回原按钮', async () => {
  emitWithAck.mockResolvedValueOnce(candidate)
  render(<HostPicker />)
  const open = screen.getByRole('button', { name: '换片' })
  open.focus()
  fireEvent.click(open)
  fireEvent.click(screen.getByRole('button', { name: '粘贴选片' }))
  const input = screen.getByLabelText('视频链接')
  expect(input).toHaveFocus()
  fireEvent.change(input, { target: { value: link } })
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '更换链接' }))
  expect(screen.queryByText('放入房间')).toBeNull()
  expect(screen.getByLabelText('视频链接')).toHaveValue(link)
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(open).toHaveFocus()
  fireEvent.click(open)
  fireEvent.click(screen.getByText('打开本地视频'))
  expect(screen.queryByRole('region', { name: '选片' })).toBeNull()
})

async function pasteLink(text = link) {
  fireEvent.paste(document.body, { clipboardData: { getData: () => text } })
  await settle()
}

it('待播只复用片名和目录，确认超时保留队列，重试必须使用新候选', async () => {
  emitWithAck
    .mockResolvedValueOnce(candidate)
    .mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce({
      ...candidate,
      candidate: { ...candidate.candidate, candidateId: 'fresh' },
    })
    .mockResolvedValueOnce({ success: true })
  render(<HostPicker />)
  await pasteLink()
  fireEvent.click(screen.getByText('加入待播'))
  await pasteLink(link.replace('www.', 'm.') + '/?p=1&from=chat')
  expect(screen.getByText('已在待播')).toBeDisabled()
  expect(emitWithAck).toHaveBeenCalledOnce()
  const confirm = () => fireEvent.click(screen.getByText('放入房间'))
  await act(async () => {
    confirm()
  })
  expect(screen.getByRole('alert')).toHaveTextContent('无法确认选片')
  expect(screen.getByText('已在待播')).toBeDisabled()
  await act(async () => {
    confirm()
  })
  expect(emitWithAck.mock.calls).toEqual([
    ['identify_video', link + '/'],
    ['identify_video', link + '/'],
    ['identify_video', link + '/'],
    ['select_video', { candidateId: 'fresh', revision: 1, partId: 'p1' }],
  ])
})

it('从待播预览确认期间重入房间，迟到的识别不能继续提交', async () => {
  useAppStore.setState({ requestId: 'old', instanceId: 'room' })
  let finish!: () => void
  const pending = new Promise<typeof candidate>(resolve => {
    finish = () => resolve(candidate)
  })
  emitWithAck.mockResolvedValueOnce(candidate).mockReturnValueOnce(pending)
  render(<HostPicker />)
  await pasteLink()
  fireEvent.click(screen.getByText('加入待播'))
  await pasteLink()
  fireEvent.click(screen.getByText('放入房间'))
  expect(emitWithAck).toHaveBeenCalledTimes(2)
  act(() => useAppStore.setState({ requestId: 'new' }))
  await act(async () => finish())
  expect(screen.queryByRole('region', { name: '选片' })).toBeNull()
  await pasteLink()
  expect(emitWithAck).toHaveBeenCalledTimes(2)
  expect(screen.getByText('已在待播')).toBeDisabled()
})

it('待播预览确认单集时合集调序，按选中的 BV 和 CID 直接提交新位置', async () => {
  emitWithAck
    .mockResolvedValueOnce(series('old'))
    .mockResolvedValueOnce(series('fresh', [second, first]))
    .mockResolvedValueOnce({ success: true })
  render(<HostPicker />)
  await pasteLink()
  fireEvent.click(screen.getByText('加入待播'))
  await pasteLink()
  fireEvent.click(screen.getByRole('button', { name: /^选集 / }))
  fireEvent.click(screen.getByRole('option', { name: /续集/ }))
  await act(async () => {
    fireEvent.click(screen.getByText('放入房间'))
  })
  expect(emitWithAck).toHaveBeenLastCalledWith('select_video', {
    candidateId: 'fresh',
    revision: 1,
    partId: 'p1',
    episodeIndex: 0,
  })
})

it.each([
  { change: '合集调序', episodes: [second, first] },
  { change: '仅后续集被替换', episodes: [first, { ...second, cid: 202 }] },
])(
  '待播预览后$change，阻止按旧目录连播，显示新目录供房主重新确认',
  async ({ episodes }) => {
    emitWithAck
      .mockResolvedValueOnce(series('old'))
      .mockResolvedValueOnce(series('fresh', episodes))
      .mockResolvedValueOnce({ success: true })
    render(<HostPicker />)
    await pasteLink()
    fireEvent.click(screen.getByText('加入待播'))
    await pasteLink()
    const play = () => fireEvent.click(screen.getByText('从头连播'))
    await act(async () => {
      play()
    })
    expect(emitWithAck.mock.calls.map(([event]) => event)).toEqual([
      'identify_video',
      'identify_video',
    ])
    expect(screen.getByRole('alert')).toHaveTextContent(
      '合集已更新，请重新选片',
    )
    expect(screen.getByText('已在待播')).toBeDisabled()
    await act(async () => {
      play()
    })
    expect(emitWithAck).toHaveBeenLastCalledWith('select_video', {
      candidateId: 'fresh',
      revision: 1,
      partId: 'p1',
      episodeIndex: 0,
      continuous: true,
    })
  },
)

it.each([
  { button: '换片', confirm: '确认换片', index: 1, continuous: false },
  { button: '从第 2 集连播', confirm: '确认连播', index: 1, continuous: true },
  { button: '从头连播', confirm: '确认连播', index: 0, continuous: true },
])(
  '聊天推荐「$button」必须二次确认，取消和中文输入不误发，确认一次只提交一个起点',
  async ({ button, confirm, index, continuous }) => {
    publishLocalFile()
    const third = {
      ...second,
      videoId: 'BV1PnnK61E6t',
      cid: 301,
      title: '结局',
    }
    const middle = { ...second, part: { ...part, id: 'p3' } }
    let accept!: () => void
    emitWithAck
      .mockResolvedValueOnce(series('chat', [first, middle, third]))
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            accept = () => resolve({ success: true })
          }),
      )
    const close = vi.fn()
    render(
      <SourcePicker
        revision={2}
        initialLink={link}
        chatSummary={() => null}
        onClose={close}
      />,
    )
    await settle()
    const control = (name: string | RegExp) =>
      screen.getByRole('button', { name })
    fireEvent.click(screen.getByRole('option', { name: /续集/ }))
    fireEvent.click(control(button))
    expect(control('取消')).toHaveFocus()
    expect(screen.getByText(/清除原字幕并结束当前分享/)).toBeVisible()
    fireEvent.keyDown(control('取消'), { key: 'Escape', isComposing: true })
    expect(control(confirm)).toBeEnabled()
    fireEvent.keyDown(control('取消'), { key: 'Escape' })
    expect(control(button)).toHaveFocus()
    expect(emitWithAck).toHaveBeenCalledOnce()
    fireEvent.click(control(button))
    fireEvent.click(control(confirm))
    expect(control('取消')).toBeDisabled()
    fireEvent.keyDown(control('正在确认…'), { key: 'Escape' })
    fireEvent.click(control('正在确认…'))
    expect(emitWithAck).toHaveBeenCalledTimes(2)
    expect(emitWithAck).toHaveBeenLastCalledWith('select_video', {
      revision: 2,
      candidateId: 'chat',
      partId: index === 0 ? 'p1' : 'p3',
      episodeIndex: index,
      ...(continuous && { continuous: true }),
    })
    expect(close).not.toHaveBeenCalled()
    await act(async () => accept())
    expect(close).toHaveBeenCalledOnce()
  },
)

it('长分 P 列表按数字精确筛选，清空或退出恢复焦点，未确认不换片', async () => {
  const parts = Array.from({ length: 15 }, (_, i) => ({
    ...part,
    id: 'p' + (i + 1),
    label: 'P' + (i + 1) + ' · ' + (i === 5 ? '12 月回顾' : '片段' + (i + 1)),
  }))
  emitWithAck
    .mockResolvedValueOnce({
      ...candidate,
      candidate: { ...candidate.candidate, parts, partLabel: '分 P' },
    })
    .mockResolvedValueOnce({ success: true })
  const close = vi.fn()
  render(
    <SourcePicker
      revision={1}
      initialLink={link}
      onPick={vi.fn()}
      onClose={close}
    />,
  )
  await settle()
  const trigger = screen.getByRole('button', { name: /^选择分 P / })
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  const input = screen.getByRole('searchbox', { name: '筛选分 P' })
  expect(input).not.toHaveFocus()
  fireEvent.change(input, { target: { value: '找不到' } })
  expect(screen.queryAllByRole('option')).toHaveLength(0)
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.click(screen.getByRole('button', { name: '清空筛选' }))
  expect(input).toHaveFocus()
  fireEvent.change(input, { target: { value: '片段1' } })
  fireEvent.keyDown(input, { key: 'ArrowUp' })
  expect(document.activeElement).toHaveTextContent('片段15')
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement).toHaveTextContent(/^P1片段1$/)
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(input).toHaveValue('')
  expect(screen.getAllByRole('option')).toHaveLength(15)
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(trigger).toHaveFocus()
  expect(close).not.toHaveBeenCalled()
  fireEvent.keyDown(trigger, { key: 'ArrowUp' })
  const search = screen.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'P 12' } })
  expect(screen.getByRole('option')).toHaveTextContent('片段12')
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(trigger).toHaveTextContent('P12 · 片段12')
  expect(emitWithAck).toHaveBeenCalledOnce()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '放入房间' }))
  })
  expect(emitWithAck).toHaveBeenLastCalledWith('select_video', {
    revision: 1,
    candidateId: 'review',
    partId: 'p12',
  })
  expect(close).toHaveBeenCalledOnce()
})

it.each(['识别成功', '识别超时'])(
  '选择手动输入后旧请求才%s，不替换新输入、不抢走聊天焦点',
  async outcome => {
    let finish!: () => void
    emitWithAck.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        finish = () => {
          if (outcome === '识别成功') resolve(candidate)
          else reject(new Error('timeout'))
        }
      }),
    )
    render(<HostPicker />)
    await pasteLink()
    expect(emitWithAck).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByText('手动输入'))
    const input = screen.getByLabelText('视频链接')
    expect(input).toHaveValue(link + '/')
    fireEvent.change(input, { target: { value: '' } })
    const chat = screen.getByLabelText('聊天消息')
    chat.focus()
    await act(async () => finish())
    await settle()
    expect(chat).toHaveFocus()
    expect(input).toHaveValue('')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText('放入房间')).toBeNull()
    expect(emitWithAck).toHaveBeenCalledOnce()
  },
)

it('推荐选集超时后断线禁止重试，恢复时重新识别，不能直接换片', async () => {
  emitWithAck
    .mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce(series('new'))
  const close = vi.fn()
  render(
    <SourcePicker
      revision={1}
      initialLink={link}
      chatSummary={() => null}
      onClose={close}
    />,
  )
  await settle()
  expect(screen.getByRole('alert')).toHaveTextContent('识别超时')
  act(() => useAppStore.setState({ connected: false }))
  const retry = screen.getByRole('button', { name: '重新识别' })
  expect(retry).toBeDisabled()
  fireEvent.click(retry)
  await settle()
  expect(emitWithAck).toHaveBeenCalledOnce()
  act(() => useAppStore.setState({ connected: true }))
  await settle()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByRole('option', { name: /续集/ })).toBeVisible()
  expect(emitWithAck.mock.calls).toEqual([
    ['identify_video', link + '/'],
    ['identify_video', link + '/'],
  ])
  expect(close).not.toHaveBeenCalled()
})

it('无效输入不发请求，修正后回车立即识别，原定时识别不重复提交', async () => {
  emitWithAck.mockResolvedValueOnce(candidate)
  render(
    <SourcePicker
      revision={1}
      initialLink=""
      onClose={vi.fn()}
      onPick={vi.fn()}
    />,
  )
  const input = screen.getByLabelText('视频链接')
  fireEvent.change(input, {
    target: { value: 'https://example.org/unrelated' },
  })
  await settle()
  expect(screen.getByRole('alert')).toBeVisible()
  expect(emitWithAck).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: link } })
  fireEvent.submit(input.closest('form')!)
  await immediate()
  expect(screen.getByText('预览影片')).toBeVisible()
  await settle()
  expect(emitWithAck).toHaveBeenCalledExactlyOnceWith(
    'identify_video',
    link + '/',
  )
})
