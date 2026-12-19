import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore, type AppState } from '@/stores/useAppStore'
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
      id: String(i),
      memberId: 'other',
      username: '伙伴',
      timestamp: i,
      content,
    })),
  })
}

it('填入本房聊天只起草邀请，保留已有文字和输入法组词，需手动确认发送', async () => {
  const { rerender } = render(<ChatPanel />)
  const field = screen.getByLabelText('聊天消息')
  const url = invite()
  fireEvent.compositionStart(field)
  rerender(<ChatPanel inviteDraft={{ url }} />)
  expect(field).toHaveValue('')
  fireEvent.compositionEnd(field)
  fireEvent.change(field, { target: { value: '还有草稿' } })
  rerender(<ChatPanel inviteDraft={{ url }} />)
  expect(field).toHaveValue('还有草稿')
  expect(screen.getByRole('alert')).toHaveTextContent('草稿')
  fireEvent.change(field, { target: { value: '' } })
  rerender(<ChatPanel inviteDraft={{ url }} />)
  expect(field).toHaveValue(url)
  expect(field).toHaveFocus()
  expect(screen.getByRole('status')).toHaveTextContent('放映邀请')
  expect(socket.emitWithAck).not.toHaveBeenCalled()
  socket.emitWithAck.mockResolvedValueOnce({ success: true })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '发送邀请' }))
  })
  expect(socket.emitWithAck).toHaveBeenCalledWith('send_message', {
    id: expect.any(String),
    content: url,
  })
})

it('仅发文字的邀请不展开，保留原链接', async () => {
  receive(invite())
  useAppStore.setState({
    messages: useAppStore
      .getState()
      .messages.map(message => ({ ...message, plain: true as const })),
  })
  const field = render(<ChatPanel />).getByLabelText('聊天消息')
  expect(screen.getByText(invite())).toBeVisible()
  fireEvent.change(field, { target: { value: invite() } })
  fireEvent.click(screen.getByRole('button', { name: '仅发文字' }))
  expect(screen.getByRole('button', { name: '改为邀请' })).toBeVisible()
  socket.emitWithAck.mockResolvedValueOnce({ success: true })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
  })
  expect(socket.emitWithAck).toHaveBeenCalledWith('send_message', {
    id: expect.any(String),
    content: invite(),
    plain: true,
  })
})

it('按场次标记本房与过期邀请，其他房间需主动查看才能在新标签页打开', () => {
  const other = invite('2BCDE')
  receive(invite(), invite('ABCDE', 'previous'), other)
  render(<ChatPanel />)
  expect(screen.getByText('已在这个房间')).toBeVisible()
  expect(screen.getByText('原场次已结束')).toBeVisible()
  expect(screen.queryByRole('link')).toBeNull()
  const view = screen.getByRole('button', { name: '查看邀请' })
  fireEvent.click(view)
  expect(screen.getByRole('dialog', { name: '放映邀请' })).toBeVisible()
  const link = screen.getByRole('link', { name: '打开邀请' })
  expect(link).toHaveAttribute('href', other)
  expect(link).toHaveAttribute('target', '_blank')
  expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(view).toHaveFocus()
})

it('跨来源、错误部署路径、混合文字、其他参数和五位短号都只按文字显示', () => {
  const texts = [
    'ABCDE',
    '来看看 ' + invite(),
    invite().replace(location.origin, 'https://example.org'),
    invite().replace('/room/', '/alt/room/'),
    invite().replace('://', '://user@'),
    invite() + '&session=other',
    invite() + '#other',
    invite() + ' ' + invite(),
  ]
  receive(...texts)
  render(<ChatPanel />)
  for (const text of texts) expect(screen.getByText(text)).toBeVisible()
  expect(screen.queryByRole('button', { name: '查看邀请' })).toBeNull()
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
