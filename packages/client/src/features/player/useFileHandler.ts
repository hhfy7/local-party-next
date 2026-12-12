import { useCallback, useEffect, useRef, useState } from 'react'
import type { FileIdentity } from '@local-party/shared'
import { readVideoIdentity } from '@/features/player/videoIdentity'
import {
  clearVideoHandle,
  getVideoHandle,
  saveVideoHandle,
} from '@/utils/storage'
import toast from 'react-hot-toast'
import { showSaveFilePicker } from '@/utils/fileHelpers'
import { MEMORY_TRANSFER_LIMIT } from '@/features/transfer/FileReceiver'

export const VIDEO_EXTENSIONS = [
  '.mp4',
  '.mkv',
  '.webm',
  '.mov',
  '.avi',
  '.wmv',
  '.flv',
  '.m4v',
]

interface Source {
  file: File
  url: string
  received: boolean
  verification:
    | { status: 'reading' }
    | { status: 'failed' }
    | { status: 'ready'; identity: FileIdentity }
}

function retire(resource: {
  url: string
  controller: AbortController
  release?: () => Promise<void>
  saves: number
  retired: boolean
}) {
  if (resource.retired) return
  resource.retired = true
  resource.controller.abort()
  URL.revokeObjectURL(resource.url)
  if (!resource.saves) void resource.release?.()
}

export function useFileHandler(sessionId?: string) {
  const [source, setSource] = useState<Source | null>(null)
  const [verifiedBytes, setVerifiedBytes] = useState(0)
  const [cachedFileHandle, setCachedFileHandle] =
    useState<FileSystemFileHandle | null>(null)
  const resource = useRef<{
    file: File
    url: string
    controller: AbortController
    release?: () => Promise<void>
    saves: number
    retired: boolean
  } | null>(null)
  const mounted = useRef(false)
  const intent = useRef(0)
  const generation = useRef(0)
  const getGeneration = useCallback(() => generation.current, [])
  const invalidateSource = useCallback(() => {
    intent.current++
    generation.current++
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      invalidateSource()
      resource.current?.controller.abort()
      if (resource.current) retire(resource.current)
      resource.current = null
    }
  }, [invalidateSource])

  useEffect(() => {
    let active = true
    if (sessionId)
      void getVideoHandle(sessionId).then(handle => {
        if (active && !resource.current) setCachedFileHandle(handle)
      })
    return () => {
      active = false
    }
  }, [sessionId])

  const load = useCallback(
    async (
      file: File,
      received: boolean,
      knownIdentity?: FileIdentity,
      release?: () => Promise<void>,
    ) => {
      if (!mounted.current || !file.size) {
        void release?.()
        if (!file.size) toast.error('请选择非空视频文件')
        return false
      }
      generation.current++
      const previous = resource.current
      previous?.controller.abort()
      const controller = new AbortController()
      const url = URL.createObjectURL(file)
      resource.current = {
        file,
        url,
        controller,
        release,
        saves: 0,
        retired: false,
      }
      setVerifiedBytes(0)
      if (previous) retire(previous)
      const preview: Source = {
        file,
        url,
        received,
        verification: { status: 'reading' },
      }
      setSource(preview)
      try {
        const identity =
          knownIdentity ??
          (await readVideoIdentity(file, controller.signal, bytes => {
            if (!controller.signal.aborted) setVerifiedBytes(bytes)
          }))
        if (controller.signal.aborted) return false
        setSource({ ...preview, verification: { status: 'ready', identity } })
        return true
      } catch {
        if (!controller.signal.aborted) {
          setSource({ ...preview, verification: { status: 'failed' } })
          toast.error('无法验证视频，请重新选择')
        }
        return false
      }
    },
    [],
  )

  const setVideoFile = useCallback(
    async (
      file: File,
      received = false,
      identity?: FileIdentity,
      release?: () => Promise<void>,
    ) => {
      intent.current++
      const result = load(file, received, identity, release)
      if (mounted.current && file.size) {
        setCachedFileHandle(null)
        if (sessionId)
          void clearVideoHandle(sessionId).catch(() =>
            toast.error('无法更新上次的文件记录'),
          )
      }
      await result
    },
    [sessionId, load],
  )

  const pickFile = useCallback(async () => {
    if (!('showOpenFilePicker' in window)) {
      document.getElementById('hidden-file-input')?.click()
      return
    }
    const selection = ++intent.current
    try {
      const [handle] = await window.showOpenFilePicker({
        types: [
          { description: '视频文件', accept: { 'video/*': VIDEO_EXTENSIONS } },
        ],
        multiple: false,
      })
      const file = await handle.getFile()
      if (!mounted.current || selection !== intent.current) return
      const result = load(file, false)
      if (file.size) {
        setCachedFileHandle(handle)
        if (sessionId)
          await saveVideoHandle(sessionId, handle).catch(() =>
            toast.error('文件已打开，但无法记住本次选择'),
          )
      }
      await result
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError'))
        toast.error('无法打开所选文件')
    }
  }, [sessionId, load])

  const restoreCachedVideo = useCallback(async () => {
    if (!cachedFileHandle) return
    const selection = ++intent.current
    try {
      const options = { mode: 'read' as const }
      if (
        (await cachedFileHandle.queryPermission(options)) !== 'granted' &&
        (await cachedFileHandle.requestPermission(options)) !== 'granted'
      )
        throw new Error('Permission denied')
      const file = await cachedFileHandle.getFile()
      if (selection === intent.current) await load(file, false)
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      if (selection !== intent.current || !mounted.current) return
      toast.error('无法访问上次的文件，可能已被移动或删除。')
      if (sessionId) void clearVideoHandle(sessionId).catch(() => {})
      setCachedFileHandle(null)
    }
  }, [cachedFileHandle, load, sessionId])

  const handleInputSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    if (file) void setVideoFile(file)
    event.currentTarget.value = ''
  }

  const cancelVerification = useCallback(() => {
    invalidateSource()
    if (resource.current) retire(resource.current)
    resource.current = null
    setSource(null)
    setVerifiedBytes(0)
  }, [invalidateSource])
  const saveFile = useCallback(async (file: File) => {
    const current = resource.current
    if (!current || current.file !== file) return
    current.saves++
    let retained = false
    try {
      const retain = Boolean(
        current.release &&
        file.size > MEMORY_TRANSFER_LIMIT &&
        !window.showSaveFilePicker,
      )
      retained =
        (await showSaveFilePicker(file, retain)) === 'download' && retain
    } finally {
      if (!retained) {
        current.saves--
        if (current.retired && !current.saves) void current.release?.()
      }
    }
  }, [])
  return {
    getGeneration,
    cancelVerification,
    verifiedBytes,
    saveFile,
    videoUrl: source?.url ?? null,
    cachedFileHandle,
    fileObject: source?.file ?? null,
    fileIdentity:
      source?.verification.status === 'ready'
        ? source.verification.identity
        : null,
    isReading: source?.verification.status === 'reading',
    verificationFailed: source?.verification.status === 'failed',
    isP2PVideo: source?.received ?? false,
    pickFile,
    restoreCachedVideo,
    handleInputSelect,
    setVideoFile,
  }
}
