import { useCallback, useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/stores/useAppStore'
import { canPublish, publicationIntent, type Publication } from './localMedia'
import {
  activeShareFor,
  sameFile,
  roomFile,
  type FileIdentity,
} from '@local-party/shared'
import { useMediaPublication } from './useMediaPublication'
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
import { isVideoFile, videoPickerAccept } from './videoFiles'

interface Source {
  file: File
  url: string
  received: boolean
  temporary: boolean
  publication: Publication
  retryRequired?: boolean
  verification:
    | { status: 'reading' }
    | { status: 'failed' }
    | { status: 'ready'; identity: FileIdentity }
}

interface Resource {
  file: File
  matchTarget: FileIdentity | null
  url: string
  controller: AbortController
  release: (() => Promise<void>) | undefined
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

function canSelectFile() {
  const state = useAppStore.getState()
  const { currentUser } = state
  if (
    currentUser &&
    currentUser.id === state.hostId &&
    !publicationIntent(state)
  ) {
    toast.error('请等重新连接房间后再选片')
    return false
  }
  return true
}

export function useFileHandler(instanceId?: string) {
  const [pending, setPending] = useState<{
    file: File
    handle: FileSystemFileHandle | undefined
    publication: Publication
    confirm: () => void
  } | null>(null)
  const [source, setSource] = useState<Source | null>(null)
  const [verifiedBytes, setVerifiedBytes] = useState(0)
  const [cachedFileHandle, setCachedFileHandle] =
    useState<FileSystemFileHandle | null>(null)
  const resource = useRef<Resource | null>(null)
  const mounted = useRef(false)
  const intent = useRef(0)
  const inputSelection = useRef<{
    publication: Publication
    selection: number
  } | null>(null)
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
    async (
      file: File,
      selection: Publication,
      received?: ReceivedVideo,
      verified?: FileIdentity,
    ) => {
      if (!mounted.current || !file.size) {
        void received?.release()
        if (!file.size) toast.error('请选择非空视频文件')
        return false
      }
      generation.current++
      const previous = resource.current
      const controller = new AbortController()
      const url = URL.createObjectURL(file)
      // A host reopening the original has exactly the same authority as a
      // member matching a copy. Only a confirmed replacement may publish.
      const matchTarget =
        received?.identity ??
        (!selection ? roomFile(useAppStore.getState().media) : null)
      const current: Resource = {
        file,
        url,
        controller,
        matchTarget,
        release: received?.release,
        saves: 0,
        retired: false,
      }
      resource.current = current
      setVerifiedBytes(0)
      if (previous) retire(previous)
      const preview: Source = {
        file,
        url,
        received: !!received,
        temporary: !!received && !received.savedToDevice,
        publication: selection,
        verification: { status: 'reading' },
      }
      setSource(preview)
      try {
        const identity =
          received?.identity ??
          verified ??
          (await readVideoIdentity(file, controller.signal, bytes => {
            if (!controller.signal.aborted) setVerifiedBytes(bytes)
          }))
        if (controller.signal.aborted) return false
        const { currentUser, hostId } = useAppStore.getState()
        const host = currentUser?.id === hostId
        // A member's verified local copy can stay mounted and paused.
        // Received videos and host recovery belong to this film only.
        if (!received && !host) current.matchTarget = null
        const matches = !matchTarget || sameFile(identity, matchTarget)
        if (!matches) toast.error('文件与房间影片不匹配，请重新打开原文件')
        if (!matches && host) {
          retire(current)
          resource.current = null
          setSource(null)
        } else {
          setSource(
            current =>
              current && {
                ...current,
                verification: { status: 'ready', identity },
              },
          )
        }
        return matches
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

  const rememberHandle = useCallback(
    (handle: FileSystemFileHandle | undefined, selection: number) => {
      if (!handle) return clearCachedHandle(selection)
      setCachedFileHandle(handle)
      if (instanceId)
        void saveVideoHandle(instanceId, handle).catch(() => {
          if (isCurrent(selection))
            toast.error('文件已打开，但无法记住本次选择')
        })
    },
    [clearCachedHandle, instanceId, isCurrent],
  )

  const accept = useCallback<Parameters<typeof useMediaPublication>[0]>(
    ({ file, handle }, publication, identity) => {
      void load(file, publication, undefined, identity)
      rememberHandle(handle, ++intent.current)
    },
    [load, rememberHandle],
  )
  const interruptPreview = useCallback(() => {
    setSource(current =>
      current?.publication ? { ...current, retryRequired: true } : current,
    )
  }, [])
  const {
    attempt,
    onlineSelection,
    publish,
    replace,
    busy,
    dismiss,
    checkRoom,
    verifiedBytes: checkedBytes,
  } = useMediaPublication(accept, interruptPreview)
  const fileIdentity =
    source?.verification.status === 'ready'
      ? source.verification.identity
      : null

  const openFile = useCallback(
    async (
      file: File,
      publication: Publication,
      selection: number,
      handle?: FileSystemFileHandle,
      restore = false,
    ): Promise<'same' | void> => {
      if (!isCurrent(selection) || !canSelectFile() || busy()) return
      if (publication && !canPublish(publication, useAppStore.getState())) {
        toast.error('房间已变化，请重新选片')
        return
      }
      if (file.size && publication && useAppStore.getState().media.source)
        return replace({ file, handle }, publication, fileIdentity)
      const result = load(file, publication)
      // Leave the cached original intact when a different copy was picked.
      if (
        resource.current?.matchTarget &&
        (!(await result) || !isCurrent(selection))
      )
        return
      if (file.size && !restore) rememberHandle(handle, selection)
      await result
    },
    [isCurrent, busy, replace, fileIdentity, rememberHandle, load],
  )

  // A queued file goes through the same confirmation at switch time, never on add.
  const openQueuedFile = (
    file: File,
    handle: FileSystemFileHandle | undefined,
    publication: NonNullable<Publication>,
  ) => openFile(file, publication, ++intent.current, handle)

  // A handover can empty the room while the old host still has the preview.
  // A member's private match never carries a publication to renew.
  const publication = source?.publication ?? null
  const retryIntent = useAppStore(
    useShallow(state =>
      publication &&
      !state.media.source &&
      state.instanceId === publication.instanceId &&
      state.currentUser?.clientId === publication.clientId &&
      state.media.revision >= publication.revision
        ? publicationIntent(state)
        : null,
    ),
  )
  const retryFile =
    source && retryIntent
      ? () =>
          void openQueuedFile(
            source.file,
            cachedFileHandle ?? undefined,
            retryIntent,
          )
      : undefined
  const publishPreview =
    source?.verification.status === 'ready' &&
    retryIntent &&
    publication &&
    publication.revision < retryIntent.revision
      ? () => {
          const state = useAppStore.getState()
          if (state.media.source || !canPublish(retryIntent, state)) return
          setSource(current =>
            current === source
              ? { ...source, publication: retryIntent, retryRequired: false }
              : current,
          )
        }
      : undefined

  const select = useCallback(
    async (
      file: File,
      publication: Publication,
      selection: number,
      handle?: FileSystemFileHandle,
      restore = false,
    ) => {
      if (!canSelectFile()) return
      if (!isVideoFile(file)) {
        toast.error('请选择视频文件')
        return
      }
      const open = () => openFile(file, publication, selection, handle, restore)
      const { currentUser, messages } = useAppStore.getState()
      if (
        file.size &&
        (publication ||
          (currentUser && activeShareFor(messages, currentUser.clientId)))
      ) {
        setPending({
          file,
          handle,
          publication,
          confirm: () => {
            setPending(null)
            void open()
          },
        })
      } else await open()
    },
    [openFile],
  )

  const setVideoFile = useCallback(
    (file: File, publication = publicationIntent(useAppStore.getState())) =>
      select(file, publication, ++intent.current),
    [select],
  )

  const receiveFile = useCallback(
    (received: ReceivedVideo) => {
      setPending(null)
      const selection = ++intent.current
      void load(received.file, null, received)
      if (isCurrent(selection) && received.file.size)
        clearCachedHandle(selection)
    },
    [load, clearCachedHandle, isCurrent],
  )

  const chooseFile = useCallback(
    async (publication: Publication) => {
      if (!canSelectFile()) return
      const selection = ++intent.current
      if (!('showOpenFilePicker' in window)) {
        inputSelection.current = { publication, selection }
        document.getElementById('hidden-file-input')?.click()
        return
      }
      try {
        const [handle] = await window.showOpenFilePicker({
          types: [{ description: '视频文件', accept: videoPickerAccept() }],
          excludeAcceptAllOption: true,
          multiple: false,
        })
        if (!handle || !isCurrent(selection)) return
        const file = await handle.getFile()
        if (!isCurrent(selection)) return
        await select(file, publication, selection, handle)
      } catch (error) {
        if (isCurrent(selection) && !isAbortError(error))
          toast.error('无法打开所选文件')
      }
    },
    [isCurrent, select],
  )

  const pickFile = useCallback(
    () => chooseFile(publicationIntent(useAppStore.getState())),
    [chooseFile],
  )
  const reopenFile = useCallback(() => chooseFile(null), [chooseFile])

  const restoreCachedVideo = useCallback(async () => {
    if (!cachedFileHandle || !canSelectFile()) return
    const state = useAppStore.getState()
    const publication = roomFile(state.media) ? null : publicationIntent(state)
    const selection = ++intent.current
    try {
      const options = { mode: 'read' as const }
      const permission = await cachedFileHandle.queryPermission(options)
      if (!isCurrent(selection)) return
      if (
        permission !== 'granted' &&
        (await cachedFileHandle.requestPermission(options)) !== 'granted'
      )
        throw new Error('Permission denied')
      if (!isCurrent(selection)) return
      const file = await cachedFileHandle.getFile()
      if (isCurrent(selection))
        await select(file, publication, selection, cachedFileHandle, true)
    } catch (error) {
      if (!isCurrent(selection) || isAbortError(error)) return
      toast.error('无法访问上次的文件，可能已被移动或删除。')
      clearCachedHandle(selection)
    }
  }, [cachedFileHandle, select, isCurrent, clearCachedHandle])

  const handleInputSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    const selection = inputSelection.current
    inputSelection.current = null
    if (file) {
      if (!selection) void setVideoFile(file)
      else if (isCurrent(selection.selection))
        void select(file, selection.publication, selection.selection)
    }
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
        const mediaChanged =
          state.media.revision !== previous.media.revision ||
          state.media.source?.kind !== previous.media.source?.kind ||
          state.instanceId !== previous.instanceId
        if (
          mediaChanged ||
          state.requestId !== previous.requestId ||
          state.currentUser?.id !== previous.currentUser?.id ||
          state.hostId !== previous.hostId ||
          (!state.connected && previous.connected)
        ) {
          intent.current++
          setPending(null)
        }
        if (!mediaChanged) return
        const target = resource.current?.matchTarget
        if (
          state.instanceId !== previous.instanceId ||
          state.media.source?.kind === 'online' ||
          (target && !sameFile(target, roomFile(state.media)))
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
      const result = await showSaveFilePicker(file, retain)
      retained = result === 'download' && retain
      if (result === 'saved' && resource.current === current)
        setSource(previous => previous && { ...previous, temporary: false })
    } finally {
      if (!retained) {
        current.saves--
        if (current.retired && !current.saves) void current.release?.()
      }
    }
  }, [])
  const retryPublication = () => {
    const next = publicationIntent(useAppStore.getState())
    if (
      attempt?.stage !== 'retry' ||
      !next ||
      next.revision !== attempt.intent.revision
    )
      return
    if (!dismiss()) return
    const { file, handle } = attempt.candidate
    void select(file, next, ++intent.current, handle)
  }
  return {
    notice: attempt && {
      attempt,
      dismiss,
      checkRoom,
      checkedBytes,
      retry: retryPublication,
    },
    publish,
    onlineSelection,
    getGeneration,
    openQueuedFile,
    pending,
    cancelSelection: () => setPending(null),
    cancelVerification,
    verifiedBytes,
    saveFile,
    publication,
    interrupted:
      !!retryIntent &&
      publication?.revision === retryIntent.revision &&
      (source?.retryRequired ||
        publication.requestId !== retryIntent.requestId),
    retryFile: onlineSelection.publishing ? undefined : retryFile,
    publishPreview,
    videoUrl: source?.url ?? null,
    cachedFileHandle,
    fileObject: source?.file ?? null,
    fileIdentity,
    isReading: source?.verification.status === 'reading',
    verificationFailed: source?.verification.status === 'failed',
    isP2PVideo: source?.received ?? false,
    temporary: source?.temporary ?? false,
    pickFile,
    reopenFile,
    restoreCachedVideo,
    handleInputSelect,
    receiveFile,
    setVideoFile,
  }
}
