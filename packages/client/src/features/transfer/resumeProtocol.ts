import { ALIGNMENT } from './resumeStore'

// Ordered data channels carry either the original raw stream, or a stream
// with absolute byte offsets. Only a fresh ready message selects a prefix.
export const HEADER_BYTES = 8

export function readOffset(message: unknown, size: number) {
  if (typeof message !== 'string' || !/^ready:(0|[1-9]\d{0,9})$/.test(message))
    return
  const offset = Number(message.slice(6))
  if (offset < size && offset % ALIGNMENT === 0) return offset
  return undefined
}

export function frame(offset: number, data: ArrayBuffer) {
  const packet = new ArrayBuffer(HEADER_BYTES + data.byteLength)
  new DataView(packet).setBigUint64(0, BigInt(offset))
  new Uint8Array(packet, HEADER_BYTES).set(new Uint8Array(data))
  return packet
}

export function payload(packet: unknown, expected: number) {
  if (!(packet instanceof ArrayBuffer) || packet.byteLength <= HEADER_BYTES)
    return
  const offset = Number(new DataView(packet).getBigUint64(0))
  if (offset !== expected) return
  return packet.slice(HEADER_BYTES)
}
