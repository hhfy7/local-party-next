import { useAppStore } from '@/stores/useAppStore'
import { emptyMedia, type FileIdentity } from '@local-party/shared'
import { createElement } from 'react'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
} from '@testing-library/react'
import { assert, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('选片与恢复上次视频', () => {
  function fileHandle(file: File) {
    return {
      kind: 'file',
      name: file.name,
      getFile: vi.fn<FileSystemFileHandle['getFile']>().mockResolvedValue(file),
      queryPermission: vi
        .fn<FileSystemFileHandle['queryPermission']>()
        .mockResolvedValue('granted'),
      requestPermission: vi.fn<FileSystemFileHandle['requestPermission']>(),
      createWritable: vi.fn(),
      isSameEntry: vi.fn(),
    } satisfies FileSystemFileHandle
  }

  async function withCache() {
    const handle = fileHandle(new File(['old'], 'cached.mp4'))
    vi.spyOn(storage, 'getVideoHandle').mockResolvedValue(handle)
    const clear = vi.spyOn(storage, 'clearVideoHandle').mockResolvedValue()
    const save = vi.spyOn(storage, 'saveVideoHandle').mockResolvedValue()
    const hook = renderHook(() => useFileHandler('session'))
    await waitFor(() =>
      expect(hook.result.current.cachedFileHandle).toBe(handle),
    )
    return { ...hook, handle, clear, save }
  }

  function pickInOrder(...handles: FileSystemFileHandle[]) {
    const picker = vi.fn()
    for (const handle of handles) picker.mockResolvedValueOnce([handle])
    vi.stubGlobal('showOpenFilePicker', picker)
    return picker
  }

  beforeEach(() => {
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn((file: File) => 'blob:' + file.name),
      revokeObjectURL: vi.fn(),
    })
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(useAppStore.getInitialState(), true)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function recoverHost() {
    const socket = { id: 'me', connected: true, emit: vi.fn() }
    const file = { fileName: '原件.mp4', fileHash: 'cached.mp4', fileSize: 3 }
    useAppStore.setState({
      socket: socket as unknown as ReturnType<
        typeof useAppStore.getState
      >['socket'],
      currentUser: {
        id: 'me',
        roomId: 'ROOM1',
        username: '房主',
        alias: 'A',
        clientId: 'stable',
      },
      hostId: 'me',
      instanceId: 'session',
      connected: true,
      requestId: 'request',
      media: { ...emptyMedia(2), source: { kind: 'file', file } },
    })
    return socket
  }

  it('移交清空影片后只有原房主可主动重新发布，旧按钮不能覆盖后来选定的影片', async () => {
    const socket = recoverHost()
    useAppStore.setState({ media: emptyMedia(2) })
    const { result } = await withCache()
    await act(() => result.current.restoreCachedVideo())
    await act(async () => result.current.pending!.confirm())
    const { publication, fileIdentity, videoUrl } = result.current
    expect(fileIdentity).toBeTruthy()
    expect(result.current.publishPreview).toBeUndefined()

    act(() => {
      socket.id = 'new'
      useAppStore.setState(state => ({
        currentUser: { ...state.currentUser!, id: socket.id },
        requestId: 'rejoin',
        hostId: 'peer',
        media: emptyMedia(4),
      }))
    })
    expect(result.current.publishPreview).toBeUndefined()
    act(() => useAppStore.setState({ hostId: socket.id, media: emptyMedia(5) }))
    const stale = result.current.publishPreview
    assert(stale)
    expect(result.current.publication).toBe(publication)
    act(() =>
      useAppStore.setState({
        media: {
          ...emptyMedia(6),
          source: { kind: 'file', file: fileIdentity! },
        },
      }),
    )
    act(stale)
    expect(result.current.publishPreview).toBeUndefined()
    expect(result.current.publication).toBe(publication)

    act(() => useAppStore.setState({ media: emptyMedia(7) }))
    act(stale)
    expect(result.current.publication).toBe(publication)
    act(() => result.current.publishPreview!())
    expect(result.current.publication).toMatchObject({
      requestId: 'rejoin',
      connection: 'new',
      revision: 7,
    })
    expect(result.current.publishPreview).toBeUndefined()
    expect(result.current.videoUrl).toBe(videoUrl)
    expect(result.current.fileIdentity).toBe(fileIdentity)
    expect(readVideoIdentity).toHaveBeenCalledOnce()
  })

  it('成员私下打开的文件在接任空房后不提供重新发布入口', async () => {
    recoverHost()
    useAppStore.setState({ hostId: 'peer' })
    const { result } = await withCache()
    await act(() => result.current.restoreCachedVideo())
    act(() => useAppStore.setState({ hostId: 'me', media: emptyMedia(3) }))
    expect(result.current.fileIdentity).toBeTruthy()
    expect(result.current.publication).toBeNull()
    expect(result.current.publishPreview).toBeUndefined()
  })

  it('房主刷新后可按内容匹配改名的原片，恢复缓存不会申请换片或重置房间', async () => {
    const socket = recoverHost()
    const { result } = await withCache()
    await act(() => result.current.restoreCachedVideo())
    expect(result.current.pending).toBeNull()
    expect(result.current.publication).toBeNull()
    expect(result.current.fileIdentity?.fileName).toBe('cached.mp4')
    expect(socket.emit).not.toHaveBeenCalled()
  })

  it('房主恢复时选错同名文件不能换片、覆盖句柄或遗留播放器', async () => {
    const socket = recoverHost()
    const { result, handle, save } = await withCache()
    pickInOrder(fileHandle(new File(['bad'], '原件.mp4')))
    await act(() => result.current.reopenFile())
    expect(result.current.pending).toBeNull()
    expect(result.current.videoUrl).toBeNull()
    expect(result.current.cachedFileHandle).toBe(handle)
    expect(save).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      '文件与房间影片不匹配，请重新打开原文件',
    )
    expect(socket.emit).not.toHaveBeenCalled()
  })

  it('已换片时丢弃旧句柄的授权结果，不读取旧片', async () => {
    recoverHost()
    const { result, handle } = await withCache()
    const permission = deferred<PermissionState>()
    handle.queryPermission.mockReturnValueOnce(permission.promise)
    let restoring!: Promise<void>
    act(() => {
      restoring = result.current.restoreCachedVideo()
    })
    act(() => {
      useAppStore.setState({ media: emptyMedia(3) })
    })
    permission.resolve('granted')
    await act(() => restoring)
    expect(handle.getFile).not.toHaveBeenCalled()
    expect(result.current.videoUrl).toBeNull()
  })

  it('恢复的哈希在新版影片之后完成也不覆盖新片', async () => {
    recoverHost()
    const { result } = await withCache()
    const digest = deferred<FileIdentity>()
    vi.mocked(readVideoIdentity).mockReturnValueOnce(digest.promise)
    let opening!: Promise<void>
    act(() => {
      opening = result.current.setVideoFile(
        new File(['old'], 'cached.mp4'),
        null,
      )
    })
    expect(result.current.isReading).toBe(true)
    act(() => {
      useAppStore.setState({ media: emptyMedia(3) })
    })
    digest.resolve({
      fileName: 'cached.mp4',
      fileHash: 'cached.mp4',
      fileSize: 3,
    })
    await act(() => opening)
    expect(result.current.videoUrl).toBeNull()
    expect(result.current.fileIdentity).toBeNull()
  })

  it('系统选择器返回空列表时保留已缓存的文件，不误报读取失败', async () => {
    const { result, handle, save, clear } = await withCache()
    vi.stubGlobal('showOpenFilePicker', vi.fn().mockResolvedValue([]))
    await act(() => result.current.pickFile())
    expect(result.current.cachedFileHandle).toBe(handle)
    expect(clear).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('选择器返回图片时保留原片和缓存，不创建预览或读取文件', async () => {
    const { result, handle, save, clear } = await withCache()
    await act(() => result.current.restoreCachedVideo())
    const original = result.current.fileObject
    const picker = pickInOrder(
      fileHandle(new File(['png'], 'photo.png', { type: 'image/png' })),
    )
    await act(() => result.current.pickFile())
    expect(toast.error).toHaveBeenCalledWith('请选择视频文件')
    expect(result.current.fileObject).toBe(original)
    expect(result.current.cachedFileHandle).toBe(handle)
    expect(readVideoIdentity).toHaveBeenCalledOnce()
    expect(URL.createObjectURL).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
    expect(clear).not.toHaveBeenCalled()
    expect(picker).toHaveBeenCalledWith({
      types: [
        {
          description: '视频文件',
          accept: { 'video/*': expect.arrayContaining(['.mp4', '.mkv']) },
        },
      ],
      excludeAcceptAllOption: true,
      multiple: false,
    })
  })

  it('安卓用具体视频类型筛选，保留文件句柄供下次恢复', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 15)',
    )
    const { result, save } = await withCache()
    const handle = fileHandle(new File(['video'], 'film.MKV'))
    const picker = pickInOrder(handle)
    await act(() => result.current.pickFile())
    const options: FilePickerOptions = picker.mock.calls[0]![0]
    const accept = options.types![0]!.accept
    expect(accept).toMatchObject({
      'video/mp4': [],
      'video/x-matroska': [],
      'video/webm': [],
    })
    expect(Object.keys(accept)).not.toContain('video/*')
    expect(options.excludeAcceptAllOption).toBe(true)
    expect(save).toHaveBeenCalledWith('session', handle)
  })

  it('恢复的文件已改为文档时，不替换当前影片', async () => {
    const { result, handle } = await withCache()
    await act(() => result.current.restoreCachedVideo())
    const original = result.current.fileObject
    handle.getFile.mockResolvedValueOnce(new File(['pdf'], 'notes.pdf'))
    await act(() => result.current.restoreCachedVideo())
    expect(toast.error).toHaveBeenCalledWith('请选择视频文件')
    expect(result.current.fileObject).toBe(original)
    expect(readVideoIdentity).toHaveBeenCalledOnce()
  })

  it.each([
    ['film.MOV', 'application/octet-stream'],
    ['movie', 'video/mp4'],
    ['clip.webm', ''],
  ])('视频类型或扩展名可识别时允许打开 %s', async (name, type) => {
    const { result } = renderHook(() => useFileHandler())
    const file = new File(['data'], name, { type })
    await act(() => result.current.setVideoFile(file))
    expect(result.current.fileObject).toBe(file)
  })

  it('旧文件读取迟到时保留刚收到的影片，直至卸载才释放一次', async () => {
    const { result, handle, unmount } = await withCache()
    const old = deferred<File>()
    handle.getFile.mockReturnValue(old.promise)
    let restoring!: Promise<void>
    await act(async () => {
      restoring = result.current.restoreCachedVideo()
    })
    expect(handle.getFile).toHaveBeenCalledOnce()

    const release = vi.fn(async () => {})
    const video = receivedVideo(new File(['new'], 'received.mp4'), release)
    await act(async () => {
      result.current.receiveFile(video)
    })
    old.resolve(new File(['old'], handle.name))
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

  it('取消授权保留继续播放入口，再次允许后才读取并验证缓存文件', async () => {
    const { result, handle, clear } = await withCache()
    handle.queryPermission.mockResolvedValue('prompt')
    handle.requestPermission
      .mockRejectedValueOnce(new DOMException('', 'AbortError'))
      .mockResolvedValueOnce('granted')
    await act(() => result.current.restoreCachedVideo())
    expect(handle.getFile).not.toHaveBeenCalled()
    expect(result.current.cachedFileHandle).toBe(handle)
    expect(clear).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()

    await act(() => result.current.restoreCachedVideo())
    expect(handle.getFile).toHaveBeenCalledOnce()
    expect(result.current.fileIdentity?.fileName).toBe(handle.name)
  })

  it('新文件已保存后，旧缓存的授权拒绝不能移除新句柄或误报失败', async () => {
    const { result, handle, clear, save } = await withCache()
    const permission = deferred<PermissionState>()
    handle.queryPermission.mockResolvedValue('prompt')
    handle.requestPermission.mockReturnValue(permission.promise)
    let restoring!: Promise<void>
    await act(async () => {
      restoring = result.current.restoreCachedVideo()
    })
    expect(handle.requestPermission).toHaveBeenCalledOnce()
    const next = fileHandle(new File(['new'], 'new.mp4'))
    pickInOrder(next)
    await act(() => result.current.pickFile())
    permission.resolve('denied')
    await act(() => restoring)
    expect(save).toHaveBeenCalledExactlyOnceWith('session', next)
    expect(result.current.cachedFileHandle).toBe(next)
    expect(result.current.fileIdentity?.fileName).toBe(next.name)
    expect(clear).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it.each(['成功', '失败'])(
    '两次选片乱序完成，前一部读取%s时只保留最后一次选择且不误报',
    async status => {
      const { result, save } = await withCache()
      const slow = deferred<File>()
      const old = new File(['a'], 'old.mp4')
      const first = fileHandle(old)
      first.getFile.mockReturnValue(slow.promise)
      const next = fileHandle(new File(['b'], 'new.mp4'))
      pickInOrder(first, next)
      let pending!: Promise<void>
      await act(async () => {
        pending = result.current.pickFile()
      })
      expect(first.getFile).toHaveBeenCalledOnce()
      await act(() => result.current.pickFile())
      if (status === '成功') slow.resolve(old)
      else slow.reject(new Error('旧文件已移动'))
      await act(() => pending)
      expect(result.current.fileIdentity?.fileName).toBe(next.name)
      expect(result.current.cachedFileHandle).toBe(next)
      expect(save).toHaveBeenCalledExactlyOnceWith('session', next)
      expect(readVideoIdentity).toHaveBeenCalledOnce()
      expect(toast.error).not.toHaveBeenCalled()
    },
  )

  it('新影片已成功保存后，旧缓存写入失败不能误报本次选择未保存', async () => {
    const { result, save } = await withCache()
    const oldSave = deferred<void>()
    save.mockReturnValueOnce(oldSave.promise)
    const first = fileHandle(new File(['a'], 'old.mp4'))
    const next = fileHandle(new File(['b'], 'new.mp4'))
    pickInOrder(first, next)
    let pending!: Promise<void>
    await act(async () => {
      pending = result.current.pickFile()
    })
    expect(save).toHaveBeenCalledExactlyOnceWith('session', first)
    await act(() => result.current.pickFile())
    expect(save).toHaveBeenLastCalledWith('session', next)
    oldSave.reject(new Error('旧缓存写入失败'))
    await act(() => pending)
    expect(result.current.cachedFileHandle).toBe(next)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('新影片已保存后，接收上一部影片时发起的缓存删除失败不会误报', async () => {
    const { result, clear, save } = await withCache()
    const removing = deferred<void>()
    clear.mockReturnValueOnce(removing.promise)
    const received = receivedVideo(new File(['a'], 'received.mp4'))
    await act(async () => {
      result.current.receiveFile(received)
    })
    expect(clear).toHaveBeenCalledExactlyOnceWith('session')

    const next = fileHandle(new File(['b'], 'new.mp4'))
    pickInOrder(next)
    await act(() => result.current.pickFile())
    expect(save).toHaveBeenCalledExactlyOnceWith('session', next)
    await act(async () => {
      removing.reject(new Error('旧缓存删除失败'))
    })
    expect(result.current.cachedFileHandle).toBe(next)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('缓存写入失败时仍成功打开影片，提示无法记住本次选择', async () => {
    const { result, save } = await withCache()
    const next = fileHandle(new File(['new'], 'new.mp4'))
    save.mockRejectedValueOnce(new DOMException('', 'QuotaExceededError'))
    pickInOrder(next)
    await act(() => result.current.pickFile())
    expect(result.current.fileIdentity?.fileName).toBe(next.name)
    expect(result.current.verificationFailed).toBe(false)
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      '文件已打开，但无法记住本次选择',
    )
  })

  it('空文件或丢失的文件不能替换当前影片及缓存', async () => {
    const { result, handle, save } = await withCache()
    await act(() => result.current.restoreCachedVideo())
    const original = result.current.fileObject
    const empty = fileHandle(new File([], 'empty.mp4'))
    pickInOrder(empty, empty)
    await act(() => result.current.pickFile())
    expect(toast.error).toHaveBeenCalledWith('请选择非空视频文件')
    empty.getFile.mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
    await act(() => result.current.pickFile())
    expect(toast.error).toHaveBeenCalledWith('无法打开所选文件')
    expect(result.current.fileObject).toBe(original)
    expect(result.current.cachedFileHandle).toBe(handle)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('普通文件输入取消后保留缓存，再次选择时即便清除旧记录失败也能播放', async () => {
    const { result, handle, clear } = await withCache()
    const { container } = render(
      createElement('input', {
        id: 'hidden-file-input',
        type: 'file',
        onChange: result.current.handleInputSelect,
      }),
    )
    const input = container.querySelector('input')!
    const clicked = vi.spyOn(input, 'click')
    await act(() => result.current.pickFile())
    expect(clicked).toHaveBeenCalledOnce()
    fireEvent.change(input, { target: { files: [] } })
    expect(result.current.cachedFileHandle).toBe(handle)
    expect(clear).not.toHaveBeenCalled()
    clear.mockRejectedValueOnce(new Error('存储不可用'))
    const video = new File(['next'], 'next.mp4')
    await act(() => result.current.pickFile())
    await act(async () => {
      fireEvent.change(input, { target: { files: [video] } })
    })
    expect(result.current.fileObject).toBe(video)
    expect(result.current.cachedFileHandle).toBeNull()
    expect(clear).toHaveBeenCalledExactlyOnceWith('session')
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      '无法更新上次的文件记录',
    )
  })

  it('取消验证后旧进度和错误不污染下一部影片', async () => {
    const { result } = renderHook(() => useFileHandler())
    const check = deferred<FileIdentity>()
    vi.mocked(readVideoIdentity).mockReturnValueOnce(check.promise)
    let pending!: Promise<void>
    act(() => {
      pending = result.current.setVideoFile(new File(['abc'], 'first.mp4'))
    })
    const call = vi.mocked(readVideoIdentity).mock.calls[0]
    assert.isDefined(call)
    const [, signal, progress] = call
    assert.isDefined(progress)
    act(() => {
      progress(1)
    })
    expect(result.current.verifiedBytes).toBe(1)
    act(() => result.current.cancelVerification())
    expect(signal.aborted).toBe(true)
    const next = new File(['def'], 'next.mp4')
    await act(() => result.current.setVideoFile(next))
    await act(async () => {
      progress(2)
      check.reject(new Error('已取消'))
      await pending
    })
    expect(result.current.verifiedBytes).toBe(0)
    expect(result.current.fileObject).toBe(next)
    expect(result.current.verificationFailed).toBe(false)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('取消换片再检查另一部，旧候选迟到的字节进度和错误不能覆盖新候选', async () => {
    const socket = recoverHost()
    const { result, unmount } = await withCache()
    const first = deferred<FileIdentity>()
    const second = deferred<FileIdentity>()
    vi.mocked(readVideoIdentity)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const choose = async (name: string) => {
      await act(() => result.current.setVideoFile(new File(['abcd'], name)))
      act(() => result.current.pending!.confirm())
      return vi.mocked(readVideoIdentity).mock.lastCall!
    }
    const [, previous, oldProgress] = await choose('旧.mp4')
    act(() => {
      result.current.notice!.dismiss()
    })
    expect(previous.aborted).toBe(true)
    const [, current, progress] = await choose('新.mp4')
    await act(async () => {
      progress!(1)
      oldProgress!(4)
      first.reject(Error('旧任务被取消'))
    })
    expect(result.current.notice?.checkedBytes).toBe(1)
    expect(result.current.notice?.attempt).toMatchObject({
      stage: 'checking',
      candidate: { file: { name: '新.mp4' } },
    })
    expect(toast.error).not.toHaveBeenCalled()
    unmount()
    expect(current.aborted).toBe(true)
    second.resolve({ fileSize: 4, fileHash: 'new', fileName: '新.mp4' })
    await second.promise
    expect(socket.emit).not.toHaveBeenCalled()
  })

  it('当前文件验证失败后不能提供分享身份，重新选择同片可恢复', async () => {
    const { result } = renderHook(() => useFileHandler())
    const file = new File(['data'], 'video.mp4')
    vi.mocked(readVideoIdentity).mockRejectedValueOnce(new Error('不可读取'))
    await act(() => result.current.setVideoFile(file))
    expect(result.current.verificationFailed).toBe(true)
    expect(result.current.fileIdentity).toBeNull()
    expect(result.current.isReading).toBe(false)
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      '无法验证视频，请重新选择',
    )
    await act(() => result.current.setVideoFile(file))
    expect(result.current.verificationFailed).toBe(false)
    expect(result.current.fileIdentity?.fileName).toBe(file.name)
  })

  it('离开页面后才交付的影片立即释放，不触碰缓存或提供下载', async () => {
    const { result, clear, unmount } = await withCache()
    const { receiveFile, saveFile } = result.current
    const release = vi.fn(async () => {})
    const file = new File(['late'], 'late.mp4')
    const picker = vi.fn()
    vi.stubGlobal('showSaveFilePicker', picker)
    unmount()
    receiveFile(receivedVideo(file, release))
    await saveFile(file)
    expect(release).toHaveBeenCalledOnce()
    expect(clear).not.toHaveBeenCalled()
    expect(picker).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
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
    await act(async () => {
      result.current.receiveFile(receivedVideo(received))
    })
    await act(async () => result.current.pickFile())
    expect(result.current.fileObject).toBe(received)
    expect(result.current.isP2PVideo).toBe(true)
    expect(toast.error).not.toHaveBeenCalled()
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
  const digest = deferred<FileIdentity>()
  vi.mocked(readVideoIdentity).mockReturnValueOnce(digest.promise)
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
    digest.resolve({
      fileName: first.name,
      fileSize: first.size,
      fileHash: 'old',
    })
    await act(() => loading)
    expect(result.current.videoUrl).toBe('blob:next.mp4')
    expect(result.current.fileIdentity?.fileName).toBe(next.name)
    unmount()
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each(['本地', '刚收到'])(
  '导出时切换到%s的影片，旧文件保留到写完，另存状态只属于当前影片',
  async source => {
    const writing = deferred<void>()
    const release = vi.fn(async () => {})
    vi.stubGlobal('URL', {
      createObjectURL: (file: File) => 'blob:' + file.name,
      revokeObjectURL: vi.fn(),
    })
    vi.stubGlobal(
      'showSaveFilePicker',
      vi.fn(async () => ({
        createWritable: async () => ({
          write: () => writing.promise,
          close: async () => {},
        }),
      })),
    )
    try {
      const { result, unmount } = renderHook(() => useFileHandler())
      const first = new File(['old'], 'old.mp4')
      await act(async () => {
        result.current.receiveFile(receivedVideo(first, release))
      })
      let saving!: Promise<void>
      act(() => {
        saving = result.current.saveFile(first)
      })
      const next = new File(['new'], 'new.mp4')
      if (source === '本地') await act(() => result.current.setVideoFile(next))
      else
        await act(async () => result.current.receiveFile(receivedVideo(next)))
      expect(release).not.toHaveBeenCalled()
      writing.resolve()
      await act(() => saving)
      expect(release).toHaveBeenCalledOnce()
      expect(result.current.fileObject).toBe(next)
      expect(result.current.temporary).toBe(source === '刚收到')
      if (source === '刚收到') {
        await act(() => result.current.saveFile(next))
        expect(result.current.temporary).toBe(false)
      }
      unmount()
    } finally {
      vi.unstubAllGlobals()
    }
  },
)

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
      await act(async () => {
        result.current.receiveFile(receivedVideo(file, release))
      })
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
    await act(async () => {
      result.current.receiveFile(received)
    })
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
