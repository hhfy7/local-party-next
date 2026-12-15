import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore } from 'zustand'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/stores/useAppStore'
import { emptyMedia } from '@local-party/shared'
import { SharePicker } from '../SharePicker'
import type { ShareMessage } from '@local-party/shared'
import { ShareCard } from '../ShareCard'
import { ShareContext } from '../shareContext'
import type { TransferView } from '../TransferSession'

vi.mock('@/components/ui/Dialog', () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => children,
}))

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
function setup(
  views: TransferView[],
  size = message.size,
  matchesVideo = true,
) {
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
    matchesVideo,
    openSameFile: vi.fn(),
    showMessage: vi.fn(),
    retry: vi.fn(),
  }
  const card = (state: ShareMessage['state']) => (
    <ShareContext.Provider value={context}>
      <ShareCard message={{ ...message, state, size }} time="12:00:00" />
    </ShareContext.Provider>
  )
  const { rerender } = render(card(message.state))
  return {
    actions,
    retry: context.retry,
    openSameFile: context.openSameFile,
    update: (state: ShareMessage['state']) => rerender(card(state)),
  }
}

it('停滞时直接显示等待步骤，保留进度和取消，隐藏过期速度', () => {
  setup([
    { ...view, delay: '接收端已收到分片，仍在等本机写入', bytesPerSecond: 12 },
  ])
  expect(screen.getByText(/仍在等本机写入/)).toBeVisible()
  expect(screen.getByRole('button', { name: '取消传输' })).toBeVisible()
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '45')
  expect(screen.queryByText(/余 /)).toBeNull()
})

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
it.each(['awaiting', 'discarded', 'saved'] as const)(
  '迟到的成功历史不能覆盖本机 %s',
  phase => {
    const { update } = setup([{ ...view, phase }])
    update({ status: 'completed' })
    expect(screen.getByRole('region')).toHaveAttribute('data-phase', phase)
    expect(screen.queryByText('视频传输完成')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  },
)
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

it('P1-07 重连收到房间失败卡，仍提示本机已保存且可自行打开', () => {
  const { update } = setup([
    {
      ...view,
      phase: 'saved',
      reason: '本机已保存，房间未确认接收。可自行打开已保存的文件。',
    },
  ])
  update({ status: 'failed', reason: '对方已离开，请重新分享' })
  expect(screen.getByRole('status')).toHaveTextContent('本机已保存')
  expect(screen.getByRole('region')).toHaveTextContent('可自行打开')
  expect(screen.getByRole('region')).not.toHaveTextContent('重新分享')
  expect(screen.queryByRole('button')).toBeNull()
})
it('P2-04 分享卡可访问名包含接收者与时间', () => {
  setup([view])
  expect(
    screen.getByRole('region', { name: /文件传输.*苏.*12:00:00/ }),
  ).toBeVisible()
})

afterEach(() => {
  act(() => useAppStore.setState(useAppStore.getInitialState(), true))
  vi.unstubAllGlobals()
})

it('P1-03 大文件保留接受、拒绝及选择保存位置，低空间提示不阻断操作', async () => {
  vi.stubGlobal('navigator', {
    storage: { estimate: async () => ({ quota: 1024, usage: 0 }) },
  })
  vi.stubGlobal('showSaveFilePicker', vi.fn())
  const { actions, update } = setup(
    [{ ...view, phase: 'invited', reason: '上次选择被拒绝' }],
    129 * 1024 ** 2,
  )
  update({ status: 'offered' })
  expect(await screen.findByText(/浏览器估计可用 1 KB/)).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent('上次选择被拒绝')
  for (const name of ['接受', '选择保存位置并接收', '拒绝'])
    fireEvent.click(screen.getByRole('button', { name }))
  expect(actions.acceptTransfer.mock.calls).toEqual([
    ['session'],
    ['session', true],
  ])
  expect(actions.rejectTransfer).toHaveBeenCalledExactlyOnceWith('session')
})

const identity = {
  fileName: 'movie.mp4',
  fileSize: 100,
  fileHash: 'a'.repeat(64),
}
const host = {
  roomId: 'room',
  username: '房主',
  clientId: 'owner',
  id: 'socket',
}
const guest = { ...host, id: 'guest-socket', clientId: 'guest', username: '苏' }
const media = {
  ...emptyMedia(1),
  source: { kind: 'file' as const, file: identity },
}

it.each(['failed', 'saved'] as const)(
  '仅当前片未匹配的接收者可从 %s 卡打开同片',
  phase => {
    useAppStore.setState({
      hostId: host.id,
      currentUser: guest,
      media,
      connected: true,
    })
    const { update, openSameFile } = setup(
      [{ ...view, phase }],
      message.size,
      false,
    )
    update({ status: 'failed', reason: '未确认' })
    const open = () => screen.queryByRole('button', { name: '打开同一文件' })
    fireEvent.click(open()!)
    expect(openSameFile).toHaveBeenCalledOnce()
    act(() =>
      useAppStore.setState({
        messages: [{ ...message, id: 'new', state: { status: 'offered' } }],
      }),
    )
    expect(open()).toBeNull()
    act(() =>
      useAppStore.setState({
        messages: [],
        currentUser: { ...guest, clientId: 'observer' },
      }),
    )
    expect(open()).toBeNull()
    act(() =>
      useAppStore.setState({
        currentUser: guest,
        media: { ...media, revision: 2 },
      }),
    )
    expect(open()).toBeNull()
  },
)

it('刷新后的房间历史不能替代接收端本机文件', () => {
  useAppStore.setState({ currentUser: guest, media: emptyMedia(2) })
  const { update } = setup([])
  update({ status: 'completed' })
  expect(screen.getByRole('status')).toHaveTextContent('曾接收，本机未打开')
  expect(screen.queryByText('视频传输完成')).toBeNull()
})

it('A4 复制诊断时只使用房间记录，重试定位当前连接，成员匹配后停止重试', async () => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  useAppStore.setState({
    hostId: host.id,
    currentUser: host,
    connected: true,
    users: [host, guest],
    media,
  })
  const { update, retry } = setup([])
  update({ status: 'failed', reason: '连接失败', details: '已确认 0 B' })
  expect(screen.getByText('复制详情')).toBeVisible()
  expect(screen.getByText('连接失败')).toBeVisible()
  fireEvent.click(screen.getByText('复制详情'))
  expect(await screen.findByText('已复制')).toBeVisible()
  expect(writeText).toHaveBeenCalledExactlyOnceWith('连接失败\n已确认 0 B')
  fireEvent.click(screen.getByText('重新分享当前视频'))
  expect(retry).toHaveBeenCalledExactlyOnceWith(guest.id)
  act(() =>
    useAppStore.setState({
      users: [host, { ...guest, matchedRevision: 1, playbackStatus: 'failed' }],
    }),
  )
  expect(screen.queryByText('重新分享当前视频')).toBeNull()
})

it('A3 匹配但播放失败的成员仍不重复传片，已有邀请与并发独立计算', () => {
  useAppStore.setState({ messages: [message], media })
  const users = [
    guest,
    {
      ...guest,
      id: 'other',
      clientId: 'other',
      username: '白',
      matchedRevision: 1,
      playbackStatus: 'failed' as const,
    },
    ...['甲', '乙', '丙'].map(id => ({
      ...guest,
      id,
      clientId: id,
      username: id,
    })),
  ]
  const onShare = vi.fn()
  const { unmount } = render(
    <SharePicker
      users={users}
      file={{ ...identity, fileSize: 4 * 1024 ** 3 }}
      onShare={onShare}
      onCancel={vi.fn()}
    />,
  )
  expect(screen.getByText('已有邀请')).toBeVisible()
  expect(screen.getByText('已匹配')).toBeVisible()
  expect(screen.getByRole('button', { name: '邀请 0 位成员' })).toBeDisabled()
  for (const id of ['甲', '乙'])
    fireEvent.click(screen.getByRole('checkbox', { name: '邀请 ' + id }))
  expect(
    screen.getByRole('button', { name: '邀请 2 位成员 预计发送总量 8 GB' }),
  ).toBeEnabled()
  expect(screen.getByRole('checkbox', { name: '邀请 丙' })).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: '邀请 乙' }))
  expect(
    screen.getByRole('button', { name: '邀请 1 位成员 预计发送总量 4 GB' }),
  ).toBeEnabled()
  fireEvent.click(screen.getByRole('checkbox', { name: '邀请 丙' }))
  fireEvent.click(screen.getByRole('button', { name: /邀请 2 位成员/ }))
  expect(onShare).toHaveBeenCalledExactlyOnceWith(['甲', '丙'])
  unmount()
})
