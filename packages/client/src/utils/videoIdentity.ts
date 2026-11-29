import type { FileIdentity } from '@local-party/shared/src/types'

export async function readVideoIdentity(
  file: File,
  signal: AbortSignal,
): Promise<FileIdentity> {
  const { createSHA256 } = await import('hash-wasm')
  const hash = await createSHA256()
  const chunkSize = 4 * 1024 * 1024
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    signal.throwIfAborted()
    const chunk = await file.slice(offset, offset + chunkSize).arrayBuffer()
    hash.update(new Uint8Array(chunk))
  }
  signal.throwIfAborted()
  return {
    fileName: file.name,
    fileSize: file.size,
    fileHash: hash.digest(),
  }
}

export function matchesRoomVideo(
  local: FileIdentity | null,
  host: FileIdentity | null,
) {
  return !host || local?.fileHash === host.fileHash
}
