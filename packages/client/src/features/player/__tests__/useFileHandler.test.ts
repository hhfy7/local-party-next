import { useAppStore } from '@/stores/useAppStore'
import { emptyMedia } from '@local-party/shared'
import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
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
