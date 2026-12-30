import { emptyMedia, type RecommendationMessage } from '@local-party/shared'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import * as motion from '@/components/ui/motion'
import { ChatPanel } from '../ChatPanel'

const socket = {
  id: 'member',
  connected: true,
  timeout: vi.fn().mockReturnThis(),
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

it('推荐只在当场识别成功和唯一匹配被采纳时回应，重复推荐与回房不重播', () => {
  const cue = vi.spyOn(motion, 'playFeedback')
  const rect = vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 300, 120))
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
