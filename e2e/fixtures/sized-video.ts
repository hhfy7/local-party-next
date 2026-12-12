import { mkdtemp, copyFile, open, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const testVideo = fileURLToPath(
  new URL('../test-assets/small-video.mp4', import.meta.url),
)

export async function sizedVideo(mib: number, extraBytes = 0) {
  const directory = await mkdtemp(join(tmpdir(), 'local-party-video-'))
  const path = join(directory, `${mib}MiB.mp4`)
  const size = mib * 1024 ** 2 + extraBytes
  await copyFile(testVideo, path)
  const length = (await stat(path)).size
  const header = Buffer.alloc(8)
  header.writeUInt32BE(size - length)
  header.write('free', 4)
  const handle = await open(path, 'r+')
  try {
    await handle.write(header, 0, 8, length)
    await handle.truncate(size)
  } finally {
    await handle.close()
  }
  return {
    path,
    size,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  }
}
