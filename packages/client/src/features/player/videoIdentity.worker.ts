import { createSHA256 } from 'hash-wasm'
import type { FileIdentity } from '@local-party/shared'

self.onmessage = async (event: MessageEvent<File>) => {
  try {
    const file = event.data
    const hash = await createSHA256()
    const chunkSize = 4 * 1024 * 1024
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      const bytes = await file.slice(offset, offset + chunkSize).arrayBuffer()
      hash.update(new Uint8Array(bytes))
      if (
        (offset + bytes.byteLength) % (chunkSize * 8) === 0 ||
        offset + bytes.byteLength === file.size
      )
        self.postMessage({ bytes: offset + bytes.byteLength })
    }
    const identity: FileIdentity = {
      fileName: file.name,
      fileSize: file.size,
      fileHash: hash.digest(),
    }
    self.postMessage({ identity })
  } catch {
    self.postMessage({ error: '无法读取视频文件' })
  }
}
