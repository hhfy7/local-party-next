import type { DiskCommand } from './resumeDisk.worker'

export async function openDisk(
  handle: FileSystemFileHandle,
  offset: number,
  expiresAt?: number,
) {
  const worker = new Worker(
    new URL('./resumeDisk.worker.ts', import.meta.url),
    { type: 'module' },
  )
  let closed = false
  const send = (command: DiskCommand) =>
    new Promise<void>((resolve, reject) => {
      worker.onerror = () => reject(new Error('无法写入浏览器暂存'))
      worker.onmessage = ({ data }: MessageEvent<string | null>) => {
        if (data) reject(new DOMException('无法写入浏览器暂存', data))
        else resolve()
      }
      worker.postMessage(
        command,
        'write' in command ? [command.write.buffer] : [],
      )
    }).catch(error => {
      worker.terminate()
      closed = true
      throw error
    })
  await send({ open: handle, offset, expiresAt })
  return {
    write: (write: Uint8Array<ArrayBuffer>, offset: number) =>
      send({ write, offset }),
    async close() {
      if (closed) return
      await send({ close: true })
      closed = true
      worker.terminate()
    },
  }
}
