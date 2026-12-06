import type { FileIdentity } from '@local-party/shared'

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

export function matchesRoomVideo(
  local: FileIdentity | null,
  host: FileIdentity | null,
) {
  return (
    !!local &&
    !!host &&
    local.fileHash === host.fileHash &&
    local.fileSize === host.fileSize
  )
}
