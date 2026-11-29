import { useCallback, useEffect, useRef, useState } from 'react'
import type { FileIdentity } from '@local-party/shared/src/types'
import { readVideoIdentity } from '@/utils/videoIdentity'
import {
  clearVideoHandle,
  getVideoHandle,
  saveVideoHandle,
} from '@/utils/storage'
import toast from 'react-hot-toast'

export const useFileHandler = (roomId?: string) => {
  const [source, setSource] = useState<{
    file: File
    url: string
    received: boolean
    identity: FileIdentity
  } | null>(null)
  const [cachedFileHandle, setCachedFileHandle] =
    useState<FileSystemFileHandle | null>(null)
  const videoUrl = source?.url ?? null
  const reading = useRef<AbortController | null>(null)
  const [isReading, setIsReading] = useState(false)

  useEffect(() => () => reading.current?.abort(), [])

  useEffect(() => {
    let active = true
    if (roomId && !source) {
      void getVideoHandle(roomId).then(handle => {
        if (active) setCachedFileHandle(handle)
      })
    }
    return () => {
      active = false
    }
  }, [roomId, source])

  useEffect(
    () => () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl)
    },
    [videoUrl],
  )

  const loadVideo = useCallback(async (file: File, received = false) => {
    reading.current?.abort()
    const controller = new AbortController()
    reading.current = controller
    setIsReading(true)
    try {
      const identity = await readVideoIdentity(file, controller.signal)
      if (controller.signal.aborted) return false
      setSource({ file, url: URL.createObjectURL(file), received, identity })
      return true
    } catch (error) {
      if (!controller.signal.aborted) {
        console.error('Video read failed:', error)
        toast.error('无法读取所选视频')
      }
      return false
    } finally {
      if (!controller.signal.aborted) setIsReading(false)
    }
  }, [])

  // Action: 选择文件 (支持 File System Access API)
  const pickFile = async () => {
    try {
      // 检查浏览器是否支持 showOpenFilePicker
      if ('showOpenFilePicker' in window) {
        const [handle] = await window.showOpenFilePicker({
          types: [
            {
              description: 'Video Files',
              accept: {
                'video/*': [
                  '.mp4',
                  '.mkv',
                  '.webm',
                  '.mov',
                  '.avi',
                  '.wmv',
                  '.flv',
                  '.m4v',
                ],
              },
            },
          ],
          multiple: false,
        })
        const file = await handle.getFile()
        if (!(await loadVideo(file))) return

        // 保存句柄和文件对象
        setCachedFileHandle(handle)
        if (roomId)
          await saveVideoHandle(roomId, handle).catch(() =>
            toast.error('文件已打开，但无法记住本次选择'),
          )
      } else {
        document.getElementById('hidden-file-input')?.click()
      }
    } catch (err) {
      // 用户取消选择，不做处理
      if (err instanceof Error && err.name === 'AbortError') return
      toast.error('无法打开所选文件')
    }
  }

  // Action: 从缓存恢复
  const restoreCachedVideo = async () => {
    if (!cachedFileHandle) return
    try {
      // 显式请求权限
      const mode = 'read' as const
      const currentPermission = await cachedFileHandle.queryPermission({ mode })
      if (currentPermission !== 'granted') {
        const requestPermission = await cachedFileHandle.requestPermission({
          mode,
        })
        if (requestPermission !== 'granted') {
          throw new Error('Permission to access file was denied.')
        }
      }

      const file = await cachedFileHandle.getFile()
      if (await loadVideo(file)) toast.success('视频已恢复', { icon: '💿' })
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      console.error('Video Restore Failed:', err)
      toast.error('无法访问上次的文件，可能已被移动或删除。')
      if (roomId) await clearVideoHandle(roomId)
      setCachedFileHandle(null)
    }
  }

  const setVideoFile = useCallback(
    async (file: File, received = false) => {
      if (!(await loadVideo(file, received))) return
      setCachedFileHandle(null)
      if (roomId)
        void clearVideoHandle(roomId).catch(() =>
          toast.error('无法更新上次的文件记录'),
        )
    },
    [roomId, loadVideo],
  )

  const handleInputSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0]
    if (file) void setVideoFile(file)
    e.currentTarget.value = ''
  }

  return {
    videoUrl,
    cachedFileHandle,
    fileObject: source?.file ?? null,
    fileIdentity: source?.identity ?? null,
    isReading,
    isP2PVideo: source?.received ?? false,
    pickFile,
    restoreCachedVideo,
    handleInputSelect,
    setVideoFile,
  }
}
