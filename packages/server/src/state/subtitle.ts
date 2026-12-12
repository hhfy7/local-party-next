import { randomUUID } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import {
  MAX_SUBTITLE_BYTES,
  SUBTITLE_CHUNK_BYTES,
  type SubtitleUpload,
} from '@local-party/shared'
import type { RoomMember, RoomState } from './RoomState'

// One unfinished upload per host connection. A replacement becomes public
// atomically, only after validation of the entire uncompressed WebVTT.
export function appendSubtitle(
  room: RoomState,
  owner: RoomMember,
  part: SubtitleUpload | null,
) {
  if (part === null) {
    delete owner.subtitleUpload
    delete room.subtitleBytes
    room.media = { ...room.media, subtitle: null }
    return { done: true, version: null }
  }
  if (!part) return
  const { name, size, gzip, offset, version, chunk } = part
  if (
    typeof name !== 'string' ||
    !name ||
    name.length > 255 ||
    typeof gzip !== 'boolean' ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_SUBTITLE_BYTES ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset >= size ||
    !Buffer.isBuffer(chunk) ||
    chunk.length !== Math.min(SUBTITLE_CHUNK_BYTES, size - offset)
  )
    return
  if (offset === 0 && version === null) {
    owner.subtitleUpload = {
      info: { name, size, gzip, version: randomUUID() },
      bytes: Buffer.alloc(size),
      offset: 0,
    }
  }
  const upload = owner.subtitleUpload
  if (
    !upload ||
    upload.offset !== offset ||
    (offset > 0 && version !== upload.info.version) ||
    upload.info.size !== size ||
    upload.info.gzip !== gzip ||
    upload.info.name !== name
  )
    return
  upload.bytes.set(chunk, offset)
  upload.offset += chunk.length
  if (upload.offset < size) return { done: false, version: upload.info.version }
  delete owner.subtitleUpload

  try {
    const bytes = gzip
      ? gunzipSync(upload.bytes, { maxOutputLength: MAX_SUBTITLE_BYTES })
      : upload.bytes
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (
      !text.startsWith('WEBVTT') ||
      !/\d{2}:\d{2}[.:]\d{3}\s+-->\s+/.test(text)
    )
      return
  } catch {
    return
  }
  room.subtitleBytes = upload.bytes
  room.media = { ...room.media, subtitle: upload.info }
  return { done: true, version: upload.info.version }
}
