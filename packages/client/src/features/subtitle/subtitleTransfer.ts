import {
  MAX_SUBTITLE_BYTES,
  SUBTITLE_CHUNK_BYTES,
  type Reply,
  type Subtitle,
  type SubtitleInfo,
  type SubtitleUpload,
} from '@local-party/shared'
import type { AppState } from '@/stores/useAppStore'
import { SubtitleError } from '@local-party/shared/subtitle'

type Connection = NonNullable<AppState['socket']>

async function encode(content: string) {
  const plain = new TextEncoder().encode(content)
  if (
    plain.length > SUBTITLE_CHUNK_BYTES &&
    typeof CompressionStream !== 'undefined'
  ) {
    const stream = new Response(plain).body!.pipeThrough(
      new CompressionStream('gzip'),
    )
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
    if (bytes.length < plain.length) return { bytes, gzip: true }
  }
  return { bytes: plain, gzip: false }
}

// One bounded packet per round trip leaves room for playback commands,
// including on a slow host uplink and on polling transports.
export async function uploadSubtitle(
  socket: Connection,
  revision: number,
  track: Subtitle | null,
  current: () => boolean,
) {
  const send = (
    subtitle: SubtitleUpload | null,
  ): Promise<Reply<{ version: string | null }>> =>
    socket.timeout(10_000).emitWithAck('sync_subtitle', { revision, subtitle })
  if (!track) {
    const reply = await send(null)
    if (!reply.success) throw new SubtitleError(reply.error)
    return null
  }
  const { bytes, gzip } = await encode(track.content)
  let version: string | null = null
  const size = bytes.length
  for (let offset = 0; offset < size; offset += SUBTITLE_CHUNK_BYTES) {
    if (!current() || !socket.connected) return
    const reply = await send({
      name: track.name,
      size,
      gzip,
      version,
      offset,
      chunk: bytes.subarray(offset, offset + SUBTITLE_CHUNK_BYTES),
    })
    if (!reply.success) throw new SubtitleError(reply.error)
    version = reply.version
  }
  return version
}

export async function downloadSubtitle(
  socket: Connection,
  revision: number,
  info: SubtitleInfo,
  signal: AbortSignal,
): Promise<Subtitle> {
  if (info.size <= 0 || info.size > MAX_SUBTITLE_BYTES)
    throw new Error('Invalid subtitle size')
  const bytes = new Uint8Array(info.size)
  for (let offset = 0; offset < info.size; offset += SUBTITLE_CHUNK_BYTES) {
    signal.throwIfAborted()
    if (!socket.connected) throw new Error('Offline')
    const reply = await socket.timeout(10_000).emitWithAck('read_subtitle', {
      revision,
      version: info.version,
      offset,
    })
    if (
      !reply.success ||
      reply.chunk.byteLength !==
        Math.min(SUBTITLE_CHUNK_BYTES, info.size - offset)
    )
      throw new Error('Invalid subtitle chunk')
    bytes.set(new Uint8Array(reply.chunk), offset)
  }
  signal.throwIfAborted()
  const content = info.gzip
    ? await new Response(
        new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip')),
      ).text()
    : new TextDecoder().decode(bytes)
  return { name: info.name, content }
}
