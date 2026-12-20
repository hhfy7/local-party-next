import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RoomInviteButton } from '../RoomInviteButton'

const { emitWithAck } = vi.hoisted(() => ({ emitWithAck: vi.fn() }))
vi.mock('@/stores/useAppStore', () => {
  const state = {
    instanceId: 'sid',
    connected: true,
    socket: { timeout: () => ({ emitWithAck }) },
  }
  return {
    useAppStore: (selector: (store: typeof state) => unknown) =>
      selector(state),
  }
})

const copy = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  window.history.replaceState(null, '', '/local-party/room/ab123#token=old')
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: copy },
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const button = (name: string) => screen.getByRole('button', { name })
const open = () => fireEvent.click(button('邀请朋友'))
const base = window.location.origin + '/local-party/room/ab123?session=sid'
function setup() {
  const view = render(<RoomInviteButton roomId="ab123" />)
  open()
  return view
}
async function prepare(token?: string) {
  emitWithAck.mockResolvedValue({ success: true, token })
  const view = setup()
  await waitFor(() => expect(button('复制链接')).toBeEnabled())
  return view
}

it('打开邀请只准备链接，点击后保留部署路径并替换旧凭据，仅提供两个外发选项', async () => {
  copy.mockResolvedValue(undefined)
  await prepare('fresh')
  expect(screen.getByRole('dialog', { name: '邀请朋友' })).toBeVisible()
  expect(screen.getByText('来一起看电影吧')).toBeVisible()
  expect(emitWithAck).toHaveBeenCalledWith('generate_invite_token', {
    roomId: 'ab123',
  })
  expect(copy).not.toHaveBeenCalled()
  await act(async () => fireEvent.click(button('复制链接')))
  expect(copy).toHaveBeenCalledWith(base + '#token=fresh')
  expect(screen.getByRole('status')).toHaveTextContent('已复制免密邀请链接')
  expect(button('复制卡片')).toBeEnabled()
  expect(screen.getByRole('dialog').querySelectorAll('button')).toHaveLength(3)
  fireEvent.click(button('关闭邀请'))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it.each(['unavailable', 'denied'])(
  '剪贴板 %s 时选中实际链接供用户手动复制',
  async mode => {
    if (mode === 'unavailable')
      Object.defineProperty(navigator, 'clipboard', { value: undefined })
    else copy.mockRejectedValue(new Error('denied'))
    await prepare()
    fireEvent.click(button('复制链接'))
    const field = await screen.findByRole('textbox', {
      name: '手动复制房间链接',
    })
    expect(field).toHaveValue(base)
    expect(field).toHaveFocus()
    expect(field).toHaveProperty('selectionEnd', base.length)
  },
)

it('仅支持纯文字时复制卡片会写入同场链接，明确告知结果', async () => {
  copy.mockResolvedValueOnce(undefined)
  await prepare('fresh')
  await act(async () => fireEvent.click(button('复制卡片')))
  expect(copy).toHaveBeenCalledWith(base + '#token=fresh')
  expect(screen.getByRole('status')).toHaveTextContent('已改为复制链接')
  expect(screen.getByRole('status')).not.toHaveTextContent('已复制图文邀请')
})

it('手动复制整条图文邀请同时提供网页和纯链接，部分选中不改写', async () => {
  Object.defineProperty(navigator, 'clipboard', { value: undefined })
  await prepare('with+reserved=')
  fireEvent.click(button('复制卡片'))
  const field = await screen.findByRole<HTMLInputElement>('textbox', {
    name: '手动复制图文邀请',
  })
  const setData = vi.fn()
  fireEvent.copy(field, { clipboardData: { setData } })
  const link = base + '#token=with%2Breserved%3D'
  expect(setData).toHaveBeenCalledWith('text/plain', link)
  expect(setData).toHaveBeenCalledWith(
    'text/html',
    expect.stringContaining('href="' + link + '"'),
  )
  field.setSelectionRange(1, 3)
  fireEvent.copy(field, { clipboardData: { setData } })
  expect(setData).toHaveBeenCalledTimes(2)
})

it('服务端拒绝时可在原处重试，未授权时不提供外发链接', async () => {
  emitWithAck
    .mockResolvedValueOnce({ success: false, error: '无权操作' })
    .mockResolvedValueOnce({ success: true })
  setup()
  expect(await screen.findByRole('alert')).toHaveTextContent('无权操作')
  expect(screen.queryByText('复制卡片')).toBeNull()
  await act(async () => fireEvent.click(button('重新生成邀请')))
  expect(button('复制卡片')).toBeEnabled()
  expect(copy).not.toHaveBeenCalled()
})

it('生成时禁用复制，换房后旧凭据不会写入剪贴板', async () => {
  let resolve!: (value: unknown) => void
  emitWithAck.mockReturnValueOnce(
    new Promise(done => {
      resolve = done
    }),
  )
  const view = setup()
  expect(button('复制链接')).toBeDisabled()
  view.rerender(<RoomInviteButton roomId="new" />)
  await act(async () => resolve({ success: true, token: 'old' }))
  expect(copy).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('关闭再打开，前一次请求晚到不能覆盖新的邀请', async () => {
  let resolve!: (value: unknown) => void
  emitWithAck
    .mockReturnValueOnce(
      new Promise(done => {
        resolve = done
      }),
    )
    .mockResolvedValueOnce({ success: true, token: 'new' })
  copy.mockResolvedValue(undefined)
  setup()
  fireEvent.click(button('关闭邀请'))
  await act(async () => open())
  await act(async () => resolve({ success: true, token: 'old' }))
  await act(async () => fireEvent.click(button('复制链接')))
  expect(copy).toHaveBeenCalledWith(base + '#token=new')
})

it('剪贴板迟到拒绝不打断聊天，关闭的面板不会自行弹出', async () => {
  let deny!: () => void
  copy.mockReturnValueOnce(
    new Promise((_, reject) => {
      deny = reject
    }),
  )
  await prepare('fresh')
  render(<input aria-label="聊天消息" />)
  fireEvent.click(button('复制链接'))
  fireEvent.click(button('关闭邀请'))
  const draft = screen.getByRole('textbox', { name: '聊天消息' })
  draft.focus()
  await act(async () => deny())
  expect(draft).toHaveFocus()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it.each(['manual', 'allowed', 'denied'])(
  '免密邀请在 %s 时过期，不再提供旧链接，可重新生成',
  async mode => {
    let finish!: () => void
    if (mode === 'manual') copy.mockRejectedValueOnce(new Error('denied'))
    else
      copy.mockReturnValueOnce(
        new Promise<void>((resolve, reject) => {
          finish = mode === 'allowed' ? resolve : reject
        }),
      )
    vi.useFakeTimers()
    emitWithAck.mockResolvedValue({ success: true, token: 'valid' })
    setup()
    await act(async () => {})
    await act(async () => fireEvent.click(button('复制链接')))
    if (mode === 'manual') expect(screen.getByRole('textbox')).toHaveFocus()
    await act(async () => {
      vi.advanceTimersByTime(180000)
    })
    if (mode !== 'manual') await act(async () => finish())
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent('已过期')
    await act(async () => fireEvent.click(button('重新生成邀请')))
    expect(emitWithAck).toHaveBeenCalledTimes(2)
    expect(button('复制链接')).toBeEnabled()
  },
)
