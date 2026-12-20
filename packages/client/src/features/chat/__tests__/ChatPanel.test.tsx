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
