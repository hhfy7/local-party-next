import { useAppStore } from '@/stores/useAppStore'
import { emptyMedia } from '@local-party/shared'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import toast from 'react-hot-toast'
import * as storage from '@/utils/storage'
import { useFileHandler } from '../useFileHandler'
import { readVideoIdentity } from '@/features/player/videoIdentity'

vi.mock('@/features/player/videoIdentity', () => ({
  readVideoIdentity: vi.fn(async (file: File) => ({
    fileName: file.name,
    fileSize: file.size,
    fileHash: file.name,
  })),
}))

function receivedVideo(file: File, release = async () => {}) {
  return {
    file,
    identity: {
      fileName: file.name,
      fileSize: file.size,
      fileHash: 'a'.repeat(64),
    },
    release,
  }
}

describe('恢复上次视频', () => {
  async function withCache() {
    const handle = {
      kind: 'file',
      name: 'cached.mp4',
      getFile: vi.fn<FileSystemFileHandle['getFile']>(),
      queryPermission: vi
        .fn<FileSystemFileHandle['queryPermission']>()
        .mockResolvedValue('granted'),
      requestPermission: vi.fn<FileSystemFileHandle['requestPermission']>(),
      createWritable: vi.fn(),
      isSameEntry: vi.fn(),
    } satisfies FileSystemFileHandle
    vi.spyOn(storage, 'getVideoHandle').mockResolvedValue(handle)
    const clear = vi.spyOn(storage, 'clearVideoHandle').mockResolvedValue()
    const hook = renderHook(() => useFileHandler('session'))
    await waitFor(() =>
      expect(hook.result.current.cachedFileHandle).toBe(handle),
    )
    return { ...hook, handle, clear }
  }

  afterEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('旧文件读取迟到时保留刚收到的影片，直至卸载才释放一次', async () => {
    vi.stubGlobal('URL', {
      createObjectURL: (file: File) => 'blob:' + file.name,
      revokeObjectURL: vi.fn(),
    })
    const { result, handle, unmount } = await withCache()
    let finish!: (file: File) => void
    handle.getFile.mockReturnValue(
      new Promise(resolve => {
        finish = resolve
      }),
    )
    let restoring!: Promise<void>
    await act(async () => {
      restoring = result.current.restoreCachedVideo()
    })
    expect(handle.getFile).toHaveBeenCalledOnce()

    const release = vi.fn(async () => {})
    const video = receivedVideo(new File(['new'], 'received.mp4'), release)
    await act(() => result.current.receiveFile(video))
    finish(new File(['old'], handle.name))
    await act(() => restoring)

    expect(result.current.fileObject).toBe(video.file)
    expect(result.current.fileIdentity).toEqual(video.identity)
    expect(result.current.isP2PVideo).toBe(true)
    expect(release).not.toHaveBeenCalled()
    unmount()
    expect(release).toHaveBeenCalledOnce()
  })

  it('拒绝读取授权后不打开文件，只清理本场次的失效句柄', async () => {
    const { result, handle, clear } = await withCache()
    handle.queryPermission.mockResolvedValue('prompt')
    handle.requestPermission.mockResolvedValue('denied')
    await act(() => result.current.restoreCachedVideo())
    expect(handle.requestPermission).toHaveBeenCalledExactlyOnceWith({
      mode: 'read',
    })
    expect(handle.getFile).not.toHaveBeenCalled()
    expect(clear).toHaveBeenCalledExactlyOnceWith('session')
    expect(result.current.cachedFileHandle).toBeNull()
    expect(toast.error).toHaveBeenCalledOnce()
  })
})

it('取消更换会保留收到的视频，实际换片后导出状态才改变，并释放旧地址', async () => {
  const create = vi.fn((file: File) => 'blob:' + file.name)
  const revoke = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke })
  vi.stubGlobal(
    'showOpenFilePicker',
    vi.fn().mockRejectedValue(new DOMException('', 'AbortError')),
  )
  try {
    const { result, unmount } = renderHook(() => useFileHandler())
    const received = new File(['a'], 'received.mp4')
    const local = new File(['b'], 'local.mp4')
    await act(() => result.current.receiveFile(receivedVideo(received)))
    await act(async () => result.current.pickFile())
    expect(result.current.fileObject).toBe(received)
    expect(result.current.isP2PVideo).toBe(true)
    await act(() => result.current.setVideoFile(local))
    expect(result.current.fileObject).toBe(local)
    expect(result.current.isP2PVideo).toBe(false)
    expect(revoke).toHaveBeenCalledWith('blob:received.mp4')
    unmount()
    expect(revoke).toHaveBeenCalledWith('blob:local.mp4')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('哈希未完成时立即显示预览，换片取消旧验证结果', async () => {
  let resolve!: (identity: import('@local-party/shared').FileIdentity) => void
  const promise = new Promise<import('@local-party/shared').FileIdentity>(
    res => {
      resolve = res
    },
  )
  vi.mocked(readVideoIdentity).mockImplementationOnce(() => promise)
  vi.stubGlobal('URL', {
    createObjectURL: (file: File) => 'blob:' + file.name,
    revokeObjectURL: vi.fn(),
  })
  try {
    const { result, unmount } = renderHook(() => useFileHandler())
    const first = new File(['a'], 'first.mp4')
    const next = new File(['b'], 'next.mp4')
    let loading!: Promise<void>
    act(() => {
      loading = result.current.setVideoFile(first)
    })
    expect(result.current.videoUrl).toBe('blob:first.mp4')
    expect(result.current.fileIdentity).toBeNull()
    expect(result.current.isReading).toBe(true)
    await act(() => result.current.setVideoFile(next))
    resolve({ fileName: first.name, fileSize: first.size, fileHash: 'old' })
    await act(() => loading)
    expect(result.current.videoUrl).toBe('blob:next.mp4')
    expect(result.current.fileIdentity?.fileName).toBe(next.name)
    unmount()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('更换影片不提前释放正在导出的临时文件', async () => {
  let finish!: () => void
  const writing = new Promise<void>(resolve => {
    finish = resolve
  })
  const release = vi.fn(async () => {})
  vi.stubGlobal('URL', {
    createObjectURL: (file: File) => 'blob:' + file.name,
    revokeObjectURL: vi.fn(),
  })
  vi.stubGlobal(
    'showSaveFilePicker',
    vi.fn(async () => ({
      createWritable: async () => ({
        write: () => writing,
        close: async () => {},
      }),
    })),
  )
  try {
    const { result, unmount } = renderHook(() => useFileHandler())
    const first = new File(['old'], 'old.mp4')
    await act(() => result.current.receiveFile(receivedVideo(first, release)))
    let saving!: Promise<void>
    act(() => {
      saving = result.current.saveFile(first)
    })
    await act(() => result.current.setVideoFile(new File(['new'], 'new.mp4')))
    expect(release).not.toHaveBeenCalled()
    finish()
    await act(() => saving)
    expect(release).toHaveBeenCalledOnce()
    unmount()
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([
  { size: 128 * 1024 ** 2, retain: false },
  { size: 128 * 1024 ** 2 + 1, retain: true },
])(
  '浏览器下载 $size 字节影片后换片，仅磁盘暂存需要保留下载地址和文件',
  async ({ size, retain }) => {
    vi.useFakeTimers()
    vi.stubGlobal('showSaveFilePicker', undefined)
    const revoke = vi.fn()
    const create = vi
      .fn()
      .mockReturnValueOnce('blob:preview')
      .mockReturnValueOnce('blob:download')
      .mockReturnValueOnce('blob:next')
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke })
    const download = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      download(this.href, this.download)
    })
    const file = new File(['video'], 'movie.mp4')
    vi.spyOn(file, 'size', 'get').mockReturnValue(size)
    const release = vi.fn(async () => {})
    const { result, unmount } = renderHook(() => useFileHandler())
    try {
      await act(() => result.current.receiveFile(receivedVideo(file, release)))
      await act(() => result.current.saveFile(file))
      expect(download).toHaveBeenCalledExactlyOnceWith(
        'blob:download',
        file.name,
      )
      expect(revoke).not.toHaveBeenCalled()
      await act(() =>
        result.current.setVideoFile(new File(['next'], 'next.mp4')),
      )
      unmount()
      vi.runAllTimers()
      expect(revoke).toHaveBeenCalledWith('blob:preview')
      if (retain) expect(revoke).not.toHaveBeenCalledWith('blob:download')
      else expect(revoke).toHaveBeenCalledWith('blob:download')
      expect(release).toHaveBeenCalledTimes(retain ? 0 : 1)
    } finally {
      vi.restoreAllMocks()
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  },
)

it('仅实际换片与取消验证改变媒体意图版本', async () => {
  vi.stubGlobal('URL', {
    createObjectURL: (file: File) => 'blob:' + file.name,
    revokeObjectURL: vi.fn(),
  })
  vi.stubGlobal(
    'showOpenFilePicker',
    vi.fn().mockRejectedValue(new DOMException('', 'AbortError')),
  )
  try {
    const { result, unmount } = renderHook(() => useFileHandler())
    const first = result.current.getGeneration()
    await act(() => result.current.setVideoFile(new File(['one'], 'one.mp4')))
    expect(result.current.getGeneration()).toBe(first + 1)
    await act(() => result.current.pickFile())
    expect(result.current.getGeneration()).toBe(first + 1)
    act(() => result.current.cancelVerification())
    expect(result.current.getGeneration()).toBe(first + 2)
    unmount()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('P1-06 接任保留同片，只有房主换片时也立即释放收到的资源，离开不重复释放', async () => {
  const revoke = vi.fn()
  vi.stubGlobal('URL', {
    createObjectURL: () => 'blob:old',
    revokeObjectURL: revoke,
  })
  const release = vi.fn(async () => {})
  const received = receivedVideo(new File(['old'], 'old.mp4'), release)
  const source = { kind: 'file' as const, file: received.identity }
  useAppStore.setState({ media: { ...emptyMedia(1), source } })
  const { result, unmount } = renderHook(() => useFileHandler())
  try {
    await act(() => result.current.receiveFile(received))
    act(() => useAppStore.setState({ media: { ...emptyMedia(2), source } }))
    expect(result.current.fileObject).toBe(received.file)
    expect(release).not.toHaveBeenCalled()
    act(() => useAppStore.setState({ media: emptyMedia(3) }))
    expect(result.current.videoUrl).toBeNull()
    expect(result.current.fileObject).toBeNull()
    expect(revoke).toHaveBeenCalledWith('blob:old')
  } finally {
    unmount()
    useAppStore.setState(useAppStore.getInitialState(), true)
    vi.unstubAllGlobals()
  }
  expect(release).toHaveBeenCalledOnce()
  expect(revoke).toHaveBeenCalledOnce()
})
