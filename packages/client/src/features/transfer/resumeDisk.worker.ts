// OPFS sync access is only available inside a dedicated worker. The receiver
// serializes calls and persists each checkpoint only after flush succeeds.
interface Access {
  write(bytes: Uint8Array, options: { at: number }): number
  truncate(size: number): void
  flush(): void
  close(): void
}

export type DiskCommand =
  | { open: FileSystemFileHandle; offset: number }
  | { write: Uint8Array<ArrayBuffer>; offset: number }
  | { close: true }

let access: Access | undefined
self.onmessage = async ({ data }: MessageEvent<DiskCommand>) => {
  try {
    if ('open' in data) {
      const file = data.open as FileSystemFileHandle & {
        createSyncAccessHandle(): Promise<Access>
      }
      access = await file.createSyncAccessHandle()
      if (data.offset === 0) access.write(new Uint8Array(1), { at: 0 })
      access.truncate(data.offset)
      access.flush()
    } else if ('write' in data) {
      if (
        access?.write(data.write, { at: data.offset }) !== data.write.byteLength
      )
        throw new DOMException('Short write', 'QuotaExceededError')
      access.flush()
    } else {
      access?.close()
      access = undefined
    }
    self.postMessage(null)
  } catch (error) {
    access?.close()
    access = undefined
    self.postMessage(error instanceof Error ? error.name : 'UnknownError')
  }
}
