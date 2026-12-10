import { fireEvent, render, screen } from '@testing-library/react'
import { createStore } from 'zustand'
import { expect, it, vi } from 'vitest'
import type { ShareMessage } from '@local-party/shared'
import { ShareCard } from '../ShareCard'
import { ShareContext } from '../shareContext'
import type { TransferView } from '../TransferSession'

const message: ShareMessage = {
  id: 'card',
  transferId: 'session',
  type: 'share',
  timestamp: 0,
  sender: '林',
  recipient: '苏',
  recipientClientId: 'guest',
  content: 'film.mp4',
  size: 100,
  revision: 1,
  position: 12,
  state: { status: 'accepted' },
}
const view: TransferView = {
  id: 'session',
  phase: 'transferring',
  direction: 'receive',
  bytes: 45,
  revision: 1,
  file: {
    name: message.content,
    type: 'video/mp4',
    size: 100,
    sha256: 'a'.repeat(64),
  },
}
function setup(views: TransferView[]) {
  const actions = {
    shareFile: vi.fn(),
    acceptTransfer: vi.fn(),
    rejectTransfer: vi.fn(),
    cancelTransfer: vi.fn(),
    hasActive: vi.fn(),
  }
  const p2p = { viewStore: createStore(() => ({ views })), actions }
  const context = {
    p2p,
    matchesVideo: true,
    showMessage: vi.fn(),
    retry: vi.fn(),
  }
  const card = (state: ShareMessage['state']) => (
    <ShareContext.Provider value={context}>
      <ShareCard message={{ ...message, state }} time="12:00:00" />
    </ShareContext.Provider>
  )
  const { rerender } = render(card(message.state))
  return {
    actions,
    update: (state: ShareMessage['state']) => rerender(card(state)),
  }
}

it('显示实际接收字节，只有确认完成后百分比才变为勾', () => {
  const { actions, update } = setup([view])
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '45')
  fireEvent.click(screen.getByRole('button', { name: '取消传输' }))
  expect(actions.cancelTransfer).toHaveBeenCalledWith(view.id)
  update({ status: 'completed' })
  expect(screen.queryByRole('progressbar')).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent('视频传输完成')
  expect(screen.getByRole('region')).toHaveAttribute('data-phase', 'completed')
})
it('收齐字节尚待确认时保持 99%', () => {
  setup([{ ...view, bytes: 100, phase: 'confirming' }])
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '99')
})
it('旁观成员可以查看分享，但只有双方拥有传输操作和字节进度', () => {
  const { update } = setup([])
  update({ status: 'offered' })
  expect(screen.queryByRole('button')).toBeNull()
  update({ status: 'accepted' })
  expect(screen.queryByRole('progressbar')).toBeNull()
  update({ status: 'rejected' })
  expect(screen.getByRole('status')).toHaveTextContent('分享已被拒绝')
})
