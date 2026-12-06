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
  it('换片增加版本，清除字幕，旧版本的播放命令不能改变新片', () => {
    const room = buildMockRoom()
    resetMedia(room, file)
    const revision = room.media.revision
    room.media.subtitle = { name: 'film.vtt', content: 'WEBVTT' }
    expect(
      recordPlayback(room, {
        revision,
        kind: 'play',
        paused: false,
        timestamp: 5,
      })?.sequence,
    ).toBe(1)
    expect(
      recordPlayback(room, {
        revision,
        kind: 'seek',
        paused: true,
        timestamp: 20,
      })?.sequence,
    ).toBe(2)
    resetMedia(room, { ...file, fileHash: 'b'.repeat(64) })
    expect(room.media.subtitle).toBeNull()
    expect(room.media.playback).toMatchObject({
      revision: revision + 1,
      timestamp: 0,
      sequence: 0,
      paused: true,
    })
    expect(
      recordPlayback(room, {
        revision,
        kind: 'play',
        timestamp: 8,
        paused: false,
      }),
    ).toBeNull()
  })
  it('播放快照按单调时钟前进，但不超出视频长度', () => {
    const user = buildMockUser({ id: 'host', videoDuration: 15 })
    const room = buildMockRoom({ users: [user], hostId: user.id })
    resetMedia(room, file)
    recordPlayback(room, {
      revision: room.media.revision,
      kind: 'play',
      timestamp: 14,
      paused: false,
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
