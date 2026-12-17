import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  emptyMedia,
  seriesCountdown,
  type PlaybackSnapshot,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { SeriesBanner } from '../SeriesBanner'

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it.each([
  [1, 24.99, 0],
  [1, 25, 5],
  [2, 20, 5],
  [2, 24.99, 3],
  [2, 29.99, 1],
  [2, 30, 0],
  [1, NaN, 0],
])('倍速 %s，位置 %s 的倒计时为 %s', (rate, time, seconds) => {
  expect(seriesCountdown(30, time, rate)).toBe(seconds)
})

function setup(ended = false) {
  const emitWithAck = vi.fn()
  const emit = vi.fn()
  const video = document.createElement('video')
  const playback: PlaybackSnapshot = {
    revision: 1,
    sequence: 5,
    kind: ended ? 'ended' : 'heartbeat',
    state: ended ? 'ended' : 'playing',
    timestamp: ended ? 30 : 25,
    rate: 1,
    sampledAt: Date.now(),
    lastSeek: null,
  }
  useAppStore.setState({
    connected: true,
    hostId: 'host',
    requestId: 'invitation',
    currentUser: {
      id: 'host',
      clientId: '1',
      username: '房主',
      roomId: 'ABCDE',
    },
    media: { ...emptyMedia(1), playback },
    socket: {
      id: 'host',
      connected: true,
      timeout: () => ({ emitWithAck }),
      emit,
    } as unknown as ReturnType<typeof useAppStore.getState>['socket'],
  })
  Object.defineProperties(video, {
    duration: { value: 30 },
    paused: { writable: true, value: false },
    pause: {
      value: () => Object.defineProperty(video, 'paused', { value: true }),
    },
  })
  video.currentTime = playback.timestamp
  const update = (data: Partial<PlaybackSnapshot>) =>
    act(() => {
      useAppStore.setState(s => ({
        media: { ...s.media, playback: { ...playback, ...data } },
      }))
    })
  render(
    <SeriesBanner
      mediaRef={{ current: video }}
      host
      ready
      visible
      fullscreen={false}
      revision={1}
      followState="following"
      resume={vi.fn()}
      series={{ index: 0, total: 2, nextTitle: '归途', startRevision: 1 }}
    />,
  )
  return { video, emitWithAck, emit, update }
}

it('缓冲冻结，恢复后重算，确认前自然结束只推进一次', async () => {
  const { video, emitWithAck, update } = setup()
  emitWithAck.mockResolvedValue({ success: true })
  fireEvent.waiting(video)
  expect(screen.getByText('缓冲 · 剩 5 秒')).toBeVisible()
  expect(screen.queryByText('进入下一集')).toBeNull()
  video.currentTime = 27
  fireEvent.playing(video)
  expect(screen.getByText('3 秒后播第 2 集')).toBeVisible()
  fireEvent.click(screen.getByText('进入下一集'))
  await act(async () => {
    update({ kind: 'ended', state: 'ended', sequence: 6, timestamp: 30 })
  })
  expect(screen.queryByText('确认换集')).toBeNull()
  expect(emitWithAck).toHaveBeenCalledExactlyOnceWith('series_control', {
    action: 'advance',
    revision: 1,
    sequence: 6,
  })
})

it('恢复后重新挂载已结束的一集只允许手动继续', () => {
  const { emitWithAck } = setup(true)
  expect(screen.getByText('继续连播')).toBeVisible()
  expect(emitWithAck).not.toHaveBeenCalled()
})

it('确认后等暂停回包，不用心跳启动取址，取消加载作废同一请求', async () => {
  const { emitWithAck, emit, update, video } = setup()
  let finish!: (value: unknown) => void
  const pending = new Promise(resolve => {
    finish = resolve
  })
  emitWithAck.mockReturnValueOnce(pending)
  fireEvent.click(screen.getByText('进入下一集'))
  expect(video.paused).toBe(false)
  fireEvent.click(screen.getByText('确认换集'))
  expect(video.paused).toBe(true)
  update({ sequence: 6 })
  expect(emitWithAck).not.toHaveBeenCalled()
  await act(async () => {
    update({ sequence: 7, state: 'paused', kind: 'pause' })
  })
  expect(emitWithAck).toHaveBeenCalledExactlyOnceWith('series_control', {
    action: 'early',
    revision: 1,
    sequence: 7,
    requestId: expect.any(Number),
    target: 1,
    resume: true,
  })
  fireEvent.click(screen.getByText('取消加载'))
  expect(emit).toHaveBeenCalledExactlyOnceWith(
    'series_control',
    {
      action: 'cancel',
      revision: 1,
      sequence: 7,
      requestId: emitWithAck.mock.calls[0]![1].requestId,
    },
    expect.any(Function),
  )
  await act(async () => {
    finish({ success: false, error: '失效' })
  })
  expect(screen.queryByText('失效')).toBeNull()
  expect(video.paused).toBe(true)
})

it('回看后再次提前换集，短暂缓冲保留原确认，播放和房间都恢复才允许点击', () => {
  const { video, emitWithAck, update } = setup()
  fireEvent.click(screen.getByText('进入下一集'))
  const confirm = screen.getByText('确认换集')
  const cancel = screen.getByText('取消')
  fireEvent.waiting(video)
  expect(cancel).toHaveFocus()
  expect(confirm).toBeDisabled()
  fireEvent.click(confirm)
  expect(video.paused).toBe(false)
  update({ state: 'waiting', kind: 'waiting', sequence: 6 })
  fireEvent.playing(video)
  expect(confirm).toBeDisabled()
  update({ sequence: 7 })
  expect(screen.getByText('确认换集')).toBe(confirm)
  expect(confirm).toBeEnabled()
  expect(emitWithAck).not.toHaveBeenCalled()
  fireEvent.waiting(video)
  fireEvent.click(cancel)
  fireEvent.playing(video)
  expect(screen.queryByText('确认换集')).toBeNull()
  expect(screen.getByText('进入下一集')).toBeEnabled()
})

it.each(['回拖', '断线'])(
  '等待期间%s仍然撤销确认，重回片尾不恢复旧决定',
  reason => {
    const { video, emitWithAck } = setup()
    fireEvent.click(screen.getByText('进入下一集'))
    fireEvent.waiting(video)
    if (reason === '回拖') {
      video.currentTime = 3
      fireEvent.seeking(video)
      video.currentTime = 26
      fireEvent.seeked(video)
    } else {
      act(() => useAppStore.setState({ connected: false }))
      act(() => useAppStore.setState({ connected: true }))
    }
    fireEvent.playing(video)
    expect(screen.queryByText('确认换集')).toBeNull()
    expect(screen.getByText('进入下一集')).toBeEnabled()
    expect(emitWithAck).not.toHaveBeenCalled()
  },
)
