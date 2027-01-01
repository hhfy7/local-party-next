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

it('外部封面只在可见的聊天卡片请求，关闭并重开后重新检查可见性，图片不带房间来源', () => {
  const { item, selected } = recommendation()
  const coverUrl = 'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg'
  const video = { ...selected.source, coverUrl }
  const observers = new Map<Element, (ratio: number) => void>()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        private callback: (
          entries: { isIntersecting: boolean; intersectionRatio: number }[],
        ) => void,
      ) {}
      observe(node: Element) {
        observers.set(node, ratio =>
          this.callback([{ isIntersecting: true, intersectionRatio: ratio }]),
        )
      }
      disconnect = vi.fn()
    },
  )
  useAppStore.setState({
    messages: [
      { ...item, content: '值得一看', state: { status: 'ready', video } },
    ],
  })
  const chat = (
    <Recommendations host={null}>
      <ChatPanel />
    </Recommendations>
  )
  const view = render(chat)
  const card = screen.getByRole('article', { name: '影片推荐' })
  const toggle = () => screen.getByRole('button', { name: '关闭聊天外部封面' })
  try {
    const reveal = observers.get(toggle())!
    act(() => reveal(0))
    expect(card.querySelector('img')).toBeNull()
    card.setAttribute('inert', '')
    act(() => reveal(1))
    expect(card.querySelector('img')).toBeNull()
    card.removeAttribute('inert')
    act(() => reveal(0.5))
    expect(card.querySelector('img')).toHaveAttribute('src', coverUrl)
    expect(card.querySelector('img')).toHaveAttribute(
      'referrerpolicy',
      'no-referrer',
    )
    fireEvent.click(toggle())
    expect(card.querySelector('img')).toBeNull()
    view.unmount()
    render(chat)
    const show = screen.getByRole('button', { name: '显示封面' })
    fireEvent.click(show)
    const next = toggle()
    expect(next.querySelector('img')).toBeNull()
    act(() => observers.get(next)!(1))
    expect(next.querySelector('img')).toHaveAttribute('src', coverUrl)
    expect(socket.emit).not.toHaveBeenCalled()
  } finally {
    localStorage.removeItem('lp_chat_covers')
  }
})

it('推荐被采纳后按真实播放状态显示，离线不声称正在播放，来宾始终无换片权限', () => {
  const { item, selected } = recommendation()
  const current = {
    ...selected,
    playback: {
      revision: 1,
      kind: 'play' as const,
      state: 'playing' as const,
      sequence: 1,
      sampledAt: 1,
      timestamp: 0,
      rate: 1,
      lastSeek: null,
    },
  }
  useAppStore.setState({
    hostId: 'other',
    media: current,
    messages: [{ ...item, content: '【短片】' }],
  })
  const view = render(
    <Recommendations host={null}>
      <ChatPanel />
    </Recommendations>,
  )
  expect(screen.getByText('本场正在看')).toBeVisible()
  expect(screen.queryByText('【短片】')).toBeNull()
  expect(screen.queryByText('换片')).toBeNull()
  expect(screen.queryByText('加入待播')).toBeNull()
  act(() => useAppStore.setState({ connected: false }))
  expect(screen.queryByText('本场正在看')).toBeNull()
  expect(screen.getByText('本场已选中')).toBeVisible()
  act(() =>
    useAppStore.setState({
      hostId: socket.id,
      connected: true,
      messages: [{ ...item, content: '值得一看' }],
    }),
  )
  view.rerender(<HostChat />)
  expect(screen.getByText('已在房间')).toBeVisible()
  expect(screen.getByText('值得一看')).toBeVisible()
  expect(screen.queryByText('确认换片')).toBeNull()
  expect(socket.emitWithAck).not.toHaveBeenCalled()
})

it('采纳后的下一帧已经换房就不显示旧封面，当前房间等首帧时转到后台也能释放海报', () => {
  const { item, selected } = recommendation()
  const provider = { id: 'bilibili', name: '哔哩哔哩' } as const
  const video = { ...selected.source, provider, videoId: 'BV1PnnK61E6r' }
  const source = {
    ...video,
    player: 'native' as const,
    stream: { url: 'fixture', version: 1 },
  }
  useAppStore.setState({
    messages: [{ ...item, provider, state: { status: 'ready', video } }],
  })
  const { container } = render(
    <Recommendations host={null}>
      <div className="chat-message" data-message-id={item.id}>
        <img alt="" />
      </div>
      <div className="video-stage-active">
        <div
          className="cinema-player"
          data-reveal="opening"
          data-frame-ready="false"
        >
          <div className="curtain-art" />
        </div>
      </div>
    </Recommendations>,
  )
  const image = container.querySelector('img')!
  const stage = container.querySelector('.video-stage-active')!
  Object.defineProperties(image, {
    naturalWidth: { value: 100 },
    naturalHeight: { value: 60 },
    complete: { value: true },
  })
  vi.useFakeTimers()
  vi.stubGlobal('CSS', { supports: () => true })
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 60),
  )
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 0, 800, 450),
  )
  const hit = document.elementFromPoint
  document.elementFromPoint = x => (x < 100 ? image : stage)
  const animate = Element.prototype.animate
  let flight!: Animation
  Element.prototype.animate = (_, options) => {
    const animation = { cancel: vi.fn() } as unknown as Animation
    if (typeof options === 'object' && options.id === 'cover-to-stage')
      flight = animation
    return animation
  }
  const publish = (revision: number) =>
    act(() =>
      useAppStore.setState({ media: { ...emptyMedia(revision), source } }),
    )
  try {
    publish(1)
    expect(drawImage).toHaveBeenCalledOnce()
    act(() => useAppStore.setState({ requestId: 'second-room' }))
    vi.advanceTimersToNextFrame()
    expect(document.querySelector('.cover-transition')).toBeNull()
    act(() => useAppStore.setState({ media: emptyMedia(2) }))
    publish(3)
    vi.advanceTimersToNextFrame()
    expect(document.querySelector('.cover-transition')).toBeInTheDocument()
    flight.onfinish!(new Event('finish') as AnimationPlaybackEvent)
    expect(document.querySelector('.cover-transition')).toBeNull()
    expect(stage.querySelector('.cover-projection')).toBeInTheDocument()
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    fireEvent(document, new Event('visibilitychange'))
    expect(stage.querySelector('.cover-projection')).toBeNull()
    expect(flight.cancel).toHaveBeenCalledOnce()
  } finally {
    document.elementFromPoint = hit
    Element.prototype.animate = animate
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
})

it.each(['原样重试', '切换为文字', '修改内容'])(
  '推荐回执超时后%s，仅相同发送意图沿用原消息编号',
  async action => {
    const text = '看看这部 https://b23.tv/sample'
    socket.emitWithAck
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ success: true })
    render(<ChatPanel />)
    const field = screen.getByLabelText('聊天消息')
    fireEvent.change(field, { target: { value: text } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送推荐' }))
    })
    expect(screen.getByRole('alert')).toHaveTextContent('发送未确认')
    expect(field).toHaveValue(text)
    const original = socket.emitWithAck.mock.lastCall![1]
    if (action === '切换为文字') fireEvent.click(screen.getByText('仅发文字'))
    if (action === '修改内容')
      fireEvent.change(field, { target: { value: '晚点看' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^发送(消息|推荐)$/ }))
    })
    expect(socket.emitWithAck).toHaveBeenCalledTimes(2)
    const latest = socket.emitWithAck.mock.lastCall![1]
    if (action === '原样重试') expect(latest).toEqual(original)
    else {
      expect(latest).toEqual({
        id: expect.any(String),
        content: action === '切换为文字' ? text : '晚点看',
      })
      expect(latest.id).not.toBe(original.id)
    }
    expect(field).toHaveValue('')
    expect(screen.queryByRole('alert')).toBeNull()
  },
)

it('输入法选词及回执等待中阻止重复提交，发送时保留手机输入焦点', async () => {
  let finish!: () => void
  socket.emitWithAck.mockReturnValueOnce(
    new Promise(resolve => {
      finish = () => resolve({ success: true })
    }),
  )
  render(<ChatPanel />)
  const input = screen.getByLabelText('聊天消息')
  const form = input.closest('form')!
  input.focus()
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: '一起看' } })
  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false)
  fireEvent.submit(form)
  expect(socket.emitWithAck).not.toHaveBeenCalled()
  fireEvent.compositionEnd(input)
  expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })).toBe(false)
  const send = screen.getByRole('button', { name: '发送消息' })
  expect(fireEvent.pointerDown(send, { pointerType: 'touch' })).toBe(false)
  expect(input).toHaveFocus()
  fireEvent.click(send)
  fireEvent.submit(form)
  expect(socket.emitWithAck).toHaveBeenCalledOnce()
  expect(send).toBeDisabled()
  await act(async () => finish())
  expect(input).toHaveValue('')
})
