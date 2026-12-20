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
  const handle = await open(path, 'r+')
  try {
    const padding = async (start: number, end: number) => {
      const header = Buffer.alloc(8)
      header.writeUInt32BE(end - start)
      header.write('free', 4)
      await handle.write(header, 0, 8, start)
    }
    if (size - length > 0xffff_ffff) {
      // Two legal MP4 boxes, with distinct data on both sides of the 5 GiB
      // interruption. Reading a 32-bit truncated offset must change the hash.
      const boundary = 4 * 1024 ** 3 + 1
      await padding(length, boundary)
      await padding(boundary, size)
      await handle.write('second-half-marker', boundary + 8)
      await handle.write('verified-tail-above-uint32', size - 1024)
    } else await padding(length, size)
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
