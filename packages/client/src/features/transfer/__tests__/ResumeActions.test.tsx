import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createStore } from 'zustand'
import type { ShareMessage } from '@local-party/shared'
import { ShareCard } from '../ShareCard'
import { ShareContext } from '../shareContext'
import type { TransferView } from '../TransferSession'
import * as storage from '../resumeStore'

const MB = 1024 ** 2
const record = {
  id: 'a'.repeat(32),
  disk: true,
  transferId: 'old',
  instanceId: 'room',
  sender: 'host',
  receiver: 'guest',
  revision: 1,
  size: 256 * MB,
  bytes: 192 * MB,
  sha256: 'b'.repeat(64),
  expiresAt: Date.now() + 60_000,
}
vi.mock('../useResume', () => ({
  useResume: (_: unknown, phase: string) =>
    phase === 'invited' || phase === 'failed' ? record : null,
}))

function show(invited = true) {
  const msg: ShareMessage = {
    id: 'msg',
    type: 'share',
    senderAlias: 'A',
    recipientAlias: 'B',
    timestamp: 0,
    sender: '林',
    recipient: '苏',
    recipientClientId: 'guest',
    transferId: invited ? 'new' : 'old',
    revision: 1,
    content: 'film.mp4',
    size: record.size,
    position: 0,
    state: invited
      ? { status: 'offered' }
      : { status: 'failed', reason: '原传输已中断' },
  }
  const view: TransferView = {
    id: msg.transferId,
    direction: 'receive',
    phase: 'invited',
    bytes: 0,
    revision: 1,
    file: {
      name: msg.content,
      type: 'video/mp4',
      size: msg.size,
      sha256: record.sha256,
    },
  }
  const actions = {
    shareFile: vi.fn(),
    acceptTransfer: vi.fn(),
    rejectTransfer: vi.fn(),
    cancelTransfer: vi.fn(),
    hasActive: vi.fn(),
  }
  const viewStore = createStore(() => ({ views: invited ? [view] : [] }))
  const context = {
    p2p: { viewStore, actions },
    matchesVideo: false,
    openSameFile: null,
    showMessage: vi.fn(),
    retry: vi.fn(),
  }
  render(
    <ShareContext.Provider value={context}>
      <ShareCard message={msg} time="12:00:00" />
    </ShareContext.Provider>,
  )
  return {
    actions,
    update: (change: Partial<TransferView>) =>
      act(() => viewStore.setState({ views: [{ ...view, ...change }] })),
  }
}
const button = (name: string) => screen.getByRole('button', { name })
const tap = { detail: 1, clientX: 168, clientY: 445 }

it.each([true, false])(
  '同位置连点不能删除暂存，其他位置仍可确认，受邀 %s',
  async invited => {
    const discard = vi.spyOn(storage, 'discardResume').mockResolvedValue(true)
    try {
      const { actions } = show(invited)
      fireEvent.click(button(invited ? '从头接收' : '删除暂存'), tap)
      const confirm = button(invited ? '确认从头接收' : '确认删除')
      fireEvent.click(confirm, { ...tap, clientX: 170 })
      expect(discard).not.toHaveBeenCalled()
      expect(actions.acceptTransfer).not.toHaveBeenCalled()
      await act(async () => {
        fireEvent.click(confirm, { ...tap, clientX: 62 })
      })
      if (invited)
        expect(actions.acceptTransfer).toHaveBeenCalledWith(
          'new',
          false,
          expect.objectContaining({ action: 'restart' }),
        )
      else expect(discard).toHaveBeenCalledOnce()
    } finally {
      discard.mockRestore()
    }
  },
)

it('键盘确认默认保留，取消回到原按钮，继续接收后焦点留在原卡', () => {
  const { actions } = show()
  fireEvent.click(button('从头接收'))
  expect(button('保留暂存')).toHaveFocus()
  fireEvent.keyDown(button('保留暂存'), { key: 'Escape' })
  expect(button('从头接收')).toHaveFocus()
  fireEvent.click(button('继续接收'))
  expect(screen.getByRole('region')).toHaveFocus()
  expect(actions.acceptTransfer).toHaveBeenCalledWith(
    'new',
    false,
    expect.objectContaining({ action: 'continue' }),
  )
})

it('校验百分比不覆盖总进度环，排队、连接和接收都沿用实际可复用位置', () => {
  const { update } = show()
  const ring = screen.getByRole('progressbar')
  const arc = ring.querySelector('.share-arc')
  expect(ring).toHaveAttribute('aria-valuenow', '75')
  update({
    phase: 'preparing',
    staged: record.bytes,
    reason: '正在校验已接收的部分 · 36%',
  })
  expect(screen.getByText(/校验.*36%/)).toBeVisible()
  expect(ring).toHaveAttribute('aria-valuenow', '75')
  for (const phase of ['queued', 'connecting'] as const) {
    update({ phase, staged: 128 * MB })
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '50',
    )
    expect(screen.queryByText(/本次新增|已写入/)).toBeNull()
  }
  update({ phase: 'transferring', bytes: 160 * MB, reused: 128 * MB })
  expect(screen.getByRole('progressbar').querySelector('.share-arc')).toBe(arc)
  expect(ring).toHaveAttribute('aria-valuenow', '62')
  expect(screen.getByText(/复用 128 MB · 本次新增 32 MB/)).toBeVisible()
})
