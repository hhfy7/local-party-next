import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useFileHandler } from '../useFileHandler'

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
    await act(() => result.current.setVideoFile(received, true))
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
