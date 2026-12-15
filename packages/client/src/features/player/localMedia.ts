import {
  roomFile,
  sameFile,
  type FileIdentity,
  type FileMatch,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'

type Room = ReturnType<typeof useAppStore.getState>

// Only a deliberate selection made by the current host can publish a file.
// A restored connection may report a match, but cannot acquire this intent.
export function publicationIntent(state: Room) {
  const { socket, currentUser, hostId, instanceId, requestId, media } = state
  if (
    !socket?.connected ||
    !requestId ||
    !currentUser ||
    currentUser.id !== socket.id ||
    currentUser.id !== hostId
  )
    return null
  return {
    requestId,
    connection: currentUser.id,
    clientId: currentUser.clientId,
    instanceId,
    revision: media.revision,
  }
}

export type Publication = ReturnType<typeof publicationIntent>

export function canPublish(
  intent: Publication,
  state: Room,
): intent is NonNullable<Publication> {
  const current = publicationIntent(state)
  return (
    !!intent &&
    !!current &&
    intent.requestId === current.requestId &&
    intent.connection === current.connection &&
    intent.clientId === current.clientId &&
    intent.instanceId === current.instanceId &&
    intent.revision === current.revision
  )
}

// Withdraw once a replacement actually opens, never when the picker is cancelled.
export function beginReplacement(
  intent: Publication,
  hadFile: boolean,
): Publication {
  const state = useAppStore.getState()
  if (!canPublish(intent, state)) return null
  if (!state.media.source || (!hadFile && state.media.source.kind === 'file'))
    return intent
  state.socket?.emit('publish_file', {
    requestId: intent.requestId,
    revision: intent.revision,
    file: null,
  })
  return { ...intent, revision: intent.revision + 1 }
}

// A browser can decode just the audio track of an unsupported MP4, fire
// canplay and provide a valid duration without rendering a single pixel.
export function hasVideoPicture(video: HTMLVideoElement) {
  return video.videoWidth > 0 && video.videoHeight > 0
}

function matchReport(
  revision: number,
  video: HTMLVideoElement,
  decoded: boolean,
): FileMatch {
  if (
    video.error ||
    (!decoded && video.readyState >= 3 && !hasVideoPicture(video))
  )
    return { revision, matched: true, status: 'failed' }
  if (!decoded || !Number.isFinite(video.duration) || video.duration <= 0)
    return { revision, matched: true, status: 'loading' }
  return { revision, matched: true, status: 'ready', duration: video.duration }
}

export function observeLocalFile(
  video: HTMLVideoElement | null,
  file: FileIdentity | null,
  intent: Publication,
) {
  let published = false
  let decoded = false
  let lastReport = ''
  const refresh = () => {
    const state = useAppStore.getState()
    const { socket, currentUser, media } = state
    if (
      !socket?.connected ||
      currentUser?.id !== socket.id ||
      !currentUser ||
      media.source?.kind === 'online'
    )
      return
    const { revision } = media
    const target = roomFile(media)
    const matches = sameFile(file, target)
    // Applying the paused room position can lower readyState before the
    // queued loadeddata event runs. A seek does not erase a decoded frame.
    if (video?.error) decoded = false
    else if (
      video &&
      video.readyState >= 2 &&
      hasVideoPicture(video) &&
      Number.isFinite(video.duration) &&
      video.duration > 0
    )
      decoded = true
    if (
      !matches &&
      !published &&
      file &&
      decoded &&
      canPublish(intent, state)
    ) {
      published = true
      socket.emit('publish_file', {
        requestId: intent.requestId,
        revision,
        file,
      })
      return
    }
    if (!target) return
    const report: FileMatch =
      matches && video
        ? matchReport(revision, video, decoded)
        : { revision, matched: false }
    const key = socket.id + JSON.stringify(report)
    if (lastReport === key) return
    lastReport = key
    socket.emit('report_file_match', report)
  }
  const unsubscribe = useAppStore.subscribe((state, previous) => {
    if (
      state.currentUser?.id !== previous.currentUser?.id ||
      state.media.revision !== previous.media.revision ||
      state.connected !== previous.connected
    )
      refresh()
  })
  const events = [
    'loadedmetadata',
    'loadeddata',
    'resize',
    'durationchange',
    'seeked',
    'canplay',
    'playing',
    'error',
  ]
  const checkFrame = () => {
    if (!decoded && video && video.readyState >= 2) refresh()
  }
  video?.addEventListener('timeupdate', checkFrame)
  for (const event of events) video?.addEventListener(event, refresh)
  refresh()
  return () => {
    unsubscribe()
    video?.removeEventListener('timeupdate', checkFrame)
    for (const event of events) video?.removeEventListener(event, refresh)
  }
}
