import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import toast from 'react-hot-toast'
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
afterEach(cleanup)

function invite() {
  render(<RoomInviteButton roomId="ab123" />)
  fireEvent.click(screen.getByRole('button', { name: '复制房间邀请链接' }))
}

it('保留部署路径，并用服务端返回的邀请凭据替换旧链接', async () => {
  emitWithAck.mockResolvedValue({ success: true, token: 'fresh' })
  copy.mockResolvedValue(undefined)
  invite()
  await waitFor(() =>
    expect(copy).toHaveBeenCalledWith(
      `${window.location.origin}/local-party/room/ab123?session=sid#token=fresh`,
    ),
  )
  expect(emitWithAck).toHaveBeenCalledWith('generate_invite_token', {
    roomId: 'ab123',
  })
})

it.each(['unavailable', 'denied'])(
  '剪贴板 %s 时显示真实链接供用户复制',
  async mode => {
    emitWithAck.mockResolvedValue({ success: true })
    if (mode === 'unavailable')
      Object.defineProperty(navigator, 'clipboard', { value: undefined })
    else copy.mockRejectedValue(new Error('Permission denied'))
    invite()
    const input = await screen.findByRole('textbox', {
      name: '手动复制房间链接（房间关闭前有效）',
    })
    expect(input).toHaveValue(
      `${window.location.origin}/local-party/room/ab123?session=sid`,
    )
    expect(toast.success).not.toHaveBeenCalled()
  },
)

it('服务端拒绝时显示错误', async () => {
  emitWithAck.mockResolvedValue({
    success: false,
    code: 'forbidden',
    error: '无权操作',
  })
  invite()
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('无权操作'))
  expect(copy).not.toHaveBeenCalled()
})
