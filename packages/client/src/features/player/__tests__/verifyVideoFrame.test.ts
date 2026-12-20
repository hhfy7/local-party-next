import { afterEach, expect, it, vi } from 'vitest'
import { verifyVideoFrame } from '../verifyVideoFrame'

const file = new File(['abc'], 'next.mp4')

function setup() {
  vi.useFakeTimers()
  const video = document.createElement('video')
  const load = vi.spyOn(video, 'load').mockImplementation(() => {})
  vi.spyOn(document, 'createElement').mockReturnValueOnce(video)
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:next'),
    revokeObjectURL: vi.fn(),
  })
  const controller = new AbortController()
  const verify = () => verifyVideoFrame(file, controller.signal)
  function checkReleased() {
    controller.abort()
    video.dispatchEvent(new Event('error'))
    expect(video.hasAttribute('src')).toBe(false)
    expect(load).toHaveBeenCalledOnce()
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:next')
    vi.advanceTimersByTime(0)
    expect(vi.getTimerCount()).toBe(0)
  }
  return { video, controller, verify, checkReleased }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('换片仅在新片有首帧、画面尺寸和有效时长后通过，不播放或挂载临时视频', async () => {
  const { video, verify, checkReleased } = setup()
  const result = verify()
  expect(video.isConnected).toBe(false)
  expect(video.src).toBe('blob:next')
  expect(URL.createObjectURL).toHaveBeenCalledExactlyOnceWith(file)
  Object.defineProperties(video, {
    readyState: { value: 1, writable: true },
    videoWidth: { value: 640, writable: true },
    videoHeight: { value: 360 },
  })
  video.dispatchEvent(new Event('loadedmetadata'))
  Object.assign(video, { readyState: 3, videoWidth: 0 })
  video.dispatchEvent(new Event('canplay'))
  Object.assign(video, { videoWidth: 640, duration: Infinity })
  video.dispatchEvent(new Event('resize'))
  await Promise.resolve()
  expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  Object.assign(video, { duration: 45 })
  video.dispatchEvent(new Event('durationchange'))
  await expect(result).resolves.toBeUndefined()
  expect(video.play).not.toHaveBeenCalled()
  checkReleased()
})

it.each(['解码失败', '超时', '取消'])('换片%s时释放临时资源', async reason => {
  const { video, controller, verify, checkReleased } = setup()
  const result = verify()
  if (reason === '解码失败') video.dispatchEvent(new Event('error'))
  if (reason === '超时') vi.advanceTimersByTime(15_000)
  if (reason === '取消') controller.abort()
  if (reason === '取消')
    await expect(result).rejects.toBe(controller.signal.reason)
  else await expect(result).rejects.toThrow()
  checkReleased()
})

it('已取消的候选文件不分配临时地址', async () => {
  const { controller, verify } = setup()
  controller.abort()
  await expect(verify()).rejects.toBe(controller.signal.reason)
  expect(URL.createObjectURL).not.toHaveBeenCalled()
})
