import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import {
  beginReplacement,
  publicationIntent,
  type Publication,
} from './localMedia'
import { sameFile, roomFile, type FileIdentity } from '@local-party/shared'
import { readVideoIdentity } from '@/features/player/videoIdentity'
import {
  clearVideoHandle,
  getVideoHandle,
  saveVideoHandle,
} from '@/utils/storage'
import toast from 'react-hot-toast'
import { showSaveFilePicker } from '@/utils/fileHelpers'
import {
  MEMORY_TRANSFER_LIMIT,
  type ReceivedVideo,
} from '@/features/transfer/FileReceiver'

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
  publication: Publication
  verification:
    | { status: 'reading' }
    | { status: 'failed' }
    | { status: 'ready'; identity: FileIdentity }
}

interface Resource {
  file: File
  receivedIdentity?: FileIdentity
  url: string
  controller: AbortController
  release?: () => Promise<void>
  saves: number
  retired: boolean
}

function retire(resource: Resource) {
  if (resource.retired) return
  resource.retired = true
  resource.controller.abort()
  URL.revokeObjectURL(resource.url)
  if (!resource.saves) void resource.release?.()
}

function isAbortError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'AbortError'
  )
}

export function useFileHandler(instanceId?: string) {
  const [source, setSource] = useState<Source | null>(null)
  const [verifiedBytes, setVerifiedBytes] = useState(0)
  const [cachedFileHandle, setCachedFileHandle] =
    useState<FileSystemFileHandle | null>(null)
  const resource = useRef<Resource | null>(null)
  const mounted = useRef(false)
  const intent = useRef(0)
  const inputSelection = useRef<{ publication: Publication } | null>(null)
  const generation = useRef(0)
  const getGeneration = useCallback(() => generation.current, [])
  const invalidateSource = useCallback(() => {
    intent.current++
    generation.current++
  }, [])
  const isCurrent = useCallback(
    (selection: number) => mounted.current && selection === intent.current,
    [],
  )
  const clearCachedHandle = useCallback(
    (selection: number) => {
      setCachedFileHandle(null)
      if (instanceId)
        void clearVideoHandle(instanceId).catch(() => {
          if (isCurrent(selection)) toast.error('无法更新上次的文件记录')
        })
    },
    [instanceId, isCurrent],
  )

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      invalidateSource()
      if (resource.current) retire(resource.current)
      resource.current = null
    }
  }, [invalidateSource])

  useEffect(() => {
    let active = true
    if (instanceId)
      void getVideoHandle(instanceId).then(handle => {
        if (active && !resource.current) setCachedFileHandle(handle)
      })
    return () => {
      active = false
    }
  }, [instanceId])

  const load = useCallback(
    async (file: File, selection: Publication, received?: ReceivedVideo) => {
      if (!mounted.current || !file.size) {
        void received?.release()
        if (!file.size) toast.error('请选择非空视频文件')
        return false
      }
      generation.current++
      const previous = resource.current
      const controller = new AbortController()
      const url = URL.createObjectURL(file)
      resource.current = {
        file,
        url,
        controller,
        receivedIdentity: received?.identity,
        release: received?.release,
        saves: 0,
        retired: false,
      }
      setVerifiedBytes(0)
      if (previous) retire(previous)
      const preview: Source = {
        file,
        url,
        received: !!received,
        publication: beginReplacement(selection, !!previous),
        verification: { status: 'reading' },
      }
      setSource(preview)
      try {
        const identity =
          received?.identity ??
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
      publication = publicationIntent(useAppStore.getState()),
      received?: ReceivedVideo,
    ) => {
      const selection = ++intent.current
      const result = load(file, publication, received)
      if (isCurrent(selection) && file.size) clearCachedHandle(selection)
      await result
    },
    [clearCachedHandle, isCurrent, load],
  )

  const receiveFile = useCallback(
    (received: ReceivedVideo) => setVideoFile(received.file, null, received),
    [setVideoFile],
  )

  const pickFile = useCallback(async () => {
    const publication = publicationIntent(useAppStore.getState())
    if (!('showOpenFilePicker' in window)) {
      inputSelection.current = { publication }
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
      if (!isCurrent(selection)) return
      const result = load(file, publication)
      if (file.size) {
        setCachedFileHandle(handle)
        if (instanceId)
          await saveVideoHandle(instanceId, handle).catch(() => {
            if (isCurrent(selection))
              toast.error('文件已打开，但无法记住本次选择')
          })
      }
      await result
    } catch (error) {
      if (isCurrent(selection) && !isAbortError(error))
        toast.error('无法打开所选文件')
    }
  }, [instanceId, isCurrent, load])

  const restoreCachedVideo = useCallback(async () => {
    if (!cachedFileHandle) return
    const publication = publicationIntent(useAppStore.getState())
    const selection = ++intent.current
    try {
      const options = { mode: 'read' as const }
      if (
        (await cachedFileHandle.queryPermission(options)) !== 'granted' &&
        (await cachedFileHandle.requestPermission(options)) !== 'granted'
      )
        throw new Error('Permission denied')
      const file = await cachedFileHandle.getFile()
      if (isCurrent(selection)) await load(file, publication)
    } catch (error) {
      if (!isCurrent(selection) || isAbortError(error)) return
      toast.error('无法访问上次的文件，可能已被移动或删除。')
      clearCachedHandle(selection)
    }
  }, [cachedFileHandle, load, isCurrent, clearCachedHandle])

  const handleInputSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    const selection = inputSelection.current
    inputSelection.current = null
    if (file) void setVideoFile(file, selection?.publication)
    event.currentTarget.value = ''
  }

  const cancelVerification = useCallback(() => {
    invalidateSource()
    if (resource.current) retire(resource.current)
    resource.current = null
    setSource(null)
    setVerifiedBytes(0)
  }, [invalidateSource])
  useEffect(
    () =>
      useAppStore.subscribe((state, previous) => {
        if (
          state.media.revision === previous.media.revision &&
          state.instanceId === previous.instanceId
        )
          return
        const received = resource.current?.receivedIdentity
        if (
          state.instanceId !== previous.instanceId ||
          state.media.source?.kind === 'online' ||
          (received && !sameFile(received, roomFile(state.media)))
        )
          cancelVerification()
      }),
    [cancelVerification],
  )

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
    publication: source?.publication ?? null,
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
    receiveFile,
    setVideoFile,
  }
}
