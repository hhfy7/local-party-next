import { afterEach, expect, it, vi } from 'vitest'
import { emptyMedia } from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import {
  publicationIntent,
  observeLocalFile,
  type Publication,
} from '../localMedia'

const file = { fileName: 'private.mp4', fileHash: 'a'.repeat(64), fileSize: 42 }
const target = { kind: 'file' as const, file }
const member = {
  id: 'b',
  username: '乙',
  alias: 'B',
  clientId: 'stable',
  roomId: 'AAAAA',
}
const publish = vi.fn()
let stop: (() => void) | undefined
function setup(host = false) {
  const socket = { emit: vi.fn(), id: member.id, connected: true }
  useAppStore.setState({
    socket: socket as unknown as AppState['socket'],
    currentUser: member,
    hostId: host ? 'b' : 'a',
    connected: true,
    instanceId: 'instance',
    requestId: 'current',
    media: emptyMedia(2),
  })
  const video = document.createElement('video')
  Object.defineProperty(video, 'videoWidth', { value: 640, writable: true })
  Object.defineProperty(video, 'videoHeight', { value: 360, writable: true })
  Object.defineProperty(video, 'readyState', { value: 2, writable: true })
  return { video, socket, intent: publicationIntent(useAppStore.getState()) }
}
afterEach(() => {
  stop?.()
  publish.mockReset()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it.each(['before', 'after'])(
  'P1-02 误选文件在移交 %s 校验成功，重连仍不能发布',
  when => {
    const { video, socket, intent } = setup()
    if (when === 'before') stop = observeLocalFile(video, file, intent, publish)
    useAppStore.setState({ hostId: 'b', media: emptyMedia(3) })
    if (when === 'after') stop = observeLocalFile(video, file, intent, publish)
    socket.id = 'new'
    useAppStore.setState({
      hostId: 'new',
      currentUser: { ...member, id: 'new' },
    })
    video.dispatchEvent(new Event('loadeddata'))
    expect(publish).not.toHaveBeenCalled()
    expect(socket.emit).not.toHaveBeenCalled()
  },
)

const invalidations = {
  connection(socket) {
    socket.id = 'new'
    useAppStore.setState({
      hostId: 'new',
      currentUser: { ...member, id: 'new' },
    })
  },
  clientId: () =>
    useAppStore.setState({ currentUser: { ...member, clientId: 'other' } }),
  instanceId: () => useAppStore.setState({ instanceId: 'other' }),
  requestId: () => useAppStore.setState({ requestId: 'next' }),
  revision: () => useAppStore.setState({ media: emptyMedia(3) }),
  role: () => useAppStore.setState({ hostId: 'c' }),
} satisfies Record<
  keyof NonNullable<Publication> | 'role',
  (socket: ReturnType<typeof setup>['socket']) => void
>

it.each(Object.entries(invalidations))(
  'P1-02 原房主校验途中 %s 变化，不能沿用选片授权',
  (_, change) => {
    const { video, socket, intent } = setup(true)
    expect(intent).not.toBeNull()
    change(socket)
    stop = observeLocalFile(video, file, intent, publish)
    expect(publish).not.toHaveBeenCalled()
    expect(socket.emit).not.toHaveBeenCalled()
  },
)
it('P1-01 成员仅上报本机比较结果。目标变化按完整摘要和大小重新匹配', () => {
  const { video, socket, intent } = setup()
  stop = observeLocalFile(video, file, intent, publish)
  for (const [i, other] of [
    { ...file, fileHash: 'b'.repeat(64) },
    { ...file, fileSize: 43 },
  ].entries()) {
    useAppStore.setState({
      media: { ...emptyMedia(i + 3), source: { kind: 'file', file: other } },
    })
    expect(socket.emit).toHaveBeenLastCalledWith('report_file_match', {
      revision: i + 3,
      matched: false,
    })
  }
  expect(JSON.stringify(socket.emit.mock.calls)).not.toContain('private')
  useAppStore.setState({ media: { ...emptyMedia(5), source: target } })
  expect(socket.emit).toHaveBeenLastCalledWith('report_file_match', {
    revision: 5,
    matched: true,
    status: 'ready',
    duration: 100,
  })
})
it('音轨可播放但没有画面时不发布本地影片，尺寸迟到后只发布一次', () => {
  const { video, socket, intent } = setup(true)
  Object.assign(video, { videoWidth: 0, videoHeight: 0, readyState: 4 })
  stop = observeLocalFile(video, file, intent, publish)
  video.dispatchEvent(new Event('canplay'))
  expect(publish).not.toHaveBeenCalled()
  expect(socket.emit).not.toHaveBeenCalled()
  Object.assign(video, { videoWidth: 1080, videoHeight: 1920 })
  video.dispatchEvent(new Event('resize'))
  video.dispatchEvent(new Event('canplay'))
  expect(publish).toHaveBeenCalledExactlyOnceWith(intent, file)
})

it('同一文件只有音轨可用时报失败，解码到画面后恢复可播', () => {
  const { video, socket, intent } = setup()
  useAppStore.setState({ media: { ...emptyMedia(3), source: target } })
  Object.assign(video, { videoWidth: 0, readyState: 4 })
  stop = observeLocalFile(video, file, intent, publish)
  expect(socket.emit).toHaveBeenLastCalledWith('report_file_match', {
    revision: 3,
    matched: true,
    status: 'failed',
  })
  Object.assign(video, { videoWidth: 640 })
  video.dispatchEvent(new Event('resize'))
  expect(socket.emit).toHaveBeenLastCalledWith(
    'report_file_match',
    expect.objectContaining({ status: 'ready' }),
  )
})

it('P1-08 只有元数据仍在加载，解码异常撤销可播但仍匹配', () => {
  const { video, socket, intent } = setup()
  useAppStore.setState({ media: { ...emptyMedia(3), source: target } })
  Object.assign(video, { readyState: 1 })
  stop = observeLocalFile(video, file, intent, publish)
  expect(socket.emit).toHaveBeenLastCalledWith('report_file_match', {
    revision: 3,
    matched: true,
    status: 'loading',
  })
  Object.defineProperty(video, 'error', { value: { code: 3 } })
  video.dispatchEvent(new Event('error'))
  video.dispatchEvent(new Event('loadeddata'))
  expect(socket.emit).toHaveBeenCalledTimes(2)
  expect(socket.emit).toHaveBeenLastCalledWith('report_file_match', {
    revision: 3,
    matched: true,
    status: 'failed',
  })
})
it('P1-08 接收后首次定位与 loadeddata 重叠，定位结束后按真实画面恢复可播', () => {
  const { video, socket, intent } = setup()
  useAppStore.setState({ media: { ...emptyMedia(3), source: target } })
  Object.assign(video, { readyState: 1 })
  stop = observeLocalFile(video, file, intent, publish)
  video.dispatchEvent(new Event('loadeddata'))
  expect(socket.emit).toHaveBeenLastCalledWith('report_file_match', {
    revision: 3,
    matched: true,
    status: 'loading',
  })
  Object.assign(video, { readyState: 4 })
  video.dispatchEvent(new Event('seeked'))
  video.dispatchEvent(new Event('canplay'))
  expect(socket.emit).toHaveBeenCalledTimes(2)
  expect(socket.emit).toHaveBeenLastCalledWith('report_file_match', {
    revision: 3,
    matched: true,
    status: 'ready',
    duration: 100,
  })
})
it('手机本地视频首帧时长暂为零，时间更新拿到实际时长后只补报一次', () => {
  const { video, socket, intent } = setup()
  useAppStore.setState({ media: { ...emptyMedia(3), source: target } })
  Object.defineProperty(video, 'duration', { value: 0, writable: true })
  stop = observeLocalFile(video, file, intent, publish)
  expect(socket.emit).toHaveBeenLastCalledWith('report_file_match', {
    revision: 3,
    matched: true,
    status: 'loading',
  })
  Object.assign(video, { duration: 275 })
  video.dispatchEvent(new Event('timeupdate'))
  video.dispatchEvent(new Event('timeupdate'))
  expect(socket.emit).toHaveBeenCalledTimes(2)
  expect(socket.emit).toHaveBeenLastCalledWith('report_file_match', {
    revision: 3,
    matched: true,
    status: 'ready',
    duration: 275,
  })
})
it('P1-08 已解码后定位暂时降低 readyState，不能撤销可播或重复上报', () => {
  const { video, socket, intent } = setup()
  useAppStore.setState({ media: { ...emptyMedia(3), source: target } })
  stop = observeLocalFile(video, file, intent, publish)
  Object.assign(video, { readyState: 1 })
  video.dispatchEvent(new Event('loadedmetadata'))
  video.dispatchEvent(new Event('loadeddata'))
  Object.assign(video, { readyState: 4 })
  video.dispatchEvent(new Event('seeked'))
  expect(socket.emit).toHaveBeenCalledTimes(1)
  expect(socket.emit).toHaveBeenCalledWith('report_file_match', {
    revision: 3,
    matched: true,
    status: 'ready',
    duration: 100,
  })
})
it('空房原主先签收，同版本恢复影片时也报告当前匹配', () => {
  const { video, socket, intent } = setup()
  stop = observeLocalFile(video, file, intent, publish)
  useAppStore.setState({ media: { ...emptyMedia(2), source: target } })
  expect(socket.emit).toHaveBeenCalledWith(
    'report_file_match',
    expect.objectContaining({ revision: 2, matched: true }),
  )
})

it('未完成入房、断线时即使仍显示房主也不能取得选片授权', () => {
  setup(true)
  useAppStore.setState({ connected: false })
  expect(publicationIntent(useAppStore.getState())).toBeNull()
  useAppStore.setState({
    connected: true,
    currentUser: { ...member, awaitingReceipt: true },
  })
  expect(publicationIntent(useAppStore.getState())).toBeNull()
})

it.each([
  ['同号新场', { instanceId: 'replacement' }],
  ['重新进房', { requestId: 'rejoined' }],
  ['接管后身份更换', { currentUser: { ...member, clientId: 'another' } }],
  ['房主移交', { hostId: 'a' }],
  ['房间影片已重置', { media: emptyMedia(3) }],
] as const)(
  '本地首帧到达前发生%s，旧授权不能发布，仍可匹配房间新目标',
  (_, change) => {
    const { video, socket, intent } = setup(true)
    Object.assign(video, { readyState: 1 })
    stop = observeLocalFile(video, file, intent, publish)
    useAppStore.setState(change)
    Object.assign(video, { readyState: 2 })
    video.dispatchEvent(new Event('loadeddata'))
    expect(publish).not.toHaveBeenCalled()
    expect(socket.emit).not.toHaveBeenCalled()
    useAppStore.setState({ media: { ...emptyMedia(4), source: target } })
    video.dispatchEvent(new Event('canplay'))
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith('report_file_match', {
      revision: 4,
      matched: true,
      status: 'ready',
      duration: 100,
    })
    expect(publish).not.toHaveBeenCalled()
  },
)
