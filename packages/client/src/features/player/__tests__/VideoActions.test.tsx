import { PlaybackRecovery } from '../PlaybackRecovery'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { emptyMedia } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { StageFrame } from '../StageFrame'
import { VideoActions } from '../VideoActions'

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})
const host = { id: 'host', username: '房主', roomId: 'ABCDE', clientId: '1' }
const guest = { id: 'member', username: '成员', roomId: 'ABCDE', clientId: '2' }
const file = new File(['video'], '影片.mp4')
function setup() {
  useAppStore.setState({
    currentUser: host,
    hostId: host.id,
    users: [host, guest],
    connected: true,
    socket: { id: host.id } as NonNullable<
      ReturnType<typeof useAppStore.getState>['socket']
    >,
    media: {
      ...emptyMedia(1),
      source: {
        kind: 'file',
        file: {
          fileName: file.name,
          fileHash: 'a'.repeat(64),
          fileSize: file.size,
        },
      },
    },
  })
  const props = {
    file,
    canShare: true,
    received: false,
    onSave: vi.fn(),
    onShare: vi.fn(),
    onChange: vi.fn(),
    subtitleName: null,
    onSubtitle: vi.fn(),
    onRemoveSubtitle: vi.fn(),
  }
  const view = render(<VideoActions {...props} />)
  return { props, ...view }
}
it('A3 已匹配成员暂停或解码失败不重复邀请，验证前不能分享或加字幕', () => {
  const { props, rerender } = setup()
  const share = () => screen.queryByRole('button', { name: /分享影片/ })
  rerender(<VideoActions {...props} canShare={false} />)
  expect(share()).toBeNull()
  expect(screen.getByRole('button', { name: /上传字幕/ })).toBeDisabled()
  rerender(<VideoActions {...props} subtitleName="原字幕" />)
  fireEvent.click(screen.getByRole('button', { name: /分享影片/ }))
  expect(props.onShare).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: '移除字幕' }))
  expect(props.onRemoveSubtitle).toHaveBeenCalledOnce()
  act(() =>
    useAppStore.setState({
      users: [
        host,
        {
          ...guest,
          matchedRevision: 1,
          followState: 'paused',
          playbackStatus: 'failed',
        },
      ],
    }),
  )
  expect(share()).toBeNull()
  act(() =>
    useAppStore.setState({ users: [host, { ...guest, matchedRevision: 0 }] }),
  )
  expect(share()).toBeEnabled()
})
it('接收者只可保存和操作本机文件，切到在线片不能改片或上传字幕', () => {
  const { props, rerender } = setup()
  act(() =>
    useAppStore.setState({
      currentUser: guest,
      socket: { id: guest.id } as NonNullable<
        ReturnType<typeof useAppStore.getState>['socket']
      >,
    }),
  )
  rerender(<VideoActions {...props} received />)
  fireEvent.click(screen.getByRole('button', { name: '保存视频' }))
  expect(props.onSave).toHaveBeenCalledExactlyOnceWith(file)
  fireEvent.click(screen.getByRole('button', { name: /换片/ }))
  expect(props.onChange).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: /分享影片/ })).toBeNull()
  act(() =>
    useAppStore.setState({
      media: {
        ...emptyMedia(2),
        source: {
          kind: 'online',
          provider: { id: 'youtube', name: 'YouTube' },
          title: '点播',
          player: 'youtube',
          videoId: 'M7lc1UVf-VE',
          part: { id: 'main', label: '影片', durationSeconds: 100 },
        },
      },
    }),
  )
  rerender(<VideoActions {...props} file={null} canShare={false} />)
  expect(screen.getByRole('heading', { name: '点播' })).toBeVisible()
  expect(screen.queryByRole('button')).toBeNull()
})
it('浏览器阻止播放时可在画面外授权，恢复就绪后收起长时间加载提示', () => {
  vi.useFakeTimers()
  try {
    const { props, rerender } = setup()
    act(() =>
      useAppStore.setState({
        currentUser: guest,
        media: {
          ...emptyMedia(2),
          source: {
            kind: 'online',
            player: 'native',
            provider: { id: 'bilibili', name: '哔哩哔哩' },
            videoId: 'BV1WJyFzvEzD',
            title: '影片',
            part: { id: 'p1', label: 'P1', durationSeconds: 275 },
            stream: { version: 1, url: 'https://test.bilivideo.com/video.mp4' },
          },
          playback: {
            revision: 2,
            sequence: 1,
            lastSeek: null,
            state: 'playing',
            kind: 'play',
            timestamp: 0,
            rate: 1,
            sampledAt: Date.now(),
          },
        },
      }),
    )
    const triggerResync = vi.fn()
    const videoRef = { current: document.createElement('video') }
    rerender(
      <VideoActions
        {...props}
        file={null}
        recovery={
          <PlaybackRecovery
            reason="blocked"
            retryStream={vi.fn()}
            triggerResync={triggerResync}
          />
        }
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '点击播放并追赶' }))
    expect(triggerResync).toHaveBeenCalledOnce()
    rerender(
      <VideoActions
        {...props}
        file={null}
        playback={{ videoRef, followState: 'following' }}
      />,
    )
    expect(screen.queryByRole('status')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(15000)
    })
    expect(screen.getByRole('status')).toHaveTextContent('若手机已有画面')
    act(() =>
      useAppStore.setState({
        currentUser: { ...guest, matchedRevision: 2, playbackStatus: 'ready' },
      }),
    )
    expect(screen.queryByRole('status')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})
it('拖入链接不截获原生行为，视频文件仅在松手时打开一次', () => {
  const drop = vi.fn()
  render(
    <StageFrame onFileDrop={drop}>
      <input aria-label="链接" />
    </StageFrame>,
  )
  const field = screen.getByLabelText('链接')
  const url = { dataTransfer: { types: ['text/plain'], files: [] } }
  expect(fireEvent.dragOver(field, url)).toBe(true)
  expect(fireEvent.drop(field, url)).toBe(true)
  expect(drop).not.toHaveBeenCalled()
  const video = { dataTransfer: { types: ['Files'], files: [file] } }
  expect(fireEvent.dragOver(field, video)).toBe(false)
  expect(screen.getByText('松开以打开文件')).toBeVisible()
  fireEvent.dragLeave(field)
  expect(screen.queryByText('松开以打开文件')).toBeNull()
  fireEvent.drop(field, video)
  expect(drop).toHaveBeenCalledExactlyOnceWith(file)
})
