import { isReady, mediaReadiness } from '@local-party/shared'
import { describe, expect, it, vi } from 'vitest'
import { resetMedia, recordPlayback, snapshotMedia } from '../../state/media'
import { buildMockRoom, buildMockUser } from '../utils/testUtils'
import { roomStore } from '../../state/roomStore'
import { appendMessage } from '../../state/chat'
import type { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'

const file = { fileName: 'film.mp4', fileSize: 10, fileHash: 'a'.repeat(64) }

describe('房间领域状态', () => {
  it('房主短暂掉线时按房间影片核对成员状态，文件同名不代表已匹配', () => {
    const guest = buildMockUser({ ...file, id: 'guest' })
    const room = buildMockRoom({ hostId: 'offline', users: [guest] })
    expect(mediaReadiness(guest, room.media)).toBe('idle')
    resetMedia(room, { kind: 'file', file })
    expect(isReady(guest, room.media)).toBe(true)
    guest.fileSize = file.fileSize + 1
    expect(mediaReadiness(guest, room.media)).toBe('unmatched')
    expect(isReady(guest, room.media)).toBe(false)
  })
  it('换片增加版本，清除字幕，旧版本的播放命令不能改变新片', () => {
    const room = buildMockRoom()
    resetMedia(room, { kind: 'file', file })
    const revision = room.media.revision
    room.media.subtitle = { name: 'film.vtt', content: 'WEBVTT' }
    expect(
      recordPlayback(room, {
        revision,
        kind: 'play',
        rate: 1,
        state: 'playing',
        timestamp: 5,
      })?.sequence,
    ).toBe(1)
    expect(
      recordPlayback(room, {
        revision,
        kind: 'seek',
        rate: 1,
        state: 'paused',
        timestamp: 20,
      })?.sequence,
    ).toBe(2)
    resetMedia(room, {
      kind: 'file',
      file: { ...file, fileHash: 'b'.repeat(64) },
    })
    expect(room.media.subtitle).toBeNull()
    expect(room.media.playback).toMatchObject({
      revision: revision + 1,
      timestamp: 0,
      sequence: 0,
      rate: 1,
      state: 'paused',
    })
    expect(
      recordPlayback(room, {
        revision,
        kind: 'play',
        timestamp: 8,
        rate: 1,
        state: 'playing',
      }),
    ).toBeNull()
  })
  it('播放快照按单调时钟前进，但不超出视频长度', () => {
    const user = buildMockUser({ id: 'host', videoDuration: 15 })
    const room = buildMockRoom({ users: [user], hostId: user.id })
    resetMedia(room, { kind: 'file', file })
    recordPlayback(room, {
      revision: room.media.revision,
      kind: 'play',
      timestamp: 14,
      rate: 1,
      state: 'playing',
    })
    room.playbackAt = performance.now() - 10_000
    expect(snapshotMedia(room).playback?.timestamp).toBe(15)
  })
  it('消息统一限制 100 条且 ID 唯一', () => {
    const room = buildMockRoom()
    const emit = vi.fn(),
      io = { to: () => ({ emit }) } as unknown as Server<
        ClientToServerEvents,
        ServerToClientEvents
      >
    for (let i = 0; i < 110; i++)
      appendMessage(io, room, {
        type: 'system',
        kind: 'host',
        content: String(i),
      })
    expect(room.messages).toHaveLength(100)
    expect(room.messages[0].content).toBe('10')
    expect(new Set(room.messages.map(m => m.id)).size).toBe(100)
    expect(emit).toHaveBeenCalledTimes(110)
  })
  it('房间索引随成员加入、断开和清理更新', () => {
    const room = buildMockRoom({ id: 'audit-room' })
    const member = buildMockUser({ roomId: room.id })
    roomStore.createRoom(room)
    roomStore.addMember(room, member)
    expect(roomStore.findRoomByUserSocketId(member.id)).toBe(room)
    roomStore.removeMember(room, member.id)
    expect(roomStore.findRoomByUserSocketId(member.id)).toBeUndefined()
    roomStore.addMember(room, member)
    roomStore.deleteRoom(room.id)
    expect(roomStore.findRoomByUserSocketId(member.id)).toBeUndefined()
  })
})

it.each([1, 1.25, 1.75, 2])('按基础倍速 %s 外推且缓冲不外推', rate => {
  const room = buildMockRoom()
  resetMedia(room, { kind: 'file', file })
  recordPlayback(room, {
    revision: room.media.revision,
    kind: 'play',
    state: 'playing',
    timestamp: 10,
    rate,
  })
  room.playbackAt = performance.now() - 2000
  expect(snapshotMedia(room).playback?.timestamp).toBeCloseTo(10 + 2 * rate, 1)
  recordPlayback(room, {
    revision: room.media.revision,
    kind: 'waiting',
    state: 'waiting',
    timestamp: 20,
    rate,
  })
  room.playbackAt = performance.now() - 5000
  expect(snapshotMedia(room).playback?.timestamp).toBe(20)
})
