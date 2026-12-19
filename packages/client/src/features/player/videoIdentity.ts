import {
  roomFile,
  sameFile,
  type FileIdentity,
  onlineSessionKey,
  type RoomMedia,
} from '@local-party/shared'

export function readVideoIdentity(
  file: File,
  signal: AbortSignal,
  onProgress?: (bytes: number) => void,
): Promise<FileIdentity> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new Worker(
      new URL('./videoIdentity.worker.ts', import.meta.url),
      { type: 'module' },
    )
    const finish = () => {
      worker.terminate()
      signal.removeEventListener('abort', abort)
    }
    const abort = () => {
      finish()
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = (
      event: MessageEvent<
        { identity: FileIdentity } | { error: string } | { bytes: number }
      >,
    ) => {
      if ('bytes' in event.data) {
        onProgress?.(event.data.bytes)
        return
      }
      finish()
      if ('identity' in event.data) resolve(event.data.identity)
      else reject(new Error(event.data.error))
    }
    worker.onerror = () => {
      finish()
      reject(new Error('无法计算视频身份'))
    }
    try {
      worker.postMessage(file)
    } catch (error) {
      finish()
      reject(error)
    }
  })
}

export type OnlineSession = {
  kind: 'online'
  key: string
  seriesStart?: number
  initialStreamVersion: number
}
export type PlaybackIdentity =
  OnlineSession | { kind: 'file'; file: FileIdentity }

export function playbackIdentity(
  media: RoomMedia,
  file: FileIdentity | null,
): PlaybackIdentity | null {
  if (media.source?.kind === 'online') {
    if (media.source.player === 'youtube') return null
    return {
      kind: 'online',
      key: onlineSessionKey(media)!,
      ...(media.source.series && {
        seriesStart: media.source.series.startRevision,
      }),
      initialStreamVersion: media.source.stream.version,
    }
  }
  return file && { kind: 'file', file }
}

export function matchesRoomVideo(
  identity: PlaybackIdentity | null,
  media: RoomMedia,
) {
  return identity?.kind === 'online'
    ? identity.key === onlineSessionKey(media)
    : sameFile(identity?.file ?? null, roomFile(media))
}

// The room hands over control before advancing the revision. Keep silence
// across that remount only for the same provider, video and episode.
export function handoverSession(
  previousHost: string | null,
  previousKey: string,
  { hostId, media }: { hostId: string | null; media: RoomMedia },
) {
  if (
    !hostId ||
    hostId === previousHost ||
    onlineSessionKey({ ...media, revision: media.revision - 1 }) !== previousKey
  )
    return null
  return onlineSessionKey(media)
}
