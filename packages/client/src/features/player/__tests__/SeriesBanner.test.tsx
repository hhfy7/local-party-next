import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  emptyMedia,
  type Failure,
  type SeriesPosition,
} from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { SeriesBanner } from '../SeriesBanner'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.useRealTimers()
})

function finish(kind: 'ended' | 'heartbeat' | 'restore', deferred = false) {
  vi.useFakeTimers()
  let reject!: (reply: Failure) => void
  const first = new Promise<Failure>(resolve => {
    reject = resolve
  })
  const emit = vi
    .fn()
    .mockReturnValueOnce(first)
    .mockResolvedValue({ success: true })
  const socket = {
    id: 'host',
    connected: true,
    timeout: () => ({ emitWithAck: emit }),
  } as unknown as AppState['socket']
  const series: SeriesPosition = {
    startRevision: 1,
    index: 0,
    total: 3,
    nextTitle: '第二集',
  }
  useAppStore.setState({
    hostId: 'host',
    currentUser: {
      id: 'host',
      username: '房主',
      alias: 'A',
      clientId: 'me',
      roomId: 'room',
    },
    socket,
    connected: true,
    media: {
      ...emptyMedia(1),
      source: {
        kind: 'online',
        player: 'native',
        provider: { id: 'bilibili', name: '哔哩哔哩' },
        videoId: 'BV1WJyFzvEzD',
        title: '第一集',
        part: { id: 'p1', label: 'P1', durationSeconds: 30 },
        stream: { url: 'https://test.bilivideo.com/1.mp4', version: 1 },
        series,
      },
      playback: {
        kind,
        state: 'ended',
        revision: 1,
        sequence: 4,
        timestamp: 30,
        rate: 1,
        sampledAt: 0,
        lastSeek: null,
      },
    },
  })
  render(
    <SeriesBanner
      mediaRef={{ current: document.createElement('video') }}
      series={series}
      revision={1}
      host
      visible
      ready
      followState="following"
      waiting={null}
    />,
  )
  act(() => {
    vi.advanceTimersByTime(0)
  })
  if (deferred) expect(emit).not.toHaveBeenCalled()
  else
    expect(emit).toHaveBeenCalledExactlyOnceWith('series_control', {
      action: 'advance',
      revision: 1,
      sequence: 4,
    })
  const confirmEnd = (sequence = 5) =>
    act(() =>
      useAppStore.setState(({ media }) => ({
        media: {
          ...media,
          playback: { ...media.playback!, kind: 'ended', sequence },
        },
      })),
    )
  const reply = (
    code: Failure['code'] = 'invalid_media',
    failedIndex?: number,
  ) =>
    act(async () => {
      reject({
        success: false,
        code,
        error: '连播请求失败',
        ...(failedIndex !== undefined && { failedIndex }),
      })
    })
  return { emit, confirmEnd, reply }
}

it('锁屏中播完不取下一集，解锁不擅自播放，房主明确继续才使用最新片尾序号', () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  const { emit, confirmEnd } = finish('heartbeat', true)
  expect(screen.getByText('已暂停连播')).toBeVisible()
  confirmEnd()
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event('visibilitychange'))
  act(() => {
    vi.advanceTimersByTime(30000)
  })
  expect(emit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '继续连播' }))
  expect(emit).toHaveBeenCalledExactlyOnceWith('series_control', {
    revision: 1,
    action: 'advance',
    sequence: 5,
  })
  expect(screen.queryByRole('button', { name: '继续连播' })).toBeNull()
})

it.each([1, 2])(
  '第 %i 号索引取址失败，只有后续还有剧集时才能跳过',
  async failedIndex => {
    const { emit, reply } = finish('ended')
    await reply('source_unavailable', failedIndex)
    expect(screen.getByRole('status')).toHaveTextContent(
      '第 ' + (failedIndex + 1) + ' 集',
    )
    if (failedIndex === 2)
      expect(screen.queryByRole('button', { name: '跳过' })).toBeNull()
    const name = failedIndex === 1 ? '跳过' : '重试'
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }))
    })
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith('series_control', {
      action: failedIndex === 1 ? 'skip' : 'advance',
      revision: 1,
      sequence: 4,
    })
  },
)

it.each(['heartbeat', 'restore'] as const)(
  '片尾 %s 和 ended 先后确认，只在前一条已失效时消费同一片尾的新序号',
  async kind => {
    const { emit, confirmEnd, reply } = finish(kind)
    confirmEnd()
    expect(emit).toHaveBeenCalledOnce()
    await reply()
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith('series_control', {
      action: 'advance',
      revision: 1,
      sequence: 5,
    })
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  },
)

it('独立 ended 照常推进，真实失败由房主决定是否重试', async () => {
  const { emit, reply } = finish('ended')
  await reply()
  expect(emit).toHaveBeenCalledOnce()
  expect(screen.getByRole('button', { name: '重试' })).toBeVisible()
})

it.each(['停止', '重新进房', '跨序号', '正常失败', '操作中'])(
  '片尾出现%s时不重新发起自动连播',
  async scenario => {
    const { emit, confirmEnd, reply } = finish('heartbeat')
    confirmEnd(scenario === '跨序号' ? 7 : 5)
    if (scenario === '停止')
      fireEvent.click(screen.getByRole('button', { name: '停止连播' }))
    if (scenario === '重新进房')
      act(() => useAppStore.setState({ requestId: 'replacement' }))
    if (scenario === '操作中') render(<dialog open>选择</dialog>)
    await reply(
      scenario === '正常失败' ? 'source_unavailable' : 'invalid_media',
    )
    expect(
      emit.mock.calls.filter(([, data]) => data.action === 'advance'),
    ).toHaveLength(1)
    if (scenario === '操作中')
      expect(screen.getByRole('button', { name: '继续连播' })).toBeVisible()
  },
)

it('复核中的片尾遇到停止连播，迟到的拒绝不能重新显示下一集重试', async () => {
  const { emit, confirmEnd, reply } = finish('heartbeat')
  let fail!: (reply: Failure) => void
  emit.mockReturnValueOnce(
    new Promise<Failure>(resolve => {
      fail = resolve
    }),
  )
  confirmEnd()
  await reply()
  expect(emit).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: '停止连播' }))
  await act(async () => {
    fail({ success: false, code: 'invalid_media', error: '原任务已失效' })
  })
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  expect(screen.queryByText(/原任务已失效/)).toBeNull()
})

it('片尾取址未回时拖回正片又播完，新片尾能推进，旧失败不影响这次操作', async () => {
  const { emit, reply } = finish('ended')
  let complete!: () => void
  emit.mockReturnValueOnce(
    new Promise(resolve => {
      complete = () =>
        resolve({
          success: false,
          code: 'source_unavailable',
          error: '新请求失败',
        })
    }),
  )
  function position(ended: boolean) {
    act(() =>
      useAppStore.setState(({ media }) => ({
        media: {
          ...media,
          playback: {
            ...media.playback!,
            sequence: ended ? 6 : 5,
            kind: ended ? 'ended' : 'seek',
            state: ended ? 'ended' : 'playing',
            timestamp: ended ? 30 : 25,
            lastSeek: { sequence: 5, timestamp: 25 },
          },
        },
      })),
    )
  }
  position(false)
  position(true)
  act(() => {
    vi.advanceTimersByTime(0)
  })
  expect(emit).toHaveBeenLastCalledWith('series_control', {
    action: 'advance',
    revision: 1,
    sequence: 6,
  })
  await reply('source_unavailable')
  expect(screen.queryByText(/连播请求失败/)).toBeNull()
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  await act(async () => complete())
  expect(screen.getByText(/新请求失败/)).toBeVisible()
  expect(screen.getByRole('button', { name: '重试' })).toBeEnabled()
})

it('手动重试后立即停止连播，旧重试超时不能重新显示失败或跳过按钮', async () => {
  const { emit, reply } = finish('ended')
  await reply('source_unavailable')
  let timeout!: () => void
  emit.mockReturnValueOnce(
    new Promise((_, reject) => {
      timeout = () => reject(new Error('timeout'))
    }),
  )
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  fireEvent.click(screen.getByRole('button', { name: '停止连播' }))
  await act(async () => timeout())
  expect(emit.mock.calls.map(([, data]) => data.action)).toEqual([
    'advance',
    'advance',
    'stop',
  ])
  expect(screen.queryByText(/请检查房间连接/)).toBeNull()
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  expect(screen.queryByRole('button', { name: '跳过' })).toBeNull()
})

it.each([
  '房间实例更换',
  '房主转交',
  '更换连接',
  '底层连接中断',
  '片尾时间不同',
])('心跳片尾被拒时遇到%s，不能沿用旧请求推进连播', async change => {
  const { emit, confirmEnd, reply } = finish('heartbeat')
  confirmEnd()
  const { socket, media } = useAppStore.getState()
  act(() => {
    switch (change) {
      case '房间实例更换':
        useAppStore.setState({ instanceId: 'new-room' })
        break
      case '房主转交':
        useAppStore.setState({ hostId: 'other' })
        break
      case '更换连接':
        useAppStore.setState({
          socket: { ...socket } as AppState['socket'],
        })
        break
      case '底层连接中断':
        socket!.connected = false
        break
      case '片尾时间不同':
        useAppStore.setState({
          media: { ...media, playback: { ...media.playback!, timestamp: 31 } },
        })
        break
    }
  })
  await reply()
  expect(emit).toHaveBeenCalledOnce()
})

it('跳过请求超时后清除旧失败集号，手动重试按最新序号正常推进', async () => {
  const { emit, reply, confirmEnd } = finish('ended')
  await reply('source_unavailable', 1)
  emit.mockRejectedValueOnce(new Error('timeout'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '跳过' }))
  })
  expect(screen.getByRole('status')).toHaveTextContent('请检查房间连接')
  expect(screen.getByRole('status')).not.toHaveTextContent('第 2 集')
  expect(screen.queryByRole('button', { name: '跳过' })).toBeNull()
  confirmEnd()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
  })
  expect(emit).toHaveBeenCalledTimes(3)
  expect(emit).toHaveBeenLastCalledWith('series_control', {
    action: 'advance',
    revision: 1,
    sequence: 5,
  })
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
})

it.each([0.5, 1.25, 2])(
  '%s 倍速按剩余观看时间提前五秒提示下一集，拖回正片后撤下提示',
  rate => {
    const video = document.createElement('video')
    Object.defineProperty(video, 'duration', { value: 60 })
    video.playbackRate = rate
    render(
      <SeriesBanner
        mediaRef={{ current: video }}
        series={{ startRevision: 1, index: 0, total: 2, nextTitle: '第二集' }}
        revision={1}
        host={false}
        visible={false}
        ready
        followState="following"
        waiting={null}
      />,
    )
    const seek = (remaining: number) => {
      video.currentTime = 60 - remaining * rate
      fireEvent.timeUpdate(video)
    }
    seek(5.1)
    expect(screen.getByRole('status')).toHaveTextContent('第 1 / 2 集')
    seek(5)
    expect(screen.getByRole('status')).toHaveTextContent('接下来 · 第二集')
    expect(screen.queryByRole('button')).toBeNull()
    seek(15)
    expect(screen.getByRole('status')).toHaveTextContent('第 1 / 2 集')
  },
)
