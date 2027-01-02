import { deferred } from '@/__tests__/utils/deferred'
import { ackSocket } from '@/__tests__/utils/ackSocket'
import { useAppStore } from '@/stores/useAppStore'
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import toast from 'react-hot-toast'
import { RoomInviteButton } from '../RoomInviteButton'

const emitWithAck = vi.fn()
const member = {
  id: 'original',
  clientId: 'client',
  roomId: 'ab123',
  username: '成员',
  alias: 'A',
}
const copy = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState({
    instanceId: 'sid',
    connected: true,
    currentUser: member,
    socket: ackSocket(member.id, emitWithAck),
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  window.history.replaceState(
    null,
    '',
    '/local-party/room/ab123?other=secret#token=old',
  )
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: copy },
  })
})
afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
})

function invite() {
  render(<RoomInviteButton roomId="ab123" />)
  fireEvent.click(screen.getByRole('button', { name: '邀请朋友' }))
}

it('重连后等成员身份切换到新连接才允许邀请', () => {
  useAppStore.setState({ socket: ackSocket('next', emitWithAck) })
  invite()
  expect(screen.getByRole('button', { name: '邀请朋友' })).toBeDisabled()
  expect(emitWithAck).not.toHaveBeenCalled()
  act(() => useAppStore.setState({ currentUser: { ...member, id: 'next' } }))
  expect(screen.getByRole('button', { name: '邀请朋友' })).toBeEnabled()
})

it('保留部署路径，并用服务端返回的邀请凭据替换旧链接', async () => {
  emitWithAck.mockResolvedValue({ success: true, minutes: 3, token: 'fresh' })
  copy.mockResolvedValue(undefined)
  invite()
  expect(screen.queryByRole('dialog')).toBeNull()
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
    else
      copy.mockRejectedValue(
        new DOMException('#token=private', 'NotAllowedError'),
      )
    invite()
    const input = await screen.findByRole('textbox', {
      name: '手动复制房间链接（房间关闭前有效）',
    })
    expect(console.warn).toHaveBeenCalledWith(
      '邀请链接自动复制失败',
      expect.objectContaining({
        method: mode === 'unavailable' ? 'unavailable' : 'writeText',
        reason:
          mode === 'unavailable' ? 'ClipboardUnavailable' : 'NotAllowedError',
      }),
    )
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(
      'token=',
    )
    expect(input).toHaveValue(
      `${window.location.origin}/local-party/room/ab123?session=sid`,
    )
    expect(toast.success).not.toHaveBeenCalled()
  },
)

it('邀请请求未收到响应时只记录请求失败', async () => {
  emitWithAck.mockRejectedValueOnce(new Error('session=private'))
  invite()
  await screen.findByRole('button', { name: /重试/ })
  expect(console.warn).toHaveBeenCalledExactlyOnceWith(
    '生成邀请链接失败',
    expect.objectContaining({
      stage: 'request',
      elapsedMs: expect.any(Number),
    }),
  )
  expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(
    'private',
  )
})

it('服务端拒绝时显示错误', async () => {
  emitWithAck.mockResolvedValue({
    success: false,
    code: 'forbidden',
    error: '无权操作',
  })
  invite()
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('无权操作'))
  expect(screen.getByRole('button', { name: /重试.*邀请/ })).toBeEnabled()
  expect(copy).not.toHaveBeenCalled()
  expect(console.warn).toHaveBeenCalledExactlyOnceWith(
    '生成邀请链接失败',
    expect.objectContaining({ stage: 'reply', code: 'forbidden' }),
  )
})

it('生成中禁用重复点击，切换房间后到达的旧凭据不会写入剪贴板', async () => {
  const { promise, resolve } = deferred<unknown>()
  emitWithAck.mockReturnValueOnce(promise)
  const view = render(<RoomInviteButton roomId="ab123" />)
  const trigger = screen.getByRole('button', { name: '邀请朋友' })
  fireEvent.click(trigger)
  expect(trigger).toHaveAttribute('aria-disabled', 'true')
  expect(trigger).toHaveAccessibleName(/生成.*邀请/)
  view.rerender(<RoomInviteButton roomId="new" />)
  await act(async () => resolve({ success: true, minutes: 3, token: 'old' }))
  expect(copy).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: '邀请朋友' })).toBeEnabled()
})

it('剪贴板迟到拒绝时不打断聊天，再点邀请可直接手动复制', async () => {
  emitWithAck.mockResolvedValue({ success: true, minutes: 3, token: 'valid' })
  let deny!: () => void
  copy.mockReturnValueOnce(
    new Promise((_, reject) => {
      deny = reject
    }),
  )
  render(
    <>
      <RoomInviteButton roomId="ab123" />
      <input aria-label="聊天消息" />
    </>,
  )
  const trigger = screen.getByRole('button', { name: '邀请朋友' })
  const draft = screen.getByRole('textbox', { name: '聊天消息' })
  fireEvent.click(trigger)
  await waitFor(() => expect(copy).toHaveBeenCalledTimes(1))
  draft.focus()
  await act(async () => deny())
  expect(draft).toHaveFocus()
  expect(screen.getByRole('status')).toHaveTextContent('手动复制')
  fireEvent.click(trigger)
  expect(screen.getByRole('textbox', { name: /手动复制/ })).toHaveFocus()
  expect(emitWithAck).toHaveBeenCalledTimes(1)
})

it('手动复制可按 Escape 回到邀请，失效的免密链接不能再次复制', async () => {
  emitWithAck.mockResolvedValue({ success: true, minutes: 3, token: 'valid' })
  copy.mockRejectedValue(new Error('denied'))
  invite()
  const input = await screen.findByRole('textbox')
  fireEvent.keyDown(input, { key: 'Escape' })
  const trigger = screen.getByRole('button', { name: '邀请朋友' })
  expect(trigger).toHaveFocus()
  expect(screen.queryByRole('textbox')).toBeNull()
  vi.useFakeTimers()
  try {
    await act(async () => fireEvent.click(trigger))
    expect(screen.getByRole('textbox')).toHaveFocus()
    act(() => {
      vi.advanceTimersByTime(180000)
    })
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(trigger).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent('已过期')
  } finally {
    vi.useRealTimers()
  }
})

it.each(['allowed', 'denied'])(
  '权限提示停留超过免密有效期后返回 %s，提示重试且不再提供过期链接',
  async permission => {
    emitWithAck.mockResolvedValue({ success: true, minutes: 3, token: 'valid' })
    let finish!: () => void
    copy.mockReturnValueOnce(
      new Promise<void>((resolve, reject) => {
        finish = permission === 'allowed' ? resolve : reject
      }),
    )
    vi.useFakeTimers()
    try {
      render(<RoomInviteButton roomId="ab123" />)
      const trigger = screen.getByRole('button', { name: '邀请朋友' })
      await act(async () => fireEvent.click(trigger))
      expect(copy).toHaveBeenCalledTimes(1)
      act(() => {
        vi.advanceTimersByTime(180000)
      })
      await act(async () => finish())
      expect(screen.getByRole('status')).toHaveTextContent('已过期')
      expect(screen.queryByRole('textbox')).toBeNull()
      expect(trigger).toHaveAccessibleName(/重试/)
      copy.mockResolvedValueOnce(undefined)
      await act(async () => fireEvent.click(trigger))
      expect(emitWithAck).toHaveBeenCalledTimes(2)
      expect(screen.getByRole('status')).toHaveTextContent('已复制')
    } finally {
      vi.useRealTimers()
    }
  },
)

it('优先写入 ClipboardItem 失败时记录写入方式和异常类型', async () => {
  emitWithAck.mockResolvedValue({ success: true, minutes: 3, token: 'fresh' })
  vi.stubGlobal('ClipboardItem', class {})
  try {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        write: vi.fn().mockRejectedValue(new TypeError()),
        writeText: copy,
      },
    })
    invite()
    await screen.findByRole('textbox')
    expect(console.warn).toHaveBeenCalledWith(
      '邀请链接自动复制失败',
      expect.objectContaining({ method: 'write', reason: 'TypeError' }),
    )
    expect(copy).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('免密链接到期但后台定时器尚未运行时阻止复制，普通链接不受此期限影响', async () => {
  vi.useFakeTimers()
  try {
    emitWithAck
      .mockResolvedValueOnce({ success: true, minutes: 1, token: 'temporary' })
      .mockResolvedValueOnce({ success: true })
    copy.mockRejectedValue(Error('denied'))
    render(<RoomInviteButton roomId="ab123" />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button'))
    })
    const manual = screen.getByRole('textbox')
    const now = Date.now()
    expect(manual).toHaveAccessibleName(/1 分钟有效/)
    vi.setSystemTime(now + 59999)
    expect(fireEvent.copy(manual)).toBe(true)
    vi.setSystemTime(now + 60000)
    expect(fireEvent.copy(manual)).toBe(false)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('已过期')
    await act(async () => {
      fireEvent.click(screen.getByRole('button'))
    })
    const permanent = screen.getByRole('textbox')
    expect(permanent).toHaveValue(
      window.location.origin + '/local-party/room/ab123?session=sid',
    )
    vi.setSystemTime(now + 360001)
    expect(fireEvent.copy(permanent)).toBe(true)
    expect(emitWithAck).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})
