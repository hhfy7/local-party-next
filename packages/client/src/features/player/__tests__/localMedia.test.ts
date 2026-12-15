import { afterEach, expect, it, vi } from 'vitest'
import { emptyMedia } from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import {
  publicationIntent,
  observeLocalFile,
  beginReplacement,
} from '../localMedia'

const file = { fileName: 'private.mp4', fileHash: 'a'.repeat(64), fileSize: 42 }
const target = { kind: 'file' as const, file }
const member = { id: 'b', username: '乙', clientId: 'stable', roomId: 'AAAAA' }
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
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it.each(['before', 'after'])(
  'P1-02 误选文件在移交 %s 校验成功，重连仍不能发布',
  when => {
    const { video, socket, intent } = setup()
    if (when === 'before') stop = observeLocalFile(video, file, intent)
    useAppStore.setState({ hostId: 'b', media: emptyMedia(3) })
    if (when === 'after') stop = observeLocalFile(video, file, intent)
    socket.id = 'new'
    useAppStore.setState({
      hostId: 'new',
      currentUser: { ...member, id: 'new' },
    })
    video.dispatchEvent(new Event('loadeddata'))
    expect(socket.emit).not.toHaveBeenCalled()
  },
)
it.each(['connection', 'request', 'instance', 'revision', 'role'])(
  'P1-02 原房主校验途中 %s 变化，不能沿用选片授权',
  key => {
    const { video, socket, intent } = setup(true)
    if (key === 'connection') {
      socket.id = 'new'
      useAppStore.setState({
        hostId: 'new',
        currentUser: { ...member, id: 'new' },
      })
    }
    if (key === 'instance') useAppStore.setState({ instanceId: 'other' })
    if (key === 'request') useAppStore.setState({ requestId: 'next' })
    if (key === 'revision') useAppStore.setState({ media: emptyMedia(3) })
    if (key === 'role') useAppStore.setState({ hostId: 'c' })
    stop = observeLocalFile(video, file, intent)
    expect(socket.emit).not.toHaveBeenCalled()
  },
)
it('P1-01 成员仅上报本机比较结果。目标变化按完整摘要和大小重新匹配', () => {
  const { video, socket, intent } = setup()
  stop = observeLocalFile(video, file, intent)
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
  stop = observeLocalFile(video, file, intent)
  video.dispatchEvent(new Event('canplay'))
  expect(socket.emit).not.toHaveBeenCalled()
  Object.assign(video, { videoWidth: 1080, videoHeight: 1920 })
  video.dispatchEvent(new Event('resize'))
  video.dispatchEvent(new Event('canplay'))
  expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
    'publish_file',
    expect.objectContaining({ file }),
  )
})

it('同一文件只有音轨可用时报失败，解码到画面后恢复可播', () => {
  const { video, socket, intent } = setup()
  useAppStore.setState({ media: { ...emptyMedia(3), source: target } })
  Object.assign(video, { videoWidth: 0, readyState: 4 })
  stop = observeLocalFile(video, file, intent)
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
  stop = observeLocalFile(video, file, intent)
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
  stop = observeLocalFile(video, file, intent)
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
  stop = observeLocalFile(video, file, intent)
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
  stop = observeLocalFile(video, file, intent)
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
it('P1-02 主动更换先撤销原片，等待新版本及首帧，只发布一次', () => {
  const { video, socket, intent } = setup(true)
  useAppStore.setState({ media: { ...emptyMedia(2), source: target } })
  const replacement = beginReplacement(intent, true)
  expect(socket.emit).toHaveBeenLastCalledWith('publish_file', {
    requestId: 'current',
    revision: 2,
    file: null,
  })
  Object.assign(video, { readyState: 1 })
  stop = observeLocalFile(video, file, replacement)
  useAppStore.setState({ media: emptyMedia(3) })
  expect(socket.emit).not.toHaveBeenCalledWith('publish_file', {
    requestId: 'current',
    revision: 3,
    file,
  })
  Object.assign(video, { readyState: 2 })
  video.dispatchEvent(new Event('loadeddata'))
  video.dispatchEvent(new Event('durationchange'))
  expect(socket.emit).toHaveBeenLastCalledWith('publish_file', {
    requestId: 'current',
    revision: 3,
    file,
  })
  expect(
    socket.emit.mock.calls.filter(([name]) => name === 'publish_file'),
  ).toHaveLength(2)
})
