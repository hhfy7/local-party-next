import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore } from 'zustand'
import { afterEach, expect, it, vi } from 'vitest'
import { emptyMedia, type ShareMessage } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { ShareMarkers } from '@/features/player/ShareMarkers'
import { ShareCard } from '../ShareCard'
import { ShareContext } from '../shareContext'
import type { TransferView } from '../TransferSession'

const base: ShareMessage = {
  type: 'share',
  id: '1',
  transferId: 't1',
  timestamp: 1000,
  sender: '林',
  recipient: '苏',
  recipientClientId: 'guest',
  content: 'film.mp4',
  size: 100,
  revision: 1,
  position: 12,
  state: { status: 'rejected' },
}
const retry: ShareMessage = {
  ...base,
  id: '2',
  transferId: 't2',
  state: { status: 'offered' },
}
const other: ShareMessage = {
  ...base,
  id: '3',
  transferId: 't3',
  recipient: '白',
  recipientClientId: 'other',
  state: { status: 'accepted' },
}
const history: ShareMessage = {
  ...base,
  id: '4',
  transferId: 't4',
  state: { status: 'completed' },
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  act(() => useAppStore.setState(useAppStore.getInitialState(), true))
})
function setup(actionable: boolean, messages: ShareMessage[]) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(640)
  const showMessage = vi.fn()
  const actions = {
    shareFile: vi.fn(),
    acceptTransfer: vi.fn(),
    rejectTransfer: vi.fn(),
    cancelTransfer: vi.fn(),
    hasActive: vi.fn(),
  }
  const views: TransferView[] = actionable
    ? [
        {
          id: 't2',
          revision: 1,
          bytes: 0,
          phase: 'invited',
          direction: 'receive',
          file: {
            name: 'film.mp4',
            size: 100,
            type: 'video/mp4',
            sha256: 'a'.repeat(64),
          },
        },
      ]
    : []
  useAppStore.setState({
    media: emptyMedia(1),
    messages,
    currentUser: {
      id: 'socket',
      username: '苏',
      clientId: 'guest',
      roomId: 'AAAAA',
    },
  })
  const viewStore = createStore(() => ({ views }))
  render(
    <ShareContext.Provider
      value={{
        p2p: { viewStore, actions },
        showMessage,
        matchesVideo: true,
        openSameFile: null,
        retry: vi.fn(),
      }}
    >
      <ShareMarkers duration={60} />
      {messages.map(message => (
        <ShareCard key={message.id} message={message} time="00:00:01" />
      ))}
    </ShareContext.Provider>,
  )
  return showMessage
}

it.each([
  [true, [base, retry, other, history], retry],
  [false, [base, retry, other, history], other],
  [false, [base, history], history],
] as const)(
  'P2-03 同一时间点先定位本人可回应的邀请，再取最新活动卡或历史卡（可回应 %s）',
  (actionable, messages, expected) => {
    const showMessage = setup(actionable, [...messages])
    const marker = screen.getByRole('button', { name: /查看分享/ })
    fireEvent.click(marker)
    expect(showMessage).toHaveBeenCalledExactlyOnceWith(expected.id)
    expect(marker).toHaveAttribute('aria-controls', 'share-' + expected.id)
    expect(marker.getAttribute('aria-label')).toContain(expected.recipient)
    const names = screen
      .getAllByRole('region')
      .map(el => el.getAttribute('aria-label'))
    expect(new Set(names).size).toBe(messages.length)
  },
)
