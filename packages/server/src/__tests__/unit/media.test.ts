import { describe, expect, it, vi } from 'vitest'
import { canPlay, isMatched } from '@local-party/shared'
import { leaveRoom } from '../../state/roomMembership'
import { itemAt, createMockSocket, createMockServer } from '../utils/testUtils'
import {
  resetMedia,
  updateDevice,
  recordPlayback,
  snapshotMedia,
} from '../../state/media'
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
  it('跳转目标不随播放、心跳和延迟补偿前进，换片后清空', () => {
    const room = buildMockRoom()
    resetMedia(room, { kind: 'file', file })
    const command = {
      revision: room.media.revision,
      state: 'playing' as const,
      timestamp: 34,
      rate: 1,
    }
    const seek = recordPlayback(room, {
      ...command,
      kind: 'seek',
      capturedAt: Date.now() - 500,
    })
    expect(seek?.timestamp).toBeGreaterThan(34)
    expect(
      recordPlayback(room, {
        ...command,
        timestamp: 39,
        kind: 'heartbeat',
        afterSequence: 1,
      }),
    ).toMatchObject({ sequence: 2, lastSeek: { sequence: 1, timestamp: 34 } })
    expect(snapshotMedia(room).playback?.lastSeek).toEqual({
      sequence: 1,
      timestamp: 34,
    })
    expect(
      recordPlayback(room, { ...command, timestamp: 3, kind: 'seek' }),
    ).toMatchObject({
      sequence: 3,
      lastSeek: { sequence: 3, timestamp: 3 },
    })
    resetMedia(room, { kind: 'file', file })
    expect(room.media.playback?.lastSeek).toBeNull()
  })
  it('换片增加版本，清除字幕，旧版本的播放命令不能改变新片', () => {
    const room = buildMockRoom()
    resetMedia(room, { kind: 'file', file })
    const revision = room.media.revision
    room.media.subtitle = {
      name: 'film.vtt',
      version: 'one',
      size: 6,
      gzip: false,
    }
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
    const user = buildMockUser({ id: 'host' })
    const room = buildMockRoom({ users: [user], hostId: user.id })
    resetMedia(room, { kind: 'file', file })
    itemAt(room.users, 0).videoDuration = 15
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
  it('房主跳转超过片长时，播放进度和成员暂停画面都停在片尾', () => {
    const host = buildMockUser({ id: 'host' })
    const room = buildMockRoom({ hostId: host.id, users: [host] })
    resetMedia(room, { kind: 'file', file })
    const { revision } = room.media
    updateDevice(room, host, {
      revision,
      matched: true,
      status: 'ready',
      duration: 10,
    })
    expect(
      recordPlayback(room, {
        revision,
        kind: 'seek',
        state: 'playing',
        timestamp: 40,
        rate: 1,
      }),
    ).toMatchObject({ timestamp: 10, lastSeek: { timestamp: 10 } })
  })
  it('房主在片尾附近解码失败，等待进度不越过片尾，暂停成员仍能取到原跳转位置', () => {
    const host = buildMockUser({ id: 'host' })
    const room = buildMockRoom({ hostId: host.id, users: [host] })
    resetMedia(room, { kind: 'file', file })
    const { revision } = room.media
    updateDevice(room, host, {
      revision,
      matched: true,
      status: 'ready',
      duration: 30,
    })
    recordPlayback(room, {
      revision,
      kind: 'seek',
      state: 'playing',
      rate: 2,
      timestamp: 29.9,
    })
    room.playbackAt = performance.now() - 500
    const failure = { revision, matched: true, status: 'failed' } as const
    const frozen = updateDevice(room, host, failure)
    expect(frozen).toMatchObject({
      kind: 'waiting',
      state: 'waiting',
      sequence: 2,
      timestamp: 30,
      lastSeek: { sequence: 1, timestamp: 29.9 },
    })
    expect(host).not.toHaveProperty('videoDuration')
    expect(updateDevice(room, host, failure)).toBeNull()
    expect(snapshotMedia(room).playback).toEqual(frozen)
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
        username: '房主',
        alias: 'A',
        content: String(i),
      })
    expect(room.messages).toHaveLength(100)
    expect(itemAt(room.messages, 0).content).toBe('10')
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

it('P1-10 只补偿播放中的有效采样，忽略迟到心跳和上行私有字段', () => {
  const room = buildMockRoom()
  resetMedia(room, { kind: 'file', file })
  const now = vi.spyOn(Date, 'now').mockReturnValue(10_000)
  try {
    const command = {
      revision: room.media.revision,
      kind: 'play' as const,
      state: 'playing' as const,
      rate: 2,
      timestamp: 3,
      capturedAt: 9850,
      secret: '敏感字段',
    }
    const first = recordPlayback(room, command)
    expect(first?.timestamp).toBeCloseTo(3.3)
    expect(first).not.toHaveProperty('secret')
    expect(first).not.toHaveProperty('capturedAt')
    const heartbeat = {
      ...command,
      kind: 'heartbeat' as const,
      afterSequence: 1,
    }
    expect(recordPlayback(room, heartbeat)?.sequence).toBe(2)
    for (const state of ['paused', 'waiting', 'ended'] as const)
      expect(recordPlayback(room, { ...command, state })?.timestamp).toBe(3)
    expect(recordPlayback(room, heartbeat)).toBeNull()
    expect(
      recordPlayback(room, { ...command, capturedAt: 9_000 })?.timestamp,
    ).toBe(5)
    for (const capturedAt of [8_999, 10_000, 10_001, NaN])
      expect(recordPlayback(room, { ...command, capturedAt })?.timestamp).toBe(
        3,
      )
  } finally {
    now.mockRestore()
  }
})

it('P1-08 同片不保证可播，临时暂停仍匹配；仅房主失败冻结进度，后续心跳不能解冻', () => {
  const host = buildMockUser({ id: 'a' })
  const guest = buildMockUser({ id: 'b' })
  const room = buildMockRoom({ hostId: host.id, users: [host, guest] })
  resetMedia(room, { kind: 'file', file })
  const revision = room.media.revision
  const ready = {
    matched: true,
    revision,
    status: 'ready',
    duration: 30,
  } as const
  const failed = { matched: true, revision, status: 'failed' } as const
  const command = {
    revision,
    kind: 'play',
    state: 'playing',
    timestamp: 3,
    rate: 2,
  } as const
  updateDevice(room, host, ready)
  updateDevice(room, guest, { matched: true, revision, status: 'loading' })
  expect(canPlay(guest, room.media)).toBe(false)
  guest.followState = 'paused'
  updateDevice(room, guest, ready)
  expect(canPlay(guest, room.media)).toBe(true)
  recordPlayback(room, command)
  expect(updateDevice(room, guest, failed)).toBeNull()
  expect(isMatched(guest, room.media)).toBe(true)
  expect(guest.followState).toBe('paused')
  expect(room.media.playback?.state).toBe('playing')
  expect(updateDevice(room, host, failed)?.state).toBe('waiting')
  const frozen = snapshotMedia(room)
  if (!frozen.playback) throw new Error('缺少冻结的播放状态')
  expect(
    recordPlayback(room, {
      ...command,
      kind: 'heartbeat',
      afterSequence: frozen.playback.sequence,
    }),
  ).toBeNull()
  expect(snapshotMedia(room)).toEqual(frozen)
  updateDevice(room, host, ready)
  expect(recordPlayback(room, command)?.state).toBe('playing')
})

it.each([true, false])('P1-08 移交跳过解码失败者，健康候选存在=%s', healthy => {
  vi.useFakeTimers()
  const room = buildMockRoom({
    hostId: 'a',
    users: ['a', 'b', 'c'].map(id => buildMockUser({ id })),
  })
  try {
    roomStore.createRoom(room)
    resetMedia(room, { kind: 'file', file })
    const revision = room.media.revision
    room.media.subtitle = {
      name: 'old.vtt',
      version: 'one',
      size: 6,
      gzip: false,
    }
    updateDevice(room, itemAt(room.users, 1), {
      matched: true,
      revision,
      status: 'failed',
    })
    if (healthy)
      updateDevice(room, itemAt(room.users, 2), {
        matched: true,
        revision,
        status: 'ready',
        duration: 30,
      })
    recordPlayback(room, {
      revision,
      kind: 'seek',
      state: 'playing',
      timestamp: 6,
      rate: 1,
    })
    recordPlayback(room, {
      revision,
      kind: 'pause',
      state: 'paused',
      timestamp: 8,
      rate: 1,
    })
    expect(room.media.playback?.lastSeek).toEqual({ sequence: 1, timestamp: 6 })
    leaveRoom(
      createMockServer() as unknown as Parameters<typeof leaveRoom>[0],
      createMockSocket({ id: 'a' }) as unknown as Parameters<
        typeof leaveRoom
      >[1],
      'leave',
    )
    vi.advanceTimersByTime(1)
    expect(room.hostId).toBe(healthy ? 'c' : 'b')
    expect(room.media.revision).toBe(revision + 1)
    if (healthy) {
      expect(room.media.source).toEqual({ kind: 'file', file })
      expect(room.media.subtitle?.name).toBe('old.vtt')
      expect(room.media.playback).toMatchObject({
        revision: revision + 1,
        timestamp: 8,
        state: 'paused',
        sequence: 0,
        lastSeek: null,
      })
      expect(canPlay(itemAt(room.users, 1), room.media)).toBe(true)
    } else expect(room.media.source).toBeNull()
  } finally {
    roomStore.deleteRoom(room.id)
    vi.useRealTimers()
  }
})

it('哔哩哔哩上行迟到只拒绝普通播放心跳，后续控制和恢复信号照常生效', () => {
  const room = buildMockRoom()
  resetMedia(room, {
    kind: 'online',
    player: 'native',
    provider: { id: 'bilibili', name: '哔哩哔哩' },
    videoId: 'BV1B7411m7LV',
    title: '影片',
    part: { id: '1', label: '正片', durationSeconds: 60 },
    stream: { url: 'video', version: 1 },
  })
  const now = vi.spyOn(Date, 'now').mockReturnValue(10000)
  try {
    const play = {
      revision: room.media.revision,
      kind: 'play' as const,
      state: 'playing' as const,
      rate: 2,
      timestamp: 3,
    }
    recordPlayback(room, play)
    const beat = { ...play, kind: 'heartbeat' as const, afterSequence: 1 }
    for (const capturedAt of [8999, 8200, 12000])
      expect(recordPlayback(room, { ...beat, capturedAt })).toBeNull()
    expect(recordPlayback(room, { ...beat, capturedAt: 9000 })).toMatchObject({
      sequence: 2,
      timestamp: 5,
    })
    expect(
      recordPlayback(room, { ...play, kind: 'seek', capturedAt: 8200 })?.kind,
    ).toBe('seek')
    recordPlayback(room, { ...play, kind: 'waiting', state: 'waiting' })
    expect(
      recordPlayback(room, { ...beat, afterSequence: 4, capturedAt: 8200 })
        ?.state,
    ).toBe('playing')
  } finally {
    now.mockRestore()
  }
})
