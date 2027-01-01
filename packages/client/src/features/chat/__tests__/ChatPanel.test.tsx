import { emptyMedia, type RecommendationMessage } from '@local-party/shared'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import * as motion from '@/components/ui/motion'
import { useUpNext } from '@/features/player/useUpNext'
import { ChatPanel } from '../ChatPanel'
import { Recommendations } from '../Recommendation'

const socket = {
  id: 'member',
  connected: true,
  timeout: vi.fn().mockReturnThis(),
  emit: vi.fn(),
  emitWithAck: vi.fn(),
}
const resize = new WeakMap<Element, () => void>()

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private update: () => void) {}
      observe(element: Element) {
        resize.set(element, this.update)
      }
      disconnect() {}
    },
  )
  useAppStore.setState({
    socket: socket as unknown as AppState['socket'],
    currentUser: {
      id: socket.id,
      alias: 'B',
      clientId: 'guest',
      roomId: 'room',
      username: '小林',
    },
    connected: true,
    requestId: 'joined',
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('开始向上读历史后，先到达的内容尺寸回调不抢回滚动位置', () => {
  render(<ChatPanel />)
  const log = screen.getByRole('log')
  const content = log.firstElementChild!
  Object.defineProperties(log, {
    clientHeight: { value: 160 },
    scrollHeight: { value: 600, writable: true },
  })
  resize.get(log)!()
  expect(log.scrollTop).toBe(600)
  Object.assign(log, { scrollHeight: 660 })
  resize.get(content)!()
  expect(log.scrollTop).toBe(660)
  log.scrollTop = 0
  resize.get(content)!()
  fireEvent.scroll(log)
  expect(log.scrollTop).toBe(0)
})

it('发送过快时显示等待秒数，保留草稿，手动重试沿用原请求', async () => {
  socket.emitWithAck.mockResolvedValueOnce({
    success: false,
    retryAfterSeconds: 3,
  })
  render(<ChatPanel />)
  const field = screen.getByLabelText('聊天消息')
  fireEvent.change(field, { target: { value: '等我一下' } })
  const button = screen.getByRole('button', { name: '发送消息' })
  await act(async () => {
    fireEvent.click(button)
  })
  expect(screen.getByRole('alert')).toHaveTextContent('3 秒')
  expect(field).toHaveValue('等我一下')
  socket.emitWithAck.mockResolvedValueOnce({ success: true })
  await act(async () => {
    fireEvent.click(button)
  })
  expect(socket.emitWithAck.mock.calls[1]).toEqual(
    socket.emitWithAck.mock.calls[0],
  )
  expect(field).toHaveValue('')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('上一条发送未确认时不把新草稿标记为可重试', async () => {
  let respond!: (result: { success: boolean }) => void
  socket.emitWithAck.mockReturnValueOnce(
    new Promise(resolve => {
      respond = resolve
    }),
  )
  render(<ChatPanel />)
  const field = screen.getByLabelText('聊天消息')
  fireEvent.change(field, { target: { value: '第一句' } })
  fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
  fireEvent.change(field, { target: { value: '下一句' } })
  await act(async () => respond({ success: false }))
  expect(field).toHaveValue('下一句')
  expect(screen.getByRole('alert')).toHaveTextContent('上一条')
  expect(screen.getByRole('alert')).not.toHaveTextContent('重试')
})

it('下一句刚开始拼音组合，文本值还没变化时也不能被上一条回执清空', async () => {
  let finish!: () => void
  socket.emitWithAck.mockReturnValueOnce(
    new Promise(resolve => {
      finish = () => resolve({ success: true })
    }),
  )
  render(<ChatPanel />)
  const field = screen.getByLabelText('聊天消息')
  fireEvent.change(field, { target: { value: '一起看' } })
  fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
  expect(socket.emitWithAck).toHaveBeenCalledOnce()
  fireEvent.compositionStart(field)
  await act(async () => finish())
  expect(field).toHaveValue('一起看')
  fireEvent.compositionEnd(field)
})

it('仅发文字可以原位改回推荐，保留原文、焦点和正确的发送意图', async () => {
  const text = '看看这部 https://b23.tv/sample?share=private'
  socket.emitWithAck.mockResolvedValueOnce({ success: true })
  render(<ChatPanel />)
  const field = screen.getByLabelText('聊天消息')
  fireEvent.change(field, { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: '仅发文字' }))
  expect(screen.getByRole('button', { name: '发送消息' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: '改为推荐' }))
  expect(field).toHaveValue(text)
  expect(field).toHaveFocus()
  expect(socket.emitWithAck).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '发送推荐' }))
  })
  expect(socket.emitWithAck).toHaveBeenCalledWith('send_message', {
    id: expect.any(String),
    content: '看看这部',
    recommendation: 'https://b23.tv/sample',
  })
})

const invite = (id = 'ABCDE', session = 'session-1') =>
  new URL(
    import.meta.env.BASE_URL + 'room/' + id + '?session=' + session,
    location.href,
  ).href

function receive(...messages: string[]) {
  useAppStore.setState({
    roomId: 'ABCDE',
    instanceId: 'session-1',
    messages: messages.map((content, i) => ({
      type: 'text',
      alias: 'B',
      id: String(i),
      memberId: 'other',
      username: '伙伴',
      timestamp: i,
      content,
    })),
  })
}

it('当前和其他房间的网址都按原文收发，没有操作或跳转入口', async () => {
  const urls = [invite(), invite('2BCDE'), invite('ABCDE', 'previous')]
  receive(...urls)
  render(<ChatPanel />)
  for (const text of urls) expect(screen.getByText(text)).toBeVisible()
  const log = screen.getByRole('log')
  expect(log.querySelector('a, button')).toBeNull()
  const field = screen.getByLabelText('聊天消息')
  fireEvent.change(field, { target: { value: invite() } })
  socket.emitWithAck.mockResolvedValueOnce({ success: true })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
  })
  expect(socket.emitWithAck).toHaveBeenCalledWith('send_message', {
    id: expect.any(String),
    content: invite(),
  })
})

it('免密邀请即使混在文字中也不会发出，其他链接的片段不受影响', () => {
  render(<ChatPanel />)
  const field = screen.getByLabelText('聊天消息')
  const button = screen.getByRole('button', { name: '发送消息' })
  fireEvent.change(field, {
    target: { value: '打开 ' + invite() + '#token=private' },
  })
  expect(button).toBeDisabled()
  expect(screen.getByRole('alert')).toHaveTextContent('免密')
  fireEvent.submit(field.closest('form')!)
  expect(socket.emitWithAck).not.toHaveBeenCalled()
  fireEvent.change(field, {
    target: { value: 'https://example.org/video#token=test' },
  })
  expect(button).toBeEnabled()
})

function recommendation() {
  const provider = { id: 'youtube', name: 'YouTube' } as const
  const video = {
    videoId: 'M7lc1UVf-VE',
    title: '短片',
    part: { id: 'p1', label: '正片', durationSeconds: 30 },
    multiple: false,
    multiPart: false,
  }
  const item: RecommendationMessage = {
    id: 'film',
    timestamp: 1,
    type: 'recommendation',
    alias: 'B',
    content: '',
    username: '来客',
    memberId: 'guest',
    provider,
    state: { status: 'ready', video },
  }
  const selected = {
    ...emptyMedia(1),
    source: { ...video, provider, kind: 'online', player: 'youtube' } as const,
  }
  const candidate = {
    provider,
    videoId: video.videoId,
    parts: [video.part],
    candidateId: 'fresh',
  }
  return { item, selected, candidate }
}

function HostChat() {
  const queue = useUpNext(true, null)
  return (
    <Recommendations
      host={{
        queue,
        active: null,
        disabled: false,
        open: vi.fn(),
        close: vi.fn(),
      }}
    >
      <ChatPanel />
    </Recommendations>
  )
}

it.each(['消息移除', '断线重入', '房主移交'])(
  '从推荐选片，%s后迟到的识别结果不能换片',
  async reason => {
    const { item, candidate } = recommendation()
    useAppStore.setState({ hostId: socket.id, messages: [item] })
    let finish!: () => void
    socket.emitWithAck.mockReturnValueOnce(
      new Promise(resolve => {
        finish = () => resolve({ success: true, candidate })
      }),
    )
    render(<HostChat />)
    fireEvent.click(screen.getByRole('button', { name: '放入房间' }))
    expect(socket.emitWithAck).toHaveBeenCalledWith(
      'identify_video',
      expect.any(String),
    )
    expect(screen.getByRole('article')).toHaveAttribute('aria-busy', 'true')
    act(() => {
      if (reason === '消息移除') useAppStore.setState({ messages: [] })
      if (reason === '断线重入') useAppStore.setState({ requestId: 'rejoined' })
      if (reason === '房主移交') useAppStore.setState({ hostId: 'other' })
    })
    await act(async () => finish())
    expect(socket.emitWithAck).toHaveBeenCalledOnce()
  },
)

it('推荐识别超时后解除忙碌状态，重试只提交新候选一次', async () => {
  const { item, candidate } = recommendation()
  useAppStore.setState({
    hostId: socket.id,
    media: emptyMedia(3),
    messages: [item],
  })
  socket.emitWithAck
    .mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce({ success: true, candidate })
    .mockResolvedValueOnce({ success: true })
  render(<HostChat />)
  const choose = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '放入房间' }))
    })
  await choose()
  expect(screen.getByText('无法确认选片，请检查房间连接')).toBeVisible()
  expect(screen.getByRole('article')).toHaveAttribute('aria-busy', 'false')
  await choose()
  expect(screen.queryByText('无法确认选片，请检查房间连接')).toBeNull()
  expect(socket.emitWithAck.mock.calls).toEqual([
    ['identify_video', expect.any(String)],
    ['identify_video', expect.any(String)],
    ['select_video', { candidateId: 'fresh', partId: 'p1', revision: 3 }],
  ])
})

it('推荐只在当场识别成功和唯一匹配被采纳时回应，重复推荐与回房不重播', () => {
  const { item, selected } = recommendation()
  const cue = vi.spyOn(motion, 'playFeedback')
  const rect = vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 300, 120))
  try {
    useAppStore.setState({
      messages: [{ ...item, state: { status: 'loading' } }],
    })
    render(<ChatPanel />)
    act(() => useAppStore.setState({ messages: [item] }))
    expect(cue.mock.calls.map(([, , timing]) => timing.id)).toEqual([
      'recommend-ready',
    ])
    cue.mockClear()
    act(() => useAppStore.setState({ media: selected }))
    expect(cue.mock.calls.map(([, , timing]) => timing.id)).toContain(
      'recommend-selected',
    )
    cue.mockClear()
    act(() =>
      useAppStore.setState({
        media: emptyMedia(2),
        messages: [item, { ...item, id: 'again' }],
      }),
    )
    act(() => useAppStore.setState({ media: { ...selected, revision: 3 } }))
    expect(screen.getAllByText('本场已选中')).toHaveLength(2)
    act(() => useAppStore.setState({ media: emptyMedia(4) }))
    act(() =>
      useAppStore.setState({
        media: selected,
        messages: [item],
        requestId: 'restored',
      }),
    )
    act(() => useAppStore.setState({ media: emptyMedia(5) }))
    const log = screen.getByRole('log')
    rect.mockImplementation(function (this: Element) {
      return new DOMRect(0, this === log ? 0 : -180, 300, 120)
    })
    act(() => useAppStore.setState({ media: { ...selected, revision: 6 } }))
    rect.mockReturnValue(new DOMRect(0, 0, 300, 120))
    fireEvent.scroll(log)
    expect(cue).not.toHaveBeenCalled()
  } finally {
    rect.mockRestore()
    cue.mockRestore()
  }
})

it('聊天换片先确认，输入法取消不误触，Esc 退回原推荐，当前影片变化后旧确认失效', () => {
  const { item, selected } = recommendation()
  const media = {
    ...selected,
    source: { ...selected.source, videoId: 'aaaaaaaaaaa' },
  }
  useAppStore.setState({ hostId: socket.id, messages: [item], media })
  render(<HostChat />)
  const replace = () => screen.getByRole('button', { name: '换片' })
  fireEvent.click(replace())
  const cancel = screen.getByRole('button', { name: '取消' })
  expect(cancel).toHaveFocus()
  fireEvent.keyDown(cancel, { key: 'Escape', isComposing: true })
  expect(screen.getByRole('button', { name: '确认换片' })).toBeEnabled()
  fireEvent.keyDown(cancel, { key: 'Escape' })
  expect(replace()).toHaveFocus()
  fireEvent.click(replace())
  act(() => useAppStore.setState({ media: { ...media, revision: 2 } }))
  expect(screen.queryByText('确认换片')).toBeNull()
  expect(replace()).toBeEnabled()
  expect(socket.emitWithAck).not.toHaveBeenCalled()
})

it('同片重复推荐共享待播状态，识别失败不丢队列，采纳后解除两张卡的占用', async () => {
  const { item, candidate } = recommendation()
  useAppStore.setState({
    hostId: socket.id,
    messages: [item, { ...item, id: 'again' }],
  })
  socket.emitWithAck
    .mockResolvedValueOnce({ success: false, error: '暂不可用' })
    .mockResolvedValueOnce({ success: true, candidate })
    .mockResolvedValueOnce({ success: true })
  render(<HostChat />)
  fireEvent.click(screen.getAllByText('加入待播')[0]!)
  for (const button of screen.getAllByText('已在待播'))
    expect(button).toBeDisabled()
  const select = () =>
    act(async () => {
      fireEvent.click(screen.getAllByText('放入房间')[1]!)
    })
  await select()
  expect(screen.getByText('暂不可用')).toBeVisible()
  expect(screen.getAllByText('已在待播')).toHaveLength(2)
  await select()
  expect(screen.getAllByText('加入待播')).toHaveLength(2)
  expect(socket.emitWithAck.mock.calls.map(([kind]) => kind)).toEqual([
    'identify_video',
    'identify_video',
    'select_video',
  ])
})

it('失败推荐断线禁重试，重新入房后只重试原消息，收到新摘要才允许放入房间', () => {
  const { item } = recommendation()
  const failed: RecommendationMessage = {
    ...item,
    state: { status: 'failed', error: '无法识别', providerUnavailable: true },
  }
  useAppStore.setState({
    connected: false,
    hostId: socket.id,
    messages: [failed],
  })
  render(<HostChat />)
  const retry = screen.getByRole('button', { name: '重试' })
  expect(retry).toBeDisabled()
  expect(screen.getByText(/暂不支持 YouTube 播放/)).toBeVisible()
  act(() => useAppStore.setState({ connected: true, requestId: 'rejoined' }))
  fireEvent.click(retry)
  expect(socket.emit.mock.calls).toEqual([['retry_recommendation', item.id]])
  act(() =>
    useAppStore.setState({
      messages: [{ ...item, state: { status: 'loading' } }],
    }),
  )
  expect(screen.queryByText('重试')).toBeNull()
  expect(screen.queryByText('放入房间')).toBeNull()
  act(() => useAppStore.setState({ messages: [item] }))
  expect(screen.getByRole('button', { name: '放入房间' })).toBeEnabled()
})
