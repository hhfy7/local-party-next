import { afterEach, describe, expect, it, vi } from 'vitest'
import { gzipSync } from 'node:zlib'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { screening } from '../../sessions/screening'
import { registerChatHandlers } from '../../socket/handlers/chatHandler'
import { registerP2PHandlers } from '../../socket/handlers/p2pHandler'
import { registerSyncHandlers } from '../../socket/handlers/syncHandler'
import { roomStore } from '../../state/roomStore'
import { resetMedia } from '../../state/media'
import { roomSnapshot } from '../../state/roomAdmission'
import { activeTransfers } from '../../state/transferState'
import {
  itemAt,
  buildMockRoom,
  buildMockUser,
  createMockSocket,
} from '../utils/testUtils'

const film = { fileName: 'film.mp4', fileSize: 8, fileHash: 'a'.repeat(64) }
const initial = { requestId: 'current', file: film, revision: 0 }
const nextFilm = { ...film, fileHash: 'b'.repeat(64) }
afterEach(() => {
  for (const transfer of activeTransfers.values()) transfer.deadline?.cancel()
  activeTransfers.clear()
  for (const id of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(id)
})

function setupRoom() {
  const host = buildMockUser({ id: 'host', clientId: 'host-client' })
  const guest = buildMockUser({
    id: 'guest',
    clientId: 'guest-client',
    alias: 'B',
  })
  const room = buildMockRoom({
    users: [host, guest],
    hostId: host.id,
    hostMemberId: host.clientId,
  })
  room.resumeTokens.set(host.clientId, {
    requestId: 'current',
    token: 'host-only',
  })
  roomStore.createRoom(room)
  const notify = vi.fn()
  const io = {
    sockets: { sockets: new Map() },
    to: () => ({ emit: notify }),
  } as unknown as Server<ClientToServerEvents, ServerToClientEvents>
  function connection(id: string) {
    const socket = createMockSocket({ id })
    const client = socket as unknown as Socket<
      ClientToServerEvents,
      ServerToClientEvents
    >
    registerSyncHandlers(io, client)
    registerChatHandlers(io, client)
    registerP2PHandlers(io, client)
    return {
      ...(Object.fromEntries(socket.on.mock.calls) as ClientToServerEvents),
      receive: socket.emit,
    }
  }
  const owner = connection(host.id)
  function offer(id: string, receiverId: string) {
    const ack = vi.fn()
    owner.send_transfer_offer(
      {
        name: film.fileName,
        size: film.fileSize,
        type: 'video/mp4',
        sha256: film.fileHash,
      },
      room.media.revision,
      [{ id, receiverId }],
      ack,
    )
    expect(ack).toHaveBeenCalledExactlyOnceWith({ success: true })
  }
  return {
    host,
    guest,
    room,
    notify,
    connection,
    owner,
    offer,
    member: connection(guest.id),
  }
}

describe('媒体协议服务端权限', () => {
  it('设备与跟随状态合计每秒最多广播五次，合并重复并在额度释放时发出最新状态', () => {
    const { room, owner, member, notify, guest } = setupRoom()
    owner.publish_file(initial, vi.fn())
    notify.mockClear()
    const revision = room.media.revision
    const ready = {
      revision,
      matched: true,
      status: 'ready',
      duration: 30,
    } as const
    member.report_file_match(ready)
    member.report_file_match(ready)
    expect(notify).toHaveBeenCalledOnce()
    for (const status of [
      'following',
      'paused',
      'following',
      'paused',
    ] as const)
      member.update_follow_state({ revision, status })
    vi.advanceTimersByTime(900)
    member.report_file_match({ revision, matched: false })
    member.update_follow_state({ revision, status: 'unmatched' })
    expect(guest.followState).toBe('unmatched')
    expect(notify).toHaveBeenCalledTimes(5)
    vi.advanceTimersByTime(100)
    expect(notify).toHaveBeenCalledTimes(6)
    expect(notify).toHaveBeenLastCalledWith(
      'user_updated',
      expect.objectContaining({ followState: 'unmatched', alias: 'B' }),
    )
    expect(notify.mock.calls.at(-1)?.[1]).not.toHaveProperty('matchedRevision')
  })
  it('合并期入房的人看到中间状态，结束时也要收到恢复原值的通知', () => {
    const { room, owner, member, notify, guest } = setupRoom()
    owner.publish_file(initial, vi.fn())
    const revision = room.media.revision
    for (const status of [
      'following',
      'paused',
      'following',
      'paused',
      'following',
      'paused',
    ] as const)
      member.update_follow_state({ revision, status })
    const snapshot = roomSnapshot(room, 'new', 'token', room.hostMemberId)
    expect(
      snapshot.success &&
        snapshot.users.find(u => u.id === guest.id)?.followState,
    ).toBe('paused')
    notify.mockClear()
    member.update_follow_state({ revision, status: 'following' })
    vi.advanceTimersByTime(1000)
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      'user_updated',
      expect.objectContaining({ id: guest.id, followState: 'following' }),
    )
  })
  it.each(['离房', '换片'])('成员状态延迟广播在%s后作废', change => {
    const { room, owner, member, notify, guest } = setupRoom()
    owner.publish_file(initial, vi.fn())
    const revision = room.media.revision
    for (const status of [
      'following',
      'paused',
      'following',
      'paused',
      'following',
      'paused',
    ] as const)
      member.update_follow_state({ revision, status })
    if (change === '离房') roomStore.removeMember(room, guest.id)
    else owner.publish_file({ ...initial, revision, file: nextFilm }, vi.fn())
    notify.mockClear()
    vi.advanceTimersByTime(1000)
    expect(notify).not.toHaveBeenCalled()
  })
  it('核对影片只向请求者发送实时快照再回执，不改变进度、消息或分享', () => {
    const { owner, member, guest, room, notify, offer } = setupRoom()
    room.resumeTokens.set(guest.clientId, {
      requestId: 'joined',
      token: 'guest-only',
    })
    owner.publish_file(initial, vi.fn())
    const { revision } = room.media
    owner.playback_command({
      revision,
      timestamp: 4,
      rate: 1,
      state: 'playing',
      kind: 'play',
    })
    offer('active', guest.id)
    member.accept_transfer('active')
    room.playbackAt = performance.now() - 3000
    const { media, messages } = structuredClone({
      media: room.media,
      messages: room.messages,
    })
    notify.mockClear()
    member.receive.mockClear()
    const ack = vi.fn(() => {
      expect(member.receive).toHaveBeenCalledExactlyOnceWith(
        'media_updated',
        expect.objectContaining({
          revision,
          source: media.source,
        }),
      )
    })
    member.request_media('joined', ack)
    expect(ack).toHaveBeenCalledExactlyOnceWith({ success: true, revision })
    expect(
      member.receive.mock.calls[0]?.[1].playback.timestamp,
    ).toBeGreaterThanOrEqual(7)
    expect(notify).not.toHaveBeenCalled()
    expect(room.media).toEqual(media)
    expect(room.messages).toEqual(messages)
    expect(activeTransfers.get('active')?.phase).toBe('active')
  })

  it('未确认、入房请求失效或使用他人请求时拒绝核对，不下发快照', () => {
    const { owner, host, member, notify } = setupRoom()
    const ack = vi.fn()
    host.awaitingReceipt = true
    owner.request_media('current', ack)
    delete host.awaitingReceipt
    owner.request_media('expired', ack)
    member.request_media('current', ack)
    expect(ack).toHaveBeenCalledTimes(3)
    for (const [result] of ack.mock.calls)
      expect(result).toMatchObject({ success: false, code: 'forbidden' })
    expect(owner.receive).not.toHaveBeenCalled()
    expect(member.receive).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('缺少回执不发布，未确认席位、旧入房请求和成员的发布均明确拒绝', () => {
    const { owner, host, member, room, notify } = setupRoom()
    const ack = vi.fn()
    // @ts-expect-error 收到不带回调的发包也不能改变房间。
    owner.publish_file(initial)
    host.awaitingReceipt = true
    owner.publish_file(initial, ack)
    delete host.awaitingReceipt
    owner.publish_file({ ...initial, requestId: 'expired' }, ack)
    member.publish_file(initial, ack)
    const denied = expect.objectContaining({
      success: false,
      code: 'forbidden',
    })
    expect(ack.mock.calls).toEqual([[denied], [denied], [denied]])
    expect(room.media.source).toBeNull()
    expect(room.media.revision).toBe(0)
    expect(notify).not.toHaveBeenCalled()
  })

  it('临时席位不能更改播放、匹配和跟随状态', () => {
    const { owner, host, member, guest, room, notify } = setupRoom()
    owner.publish_file(initial, vi.fn())
    const { revision } = room.media
    host.awaitingReceipt = true
    guest.awaitingReceipt = true
    notify.mockClear()
    owner.playback_command({
      revision,
      timestamp: 4,
      rate: 1,
      state: 'playing',
      kind: 'play',
    })
    member.report_file_match({
      revision,
      matched: true,
      status: 'ready',
      duration: 10,
    })
    member.update_follow_state({ revision, status: 'following' })
    expect(room.media.playback?.sequence).toBe(0)
    expect(guest.matchedRevision).toBeUndefined()
    expect(guest.followState).toBeUndefined()
    expect(notify).not.toHaveBeenCalled()
  })

  it('无效文件、同片改名与旧版本保留字幕、进度和直传，换片仅生效一次并在广播后确认', () => {
    const { guest, owner, member, room, offer, notify } = setupRoom()
    const ack = vi.fn()
    owner.publish_file(initial, ack)
    const { revision } = room.media
    const replacement = { ...initial, file: nextFilm, revision }
    expect(ack).toHaveBeenCalledExactlyOnceWith({
      success: true,
      changed: true,
      revision: 1,
    })
    owner.playback_command({
      kind: 'seek',
      state: 'paused',
      timestamp: 8,
      rate: 1,
      revision,
    })
    room.media.subtitle = {
      name: 'track.vtt',
      version: 'a',
      gzip: false,
      size: 1,
    }
    const original = structuredClone(room.media)
    offer('active', guest.id)
    member.accept_transfer('active')
    notify.mockClear()
    for (const file of [
      null,
      { ...film, fileSize: 0 },
      { ...film, fileHash: 'abc' },
    ]) {
      ack.mockClear()
      // @ts-expect-error 网络输入可能绕过类型检查，null 不能用来撤片。
      owner.publish_file({ ...replacement, file }, ack)
      expect(ack).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ success: false, code: 'invalid_input' }),
      )
    }
    owner.publish_file(
      { ...replacement, file: { ...film, fileName: 'renamed.mp4' } },
      ack,
    )
    expect(ack).toHaveBeenLastCalledWith({
      success: true,
      changed: false,
      revision,
    })
    owner.publish_file({ ...replacement, revision: revision - 1 }, ack)
    const stale = expect.objectContaining({
      success: false,
      code: 'invalid_media',
    })
    expect(ack).toHaveBeenLastCalledWith(stale)
    expect(notify).not.toHaveBeenCalled()
    expect(room.media).toEqual(original)
    expect(activeTransfers.get('active')?.phase).toBe('active')

    const changed = vi.fn(() => {
      expect(notify).toHaveBeenCalledWith('media_updated', room.media)
    })
    owner.publish_file(replacement, changed)
    expect(changed).toHaveBeenCalledExactlyOnceWith({
      success: true,
      changed: true,
      revision: revision + 1,
    })
    expect(activeTransfers.size).toBe(0)
    expect(room.messages.at(-1)).toMatchObject({
      state: { status: 'cancelled' },
    })
    expect(room.media).toMatchObject({
      revision: revision + 1,
      source: { kind: 'file', file: nextFilm },
      playback: { timestamp: 0, state: 'paused', sequence: 0 },
      subtitle: null,
    })
    expect(
      notify.mock.calls.filter(([name]) => name === 'media_updated'),
    ).toHaveLength(1)
    notify.mockClear()
    ack.mockClear()
    owner.publish_file(replacement, ack)
    expect(ack).toHaveBeenCalledExactlyOnceWith(stale)
    expect(notify).not.toHaveBeenCalled()
    expect(room.media.revision).toBe(revision + 1)
  })

  it('无效片长不广播就绪，成员失败不暂停，房主失败只广播一次等待', () => {
    const { guest, owner, member, room, notify } = setupRoom()
    owner.publish_file(initial, vi.fn())
    const { revision } = room.media
    notify.mockClear()
    for (const duration of [0, -1, Infinity, NaN])
      member.report_file_match({
        revision,
        matched: true,
        status: 'ready',
        duration,
      })
    expect(guest.matchedRevision).toBeUndefined()
    expect(notify).not.toHaveBeenCalled()

    const playing = {
      revision,
      timestamp: 4,
      rate: 1,
      state: 'playing',
    } as const
    owner.playback_command({ ...playing, kind: 'play' })
    notify.mockClear()
    owner.playback_command({ ...playing, kind: 'heartbeat', afterSequence: 1 })
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      'playback_updated',
      expect.objectContaining({ sequence: 2, state: 'playing' }),
    )
    notify.mockClear()
    const failure = { revision, matched: true, status: 'failed' } as const
    member.report_file_match(failure)
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      'user_updated',
      expect.objectContaining({ id: guest.id, playbackStatus: 'failed' }),
    )
    owner.report_file_match(failure)
    owner.report_file_match(failure)
    owner.playback_command({ ...playing, kind: 'heartbeat', afterSequence: 3 })
    expect(
      notify.mock.calls.filter(([event]) => event === 'playback_updated'),
    ).toEqual([
      [
        'playback_updated',
        expect.objectContaining({ sequence: 3, state: 'waiting' }),
      ],
    ])
    expect(room.messages).toMatchObject([{ type: 'system', kind: 'playback' }])
  })

  it('本地房主解码失败前结清缺报，暂停等待期间成员不缺报，重新就绪后单独等待心跳', () => {
    const { owner, member, room } = setupRoom()
    owner.publish_file(initial, vi.fn())
    const { revision } = room.media
    const ready = {
      revision,
      matched: true,
      status: 'ready',
      duration: 300,
    } as const
    for (const client of [owner, member]) client.report_file_match(ready)
    owner.playback_command({
      revision,
      timestamp: 4,
      rate: 1,
      state: 'playing',
      kind: 'play',
    })
    member.update_follow_state({ revision, status: 'following' })
    const session = screening(room)
    vi.advanceTimersByTime(8000)
    owner.report_file_match({ revision, matched: true, status: 'failed' })
    vi.advanceTimersByTime(95_000)
    session.tick(Date.now())
    expect(session.events.filter(e => e.kind === 'missing')).toMatchObject([
      { member: 'A', outcome: 'started' },
      { member: 'A', outcome: 'unknown' },
    ])
    expect(session.live(false).missing).toBe(false)
    owner.report_file_match(ready)
    vi.advanceTimersByTime(7999)
    expect(session.live(false).missing).toBe(false)
    vi.advanceTimersByTime(1)
    expect(session.live(false).members.map(m => m.stale)).toEqual([true, false])
  })

  it('只有当前版本的房主可以更新字幕，更新不算换片，拒绝请求不留消息或广播', () => {
    const { owner, member, room, notify } = setupRoom()
    owner.publish_file(initial, vi.fn())
    const { revision } = room.media
    const chunk = Buffer.from(
      'WEBVTT - 双语字幕\r\n\r\nNOTE 第一幕\r\n\r\ncue-1\r\n00:01.000 --> 00:03.000 align:start\r\n你好\r\nHello',
    )
    const subtitle = {
      name: '中文字幕.vtt',
      chunk,
      size: chunk.length,
      offset: 0,
      version: null,
      gzip: false,
    }
    const ack = vi.fn()
    owner.sync_subtitle({ revision, subtitle }, ack)
    const version = room.media.subtitle!.version
    expect(ack).toHaveBeenCalledExactlyOnceWith({ success: true, version })
    expect(JSON.stringify(notify.mock.calls)).not.toContain('WEBVTT')
    expect(room.media.subtitle).toEqual({
      name: subtitle.name,
      version,
      size: chunk.length,
      gzip: false,
    })
    notify.mockClear()
    ack.mockClear()
    member.sync_subtitle({ revision, subtitle: null }, ack)
    owner.sync_subtitle({ revision: revision - 1, subtitle: null }, ack)
    const denied = expect.objectContaining({
      success: false,
      code: 'invalid_media',
    })
    expect(ack.mock.calls).toEqual([[denied], [denied]])
    expect(room.media.subtitle?.version).toBe(version)
    expect(notify).not.toHaveBeenCalled()
    const request = { revision, version, offset: 0 }
    member.read_subtitle(request, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true, chunk })
    owner.sync_subtitle({ revision, subtitle: null }, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true, version: null })
    member.read_subtitle(request, ack)
    expect(ack).toHaveBeenLastCalledWith(denied)
    expect(room.subtitleBytes).toBeUndefined()
    expect(notify).toHaveBeenCalledWith(
      'media_updated',
      expect.objectContaining({ revision, subtitle: null }),
    )
    expect(room.messages).toMatchObject([
      { kind: 'subtitle' },
      { kind: 'subtitle', content: '房主已移除字幕' },
    ])
    expect(
      screening(room).events.filter(event => event.kind === 'media'),
    ).toHaveLength(1)
  })

  it.each([
    [
      '压缩流截断',
      gzipSync('WEBVTT\n\n00:01.000 --> 00:03.000\n字幕').subarray(0, -4),
    ],
    ['误传其他格式', gzipSync('00:01.000 --> 00:03.000\n字幕')],
    ['缺少时间轴', gzipSync('WEBVTT\n\n只有正文')],
    ['头部错误', gzipSync('WEBVTTX\n\n00:01.000 --> 00:03.000\n字幕')],
    ['只有注释', gzipSync('WEBVTT\n\nNOTE 第一幕\n旁白待补')],
    ['秒数越界', gzipSync('WEBVTT\n\n00:60.000 --> 01:02.000\n字幕')],
    [
      '注释中的箭头',
      gzipSync('WEBVTT\n\nNOTE\n00:01.000 --> 00:03.000\n未发布'),
    ],
    [
      '有一条时间倒序',
      gzipSync(
        'WEBVTT\n\n00:01.000 --> 00:03.000\n字幕\n\n00:05.000 --> 00:04.000\n尾句',
      ),
    ],
    [
      '尾句缺少对白',
      gzipSync(
        'WEBVTT\n\n00:01.000 --> 00:03.000\n字幕\n\n00:05.000 --> 00:06.000\n',
      ),
    ],
    [
      '缺少分隔空行',
      gzipSync(
        'WEBVTT\n\n00:01.000 --> 00:03.000\n字幕\n00:05.000 --> 00:06.000\n尾句',
      ),
    ],
  ] as const)('压缩字幕%s，旧字幕仍可下载，修正后只广播一次', (_, invalid) => {
    const { owner, member, room, notify } = setupRoom()
    owner.publish_file(initial, vi.fn())
    const { revision } = room.media
    const ack = vi.fn()
    const upload = (chunk: Buffer) =>
      owner.sync_subtitle(
        {
          revision,
          subtitle: {
            name: '双语.vtt',
            size: chunk.length,
            offset: 0,
            gzip: true,
            version: null,
            chunk,
          },
        },
        ack,
      )
    const original = gzipSync('WEBVTT\n\n00:01.000 --> 00:03.000\n原字幕')
    upload(original)
    const previous = room.media.subtitle!
    notify.mockClear()
    upload(invalid)
    expect(ack).toHaveBeenLastCalledWith(
      expect.objectContaining({ success: false, code: 'invalid_media' }),
    )
    member.read_subtitle(
      { revision, version: previous.version, offset: 0 },
      ack,
    )
    expect(ack).toHaveBeenLastCalledWith({ success: true, chunk: original })
    expect(notify).not.toHaveBeenCalled()
    expect(room.messages).toHaveLength(1)
    upload(gzipSync('WEBVTT\n\n00:01.000 --> 00:03.000\n修订字幕'))
    expect(room.media.subtitle?.version).not.toBe(previous.version)
    expect(
      notify.mock.calls.filter(([event]) => event === 'media_updated'),
    ).toHaveLength(1)
  })

  it('分块发布原子替换，限制读取大小并隔离版本、越界请求和离房成员', () => {
    const { owner, member, guest, room, notify, connection } = setupRoom()
    owner.publish_file(initial, vi.fn())
    const { revision } = room.media
    const session = screening(room)
    session.report(guest, {
      kind: 'player',
      sessionId: session.id,
      revision,
      seq: 1,
      playing: false,
      issue: 'playError',
    })
    const events = [...session.events]
    const ack = vi.fn()
    const bytes = Buffer.from(
      'WEBVTT\n\n00:01.000 --> 00:03.000\n' + '字'.repeat(2500),
    )
    const first = {
      name: 'a.vtt',
      size: bytes.length,
      gzip: false,
      version: null,
      offset: 0,
      chunk: bytes.subarray(0, 4096),
    }
    notify.mockClear()
    owner.sync_subtitle({ revision, subtitle: first }, ack)
    const { version } = ack.mock.lastCall![0]
    expect(room.media.subtitle).toBeNull()
    expect(notify).not.toHaveBeenCalled()
    const last = {
      ...first,
      offset: 4096,
      chunk: bytes.subarray(4096),
      version,
    }
    const denied = expect.objectContaining({
      success: false,
      code: 'invalid_media',
    })
    for (const subtitle of [
      { ...last, version: 'other' },
      { ...last, offset: 4097 },
      { ...last, chunk: bytes },
    ]) {
      owner.sync_subtitle({ revision, subtitle }, ack)
      expect(ack).toHaveBeenLastCalledWith(denied)
    }
    owner.sync_subtitle({ revision, subtitle: last }, ack)
    expect(room.media.subtitle?.version).toBe(version)
    // A duplicate final chunk must not publish twice or reset playback diagnostics.
    owner.sync_subtitle({ revision, subtitle: last }, ack)
    expect(ack).toHaveBeenLastCalledWith(denied)
    expect(
      notify.mock.calls.filter(([name]) => name === 'media_updated'),
    ).toHaveLength(1)
    expect(room.messages).toMatchObject([{ kind: 'subtitle' }])
    expect(session.events).toEqual(events)
    expect(session.live(false).members).toContainEqual(
      expect.objectContaining({ issue: 'playError' }),
    )
    expect(JSON.stringify(notify.mock.calls)).not.toContain('字字字')
    expect(room.subtitleBytes?.equals(bytes)).toBe(true)
    const request = { revision, version, offset: 0 }
    for (const delta of [
      { offset: 1 },
      { offset: -4096 },
      { offset: 8192 },
      { revision: revision - 1 },
      { version: 'other' },
    ]) {
      member.read_subtitle({ ...request, ...delta }, ack)
      expect(ack).toHaveBeenLastCalledWith(denied)
    }
    connection('stranger').read_subtitle(request, ack)
    expect(ack).toHaveBeenLastCalledWith(denied)
    member.read_subtitle(request, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true, chunk: first.chunk })
    member.read_subtitle({ ...request, offset: 4096 }, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true, chunk: last.chunk })
    owner.publish_file(
      { requestId: 'current', revision, file: nextFilm },
      vi.fn(),
    )
    expect(room.subtitleBytes).toBeUndefined()
    member.read_subtitle(request, ack)
    expect(ack).toHaveBeenLastCalledWith(denied)
  })

  it('P1-01 / P1-02 只有房主能发布，成员仅上报匹配，广播丢弃多余字段', () => {
    const { guest, room, notify, owner, member } = setupRoom()
    const unfiltered = { ...film, private: 'secret' }
    owner.publish_file({ ...initial, file: unfiltered }, vi.fn())
    expect(room.media.source).toEqual({ kind: 'file', file: film })
    const revision = room.media.revision
    const command = {
      revision,
      kind: 'play',
      timestamp: 4,
      rate: 1,
      state: 'playing',
    } as const
    member.playback_command(command)
    expect(room.media.playback?.timestamp).toBe(0)
    owner.playback_command(command)
    expect(room.media.playback?.timestamp).toBe(4)
    Object.assign(guest, {
      private: 'secret',
      fileName: 'wrong.mp4',
      fileHash: 'b'.repeat(64),
      fileSize: 55,
      videoDuration: 55,
    })
    const mismatch = {
      revision,
      matched: false,
      duration: 55,
      file: film,
    } as const
    member.report_file_match(mismatch)
    expect(notify).toHaveBeenLastCalledWith('user_updated', {
      id: guest.id,
      alias: 'B',
      clientId: guest.clientId,
      roomId: guest.roomId,
      username: guest.username,
    })
    expect(JSON.stringify(notify.mock.calls)).not.toContain('secret')
    member.report_file_match({
      revision,
      matched: true,
      status: 'ready',
      duration: 30,
    })
    expect(guest).toMatchObject({
      matchedRevision: revision,
      playbackStatus: 'ready',
    })
    member.report_file_match({ revision: revision - 1, matched: false })
    expect(guest.matchedRevision).toBe(revision)
    expect(room.media.source).toEqual({ kind: 'file', file: film })
    expect(room.media.revision).toBe(revision)
    expect(notify).toHaveBeenCalledWith(
      'playback_updated',
      expect.objectContaining({ sequence: 1 }),
    )
  })
})

describe('聊天确认和历史', () => {
  it('成员十秒十五条，重连和清聊不重置，重发只确认，受限草稿可用原 ID 再发', () => {
    const { room, member, owner, guest, connection, notify } = setupRoom()
    const ack = vi.fn()
    for (let i = 0; i < 15; i++)
      member.send_message({ id: String(i), content: '你好' }, ack)
    expect(room.messages).toHaveLength(15)
    owner.clear_chat_history()
    roomStore.removeMember(room, guest.id)
    roomStore.addMember(room, { ...guest, id: 'new' })
    const again = connection('new')
    notify.mockClear()
    again.send_message({ id: '0', content: '你好' }, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true })
    const draft = { id: 'draft', content: '再发' }
    again.send_message(
      { ...draft, recommendation: 'https://b23.tv/sample' },
      ack,
    )
    expect(ack).toHaveBeenLastCalledWith({
      success: false,
      retryAfterSeconds: 10,
    })
    vi.advanceTimersByTime(9999)
    again.send_message(draft, ack)
    expect(ack).toHaveBeenLastCalledWith({
      success: false,
      retryAfterSeconds: 1,
    })
    expect(notify).not.toHaveBeenCalled()
    owner.send_message(draft, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true })
    vi.advanceTimersByTime(1)
    again.send_message(draft, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true })
    expect(room.messages).toHaveLength(2)
  })

  it('全房十秒四十五条，重复确认不占额度，成员和房间都要有空额才可发', () => {
    const { room, member, owner, connection, notify } = setupRoom()
    for (const id of ['three', 'four'])
      roomStore.addMember(room, buildMockUser({ id }))
    const ack = vi.fn()
    for (const sender of [owner, member, connection('three')]) {
      for (let i = 0; i < 15; i++) {
        const data = { id: String(i), content: '一起看' }
        sender.send_message(data, ack)
        sender.send_message(data, ack)
      }
      vi.advanceTimersByTime(1000)
    }
    expect(notify).toHaveBeenCalledTimes(45)
    const fourth = connection('four')
    const data = { id: '1', content: '在吗' }
    fourth.send_message(data, ack)
    expect(ack).toHaveBeenLastCalledWith({
      success: false,
      retryAfterSeconds: 7,
    })
    member.send_message({ ...data, id: 'next' }, ack)
    expect(ack).toHaveBeenLastCalledWith({
      success: false,
      retryAfterSeconds: 8,
    })
    expect(room.messages).toHaveLength(45)
    vi.advanceTimersByTime(7000)
    fourth.send_message(data, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true })
    expect(room.messages).toHaveLength(46)
  })

  it('不接受带免密令牌的房间邀请，同一请求改发普通网址按文字处理', () => {
    const { member, room, notify } = setupRoom()
    const ack = vi.fn()
    const content = 'https://example.org/local-party/room/ABCDE?session=sample'
    const id = 'invite'
    member.send_message(
      { id, content: '看这里 ' + content + '#token=private' },
      ack,
    )
    expect(ack).toHaveBeenLastCalledWith({ success: false })
    expect(notify).not.toHaveBeenCalled()
    member.send_message({ id, content }, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true })
    expect(room.messages).toMatchObject([{ type: 'text', content }])
  })

  it('空白、超长和无效 ID 不占用确认记录，修正后可重发并在去空白后限长', () => {
    const { member, room, notify } = setupRoom()
    const ack = vi.fn()
    const id = 'x'.repeat(128)
    for (const message of [
      { id, content: ' \n\t ' },
      { id, content: '好'.repeat(201) },
      { id: id + 'x', content: '过长' },
      { id: 'a:b', content: '分隔符' },
    ]) {
      ack.mockClear()
      member.send_message(message, ack)
      expect(ack).toHaveBeenCalledExactlyOnceWith({ success: false })
    }
    expect(notify).not.toHaveBeenCalled()
    const content = '好'.repeat(200)
    member.send_message({ id, content: '  ' + content + '  ' }, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true })
    expect(room.messages).toMatchObject([{ type: 'text', content }])
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      'receive_message',
      room.messages[0],
    )
  })

  it('聊天单条长链接保留末尾的分 P，超限、混合及无效链接不能截成 P1', () => {
    const { member, room, notify } = setupRoom()
    const ack = vi.fn()
    const base = 'https://www.bilibili.com/video/BV1PnnK61E6r/'
    const long = base + '?from=' + 'a'.repeat(200)
    const link = long + '&p=2'
    const id = 'long-link'
    for (const content of [
      (link + '#').padEnd(2049, 'x'),
      link + ' ' + base,
      link + '&next=' + base,
      link + ' 推荐',
      long + '&p=0',
    ]) {
      member.send_message({ id, content }, ack)
      expect(ack).toHaveBeenLastCalledWith({ success: false })
    }
    expect(notify).not.toHaveBeenCalled()
    member.send_message({ id, content: (link + '#').padEnd(2048, 'x') }, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true })
    expect(room.messages).toMatchObject([{ content: base + '?p=2' }])
    expect(notify).toHaveBeenCalledOnce()
  })

  it('不同成员可用相同请求 ID，同一成员重连后重试不再广播', () => {
    const { host, guest, room, notify, owner, member, connection } = setupRoom()
    const message = { id: 'retry', content: '你好' }
    owner.send_message(message, vi.fn())
    member.send_message(message, vi.fn())
    expect(room.messages).toMatchObject([
      { memberId: host.clientId },
      { memberId: guest.clientId },
    ])
    roomStore.removeMember(room, guest.id)
    roomStore.addMember(room, { ...guest, id: 'reconnected' })
    notify.mockClear()
    const ack = vi.fn()
    connection('reconnected').send_message(message, ack)
    expect(ack).toHaveBeenCalledExactlyOnceWith({ success: true })
    expect(notify).not.toHaveBeenCalled()
  })

  it('清聊后 15 分钟内重试只确认，过期后可重新发送', () => {
    const { guest, room, notify, owner, member } = setupRoom()
    const message = { id: 'retry', content: '你好' }
    member.send_message(message, vi.fn())
    owner.clear_chat_history()
    expect(room.messages).toEqual([])
    notify.mockClear()

    const ack = vi.fn()
    vi.advanceTimersByTime(15 * 60_000 - 1)
    member.send_message(message, ack)
    vi.advanceTimersByTime(1)
    member.send_message(message, ack)
    expect(ack.mock.calls).toEqual([[{ success: true }], [{ success: true }]])
    expect(notify).not.toHaveBeenCalled()
    expect(room.messages).toEqual([])

    vi.advanceTimersByTime(1)
    member.send_message(message, ack)
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      'receive_message',
      expect.objectContaining({ memberId: guest.clientId }),
    )
    expect(room.messages).toMatchObject([
      { memberId: guest.clientId, content: '你好' },
    ])
  })

  it('消息滚出百条历史仍去重，第 2049 个确认只淘汰最早的 ID', () => {
    const { room, owner, member, notify } = setupRoom()
    const ack = vi.fn()
    const send = (id: number) =>
      (id % 2 ? member : owner).send_message(
        { id: 'msg-' + id, content: String(id) },
        ack,
      )
    // Two senders fill the receipt cache before expiry without hitting the rate limit.
    for (let i = 0; i < 2048; i++) {
      if (i && i % 30 === 0) vi.advanceTimersByTime(10_000)
      send(i)
    }
    expect(room.messages).toHaveLength(100)
    expect(itemAt(room.messages, 0).content).toBe('1948')
    notify.mockClear()
    ack.mockClear()
    send(0)
    expect(ack).toHaveBeenCalledExactlyOnceWith({ success: true })
    expect(notify).not.toHaveBeenCalled()

    send(2048)
    send(1)
    expect(notify).toHaveBeenCalledOnce()
    send(0)
    expect(notify).toHaveBeenCalledTimes(2)
    expect(room.messages.slice(-2)).toMatchObject([
      { content: '2048' },
      { content: '0' },
    ])
    expect(room.messages).toHaveLength(100)
  })

  it('仅房主可清聊，待接受和传输中的分享保留至结束', () => {
    const { room, owner, guest, member, notify, connection, offer } =
      setupRoom()
    const other = buildMockUser({ id: 'other' })
    roomStore.addMember(room, other)
    const second = connection(other.id)
    owner.publish_file(initial, vi.fn())
    owner.send_message({ id: 'hello', content: '一起看' }, vi.fn())
    offer('old', guest.id)
    member.end_transfer('old', { status: 'rejected' })
    offer('active', guest.id)
    member.accept_transfer('active')
    offer('waiting', other.id)
    notify.mockClear()
    member.clear_chat_history()
    expect(notify).not.toHaveBeenCalled()
    expect(room.messages).toHaveLength(4)

    owner.clear_chat_history()
    expect(notify).toHaveBeenCalledExactlyOnceWith('chat_cleared')
    expect(room.messages).toMatchObject([
      { transferId: 'active', state: { status: 'accepted' } },
      { transferId: 'waiting', state: { status: 'offered' } },
    ])
    member.end_transfer('active', { status: 'completed' })
    second.end_transfer('waiting', { status: 'rejected' })
    expect(room.messages).toMatchObject([
      { transferId: 'active', state: { status: 'completed' } },
      { transferId: 'waiting', state: { status: 'rejected' } },
    ])
    owner.clear_chat_history()
    expect(room.messages).toEqual([])
  })
})

describe('聊天推荐', () => {
  const short = 'https://bili2233.cn/synthetic'
  const url = 'https://www.bilibili.com/video/BV1PnnK61E6r/'
  const redirect = () =>
    new Response(null, {
      status: 302,
      headers: { location: url + '?session=private&p=2' },
    })
  const view = () =>
    Response.json({
      code: 0,
      data: {
        title: '样片',
        aid: 1,
        pic: 'https://evil.org/1.jpg',
        pages: [
          { page: 1, cid: 1, part: '开场', duration: 20 },
          { page: 2, cid: 2, part: '收尾', duration: 60 },
        ],
      },
    })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('七人同时发送长短链及不同分 P，共用一次展开和一份详情，历史只保留摘要', async () => {
    const { member, owner, room, connection, notify } = setupRoom()
    const fetch = vi.fn(async (target: string) =>
      target === short ? redirect() : view(),
    )
    vi.stubGlobal('fetch', fetch)
    const clients = [
      owner,
      member,
      ...Array.from({ length: 5 }, (_, i) => {
        const user = buildMockUser({ id: 'u' + i, clientId: 'u' + i })
        roomStore.addMember(room, user)
        return connection(user.id)
      }),
    ]
    clients.forEach((client, i) => {
      const request = {
        id: 'same',
        content: '一起看',
        recommendation: i === 0 ? url : short,
      }
      const ack = vi.fn()
      client.send_message(request, ack)
      client.send_message(request, ack)
      expect(ack).toHaveBeenCalledTimes(2)
    })
    expect(room.messages).toHaveLength(7)
    expect(room.messages[0]).toMatchObject({ state: { status: 'loading' } })
    await vi.waitFor(() =>
      expect(room.messages[6]).toMatchObject({ state: { status: 'ready' } }),
    )
    expect(room.messages[0]).toMatchObject({
      state: { video: { part: { id: 'p1', durationSeconds: 20 } } },
    })
    expect(room.messages[1]).toMatchObject({
      state: { video: { part: { id: 'p2', durationSeconds: 60 } } },
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenCalledTimes(14)
    expect(JSON.stringify(notify.mock.calls)).not.toMatch(
      /synthetic|private|candidateId|coverUrl|parts|stream|cid/,
    )
    expect(room.users[0]).not.toHaveProperty('candidate')
    expect(room.media.source).toBeNull()
  })

  it('同一场次短期复用成功结果，五分钟后重新展开和查详情', async () => {
    const { member, room } = setupRoom()
    const fetch = vi.fn(async (target: string) =>
      target === short ? redirect() : view(),
    )
    vi.stubGlobal('fetch', fetch)
    async function send(id: string) {
      member.send_message({ id, content: '', recommendation: short }, vi.fn())
      await vi.advanceTimersByTimeAsync(0)
      expect(room.messages.at(-1)).toMatchObject({ state: { status: 'ready' } })
    }
    await send('first')
    await send('repeat')
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await send('later')
    expect(fetch.mock.calls.filter(([url]) => url === short)).toHaveLength(2)
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('超时保留消息，按原目标重试，重复重试不新增消息或请求', async () => {
    const { member, room, owner } = setupRoom()
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('private', 'TimeoutError'))
      .mockResolvedValueOnce(redirect())
      .mockResolvedValueOnce(view())
    vi.stubGlobal('fetch', fetch)
    member.send_message(
      { id: 'a', content: '', recommendation: short },
      vi.fn(),
    )
    await vi.waitFor(() =>
      expect(room.messages[0]).toMatchObject({ state: { status: 'failed' } }),
    )
    const first = itemAt(room.messages, 0)
    member.retry_recommendation(first.id)
    owner.retry_recommendation(first.id)
    expect(room.messages[0]).toMatchObject({ state: { status: 'loading' } })
    await vi.waitFor(() =>
      expect(room.messages[0]).toMatchObject({
        id: first.id,
        timestamp: first.timestamp,
        state: { status: 'ready' },
      }),
    )
    expect(room.messages).toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it.each(['清聊', '淘汰', '关房后同号重建'])(
    '%s 后不再查询详情或广播旧卡',
    async reason => {
      const { member, owner, room, notify } = setupRoom()
      const pending = Promise.withResolvers<Response>()
      const fetch = vi.fn().mockReturnValueOnce(pending.promise)
      vi.stubGlobal('fetch', fetch)
      member.send_message(
        { id: 'a', content: '', recommendation: short },
        vi.fn(),
      )
      if (reason === '清聊') owner.clear_chat_history()
      else if (reason === '淘汰') {
        for (let i = 0; i < 100; i++) {
          if (i && i % 15 === 0) vi.setSystemTime(Date.now() + 10_000)
          owner.send_message({ id: String(i), content: '普通聊天' }, vi.fn())
        }
      } else {
        roomStore.deleteRoom(room.id)
        roomStore.createRoom(buildMockRoom({ id: room.id }))
      }
      notify.mockClear()
      pending.resolve(redirect())
      await vi.advanceTimersByTimeAsync(0)
      expect(fetch).toHaveBeenCalledOnce()
      expect(notify).not.toHaveBeenCalled()
    },
  )

  it.each(['ready', 'failed'] as const)(
    '清聊时详情查询还在途，同片再推荐复用查询，结果为 %s 也只能更新新卡',
    async status => {
      const { member, owner, room, notify } = setupRoom()
      const pending = Promise.withResolvers<Response>()
      const fetch = vi.fn().mockReturnValueOnce(pending.promise)
      vi.stubGlobal('fetch', fetch)
      member.send_message(
        { id: 'old', content: '之前', recommendation: url },
        vi.fn(),
      )
      const old = itemAt(room.messages, 0)
      expect(fetch).toHaveBeenCalledOnce()
      owner.clear_chat_history()
      member.send_message(
        { id: 'new', content: '之后', recommendation: url, appTitle: true },
        vi.fn(),
      )
      const current = itemAt(room.messages, 0)
      expect(current.id).not.toBe(old.id)
      notify.mockClear()
      if (status === 'ready') pending.resolve(view())
      else pending.reject(new Error('upstream unavailable'))
      await vi.advanceTimersByTimeAsync(0)
      expect(fetch).toHaveBeenCalledOnce()
      expect(room.messages).toMatchObject([
        { id: current.id, content: '之后', appTitle: true, state: { status } },
      ])
      expect(notify).toHaveBeenCalledExactlyOnceWith(
        'receive_message',
        room.messages[0],
      )
    },
  )

  it('伪造来源和房外重试无效，纯文本不查询，推荐限频不影响正常聊天', async () => {
    const { member, room, connection, notify } = setupRoom()
    const fetch = vi.fn().mockImplementation(async () => view())
    vi.stubGlobal('fetch', fetch)
    const ack = vi.fn()
    const input = {
      id: 'a',
      content: '',
      recommendation: 'https://b23.tv.evil.org/x',
    }
    member.send_message(input, ack)
    expect(ack).toHaveBeenLastCalledWith({ success: false })
    member.send_message({ id: 'a', content: short }, ack)
    expect(room.messages[0]).toMatchObject({ type: 'text', content: short })
    expect(fetch).not.toHaveBeenCalled()
    for (let i = 0; i < 9; i++)
      member.send_message(
        {
          ...input,
          id: String(i),
          recommendation: url.replace('E6r', 'E6' + i),
        },
        ack,
      )
    const last = itemAt(room.messages, 9)
    expect(last).toMatchObject({
      state: { status: 'failed', error: expect.stringContaining('频繁') },
    })
    connection('outsider').retry_recommendation(last.id)
    notify.mockClear()
    member.retry_recommendation(last.id)
    expect(notify).not.toHaveBeenCalled()
    member.send_message({ id: 'hello', content: '你好' }, ack)
    expect(room.messages.at(-1)).toMatchObject({
      type: 'text',
      content: '你好',
    })
    expect(fetch).toHaveBeenCalledTimes(8)
  })

  it('YouTube 缺少密钥仍显示 ID，无展开或平台请求', async () => {
    vi.stubEnv('YOUTUBE_API_KEY', '')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const { owner, room } = setupRoom()
    owner.send_message(
      {
        id: 'yt',
        content: '',
        recommendation: 'https://youtu.be/m1TNr-eqEyY?si=secret',
      },
      vi.fn(),
    )
    await vi.waitFor(() =>
      expect(room.messages[0]).toMatchObject({
        videoId: 'm1TNr-eqEyY',
        state: { status: 'failed', providerUnavailable: true },
      }),
    )
    expect(fetch).not.toHaveBeenCalled()
  })
})

it('同秒微调分别广播并记录原目标，延迟补偿只推进播放时钟，旧心跳不能覆盖跳转', () => {
  const { owner, room, notify } = setupRoom()
  owner.publish_file(initial, vi.fn())
  const { revision } = room.media
  notify.mockClear()
  const seek = {
    revision,
    kind: 'seek',
    state: 'playing',
    timestamp: 22.8,
    rate: 2,
    capturedAt: Date.now() - 100,
  } as const
  owner.playback_command(seek)
  owner.playback_command({ ...seek, timestamp: 22.9 })
  const heartbeat = { ...seek, kind: 'heartbeat', timestamp: 24 } as const
  owner.playback_command({ ...heartbeat, afterSequence: 1 })
  owner.playback_command({ ...heartbeat, afterSequence: 2 })
  const latest = { sequence: 2, timestamp: 22.9 }
  const broadcasts = (event: string) =>
    notify.mock.calls.filter(([name]) => name === event).map(([, data]) => data)
  expect(broadcasts('playback_updated')).toMatchObject([
    { sequence: 1, timestamp: 23, lastSeek: { sequence: 1, timestamp: 22.8 } },
    { sequence: 2, timestamp: expect.closeTo(23.1), lastSeek: latest },
    { sequence: 3, timestamp: 24.2, lastSeek: latest },
  ])
  expect(room.media.playback?.lastSeek).toEqual(latest)
  expect(room.messages).toMatchObject([
    { kind: 'playback', content: '跳转到了 00:22' },
    { kind: 'playback', content: '跳转到了 00:22' },
  ])
  expect(broadcasts('receive_message')).toEqual(room.messages)
})

it('换片后忽略旧跳转，超过新片时长的定位和聊天都以新片片尾为准', () => {
  const { owner, room, notify } = setupRoom()
  owner.publish_file(initial, vi.fn())
  const seek = {
    revision: room.media.revision,
    kind: 'seek',
    state: 'paused',
    timestamp: 80,
    rate: 1,
  } as const
  owner.publish_file(
    { ...initial, revision: seek.revision, file: nextFilm },
    vi.fn(),
  )
  const { revision } = room.media
  owner.report_file_match({
    revision,
    matched: true,
    status: 'ready',
    duration: 29.95,
  })
  notify.mockClear()
  // 无效或迟到的设备报告都不能清空新片已经确认的片长。
  owner.report_file_match({ revision: seek.revision, matched: false })
  // @ts-expect-error 网络输入可能混用跟随状态与文件就绪状态。
  owner.report_file_match({ revision, matched: true, status: 'following' })
  owner.playback_command(seek)
  expect(notify).not.toHaveBeenCalled()
  expect(room.messages).toEqual([])
  owner.playback_command({ ...seek, revision })
  expect(room.media.playback).toMatchObject({
    revision,
    timestamp: 29.95,
    lastSeek: { sequence: 1, timestamp: 29.95 },
  })
  expect(room.messages).toMatchObject([
    { kind: 'playback', content: '跳转到了 00:29' },
  ])
})

it('错误采样时间、序号、越权及旧版本播放请求不写快照、消息或广播', () => {
  const { owner, member, room, notify } = setupRoom()
  owner.publish_file(initial, vi.fn())
  const { revision, playback } = room.media
  const play = {
    revision,
    kind: 'play',
    state: 'playing',
    timestamp: 4,
    rate: 1,
  } as const
  notify.mockClear()
  member.playback_command(play)
  owner.playback_command({ ...play, revision: revision - 1 })
  for (const capturedAt of [null, '42', -1, NaN, Infinity])
    owner.playback_command({ ...play, capturedAt: capturedAt as number })
  for (const afterSequence of [-1, 0.5, 1, '0'])
    owner.playback_command({ ...play, afterSequence: afterSequence as number })
  expect(room.media.playback).toBe(playback)
  expect(room.messages).toEqual([])
  expect(notify).not.toHaveBeenCalled()
  owner.playback_command({ ...play, capturedAt: Date.now() - 2000.5 })
  expect(room.media.playback).toMatchObject({ sequence: 1, timestamp: 4 })
})

function playingOnline() {
  const fixture = setupRoom()
  const { room, guest, owner, notify } = fixture
  resetMedia(room, {
    kind: 'online',
    player: 'native',
    videoId: 'BV1B7411m7LV',
    provider: { id: 'bilibili', name: '哔哩哔哩' },
    title: '测试片',
    part: { id: '1', label: '正片', durationSeconds: 60 },
    stream: { version: 1, url: 'test' },
  })
  const { revision } = room.media
  guest.playbackStatus = 'ready'
  owner.playback_command({
    revision,
    kind: 'play',
    state: 'playing',
    rate: 1,
    timestamp: 20,
  })
  notify.mockClear()
  return { ...fixture, revision }
}

it.each([1, 2])('%s 倍速上行超窗不更新房间时钟，边界内按采集时间补偿', rate => {
  const { owner, revision, room, notify } = playingOnline()
  const base = { revision, state: 'playing', rate, timestamp: 20 } as const
  owner.playback_command({ ...base, kind: 'rate' })
  const now = vi.spyOn(Date, 'now').mockReturnValue(10000)
  try {
    const beat = (age: number) =>
      owner.playback_command({
        ...base,
        kind: 'heartbeat',
        capturedAt: 10000 - age,
        afterSequence: room.media.playback!.sequence,
      })
    const before = room.media.playback
    notify.mockClear()
    for (const age of [-101, 1001, 1500, 1501, 1800]) beat(age)
    expect(room.media.playback).toBe(before)
    expect(notify).not.toHaveBeenCalled()
    for (const age of [-100, 0, 999, 1000]) {
      beat(age)
      expect(room.media.playback?.timestamp).toBeCloseTo(
        20 + (Math.max(age, 0) * rate) / 1000,
      )
    }
    expect(notify).toHaveBeenCalledTimes(4)
  } finally {
    now.mockRestore()
  }
})

it('拖动前的上报即使只差一个序号也丢弃，拖动后允许落后一个心跳', () => {
  const { owner, member, revision, room, guest, notify } = playingOnline()
  const command = {
    revision,
    state: 'playing',
    rate: 1,
    timestamp: 38,
  } as const
  owner.playback_command({ ...command, kind: 'seek' })
  const report = {
    revision,
    status: 'following',
    detail: { kind: 'behind', seconds: 8 },
  } as const
  notify.mockClear()
  member.update_follow_state({ ...report, sequence: 1 })
  expect(notify).not.toHaveBeenCalled()
  owner.playback_command({ ...command, kind: 'heartbeat', afterSequence: 2 })
  const before = room.media.playback
  notify.mockClear()
  member.update_follow_state({ ...report, sequence: 2 })
  expect(guest.followDetail).toEqual(report.detail)
  expect(notify).toHaveBeenCalledOnce()
  expect(room.media.playback).toBe(before)
})

it('房间观测满六秒拒绝追赶续报，接收待确认状态，最新心跳后才能恢复', () => {
  const { owner, member, revision, guest, notify } = playingOnline()
  const report = {
    revision,
    status: 'following',
    sequence: 1,
    detail: { kind: 'behind', seconds: 8 },
  } as const
  vi.advanceTimersByTime(5999)
  member.update_follow_state(report)
  expect(guest.followDetail).toEqual(report.detail)
  vi.advanceTimersByTime(1)
  member.update_follow_state({
    ...report,
    detail: { kind: 'behind', seconds: 10 },
  })
  expect(notify).toHaveBeenCalledOnce()
  member.update_follow_state({ ...report, detail: { kind: 'checking' } })
  expect(guest.followDetail).toEqual({ kind: 'checking' })
  owner.playback_command({
    revision,
    kind: 'heartbeat',
    afterSequence: 1,
    timestamp: 26,
    rate: 1,
    state: 'playing',
  })
  member.update_follow_state({ ...report, sequence: 2 })
  expect(guest.followDetail).toEqual(report.detail)
})

it.each(['waiting', 'paused'] as const)(
  '成员从 %s 恢复跟随，管理页必须等新观测，不能复用旧位置',
  status => {
    const { member, room, guest, revision, owner } = playingOnline()
    const session = screening(room)
    const position = () =>
      session.live(false).members.find(m => !m.host)?.sample
    const sample = (seq: number, sequence: number, value: number) =>
      session.report(guest, {
        seq,
        sessionId: session.id,
        revision,
        kind: 'player',
        playing: true,
        issue: null,
        sample: { position: value, sequence, offset: -1 },
      })
    member.update_follow_state({ revision, status: 'following' })
    sample(1, 1, 15)
    expect(position()).toMatchObject({ position: 15 })
    member.update_follow_state({ revision, status })
    member.update_follow_state({ revision, status: 'following' })
    expect(position()).toBeUndefined()
    sample(2, 1, 20)
    expect(position()).toMatchObject({ position: 20 })
    owner.playback_command({
      revision,
      kind: 'seek',
      state: 'playing',
      rate: 1,
      timestamp: 40,
    })
    expect(position()).toBeUndefined()
    sample(3, 1, 25)
    expect(position()).toBeUndefined()
    sample(4, 2, 40)
    expect(position()).toMatchObject({ position: 40, sequence: 2 })
  },
)

it('成员等待与跟随的详情不可混用，广播只保留合法档位', () => {
  const { revision, member, guest, notify } = playingOnline()
  const base = { revision, sequence: 1, status: 'following' } as const
  member.update_follow_state({ ...base, detail: { kind: 'buffering' } })
  member.update_follow_state({
    ...base,
    status: 'waiting',
    detail: { kind: 'checking' },
  })
  for (const seconds of [0, 3, 8.5, 3602, NaN])
    member.update_follow_state({ ...base, detail: { kind: 'behind', seconds } })
  expect(notify).not.toHaveBeenCalled()
  const detail = { kind: 'behind', seconds: 3600, timestamp: 1.23 } as const
  member.update_follow_state({ ...base, detail })
  expect(guest.followDetail).toEqual({ kind: 'behind', seconds: 3600 })
  member.update_follow_state({
    ...base,
    status: 'waiting',
    detail: { kind: 'waitingForHost' },
  })
  expect(guest.followDetail).toEqual({ kind: 'waitingForHost' })
  expect(notify).toHaveBeenCalledTimes(2)
})

it('持续落后只接受本人同片的有效观测，续报不刷屏，过期显示待确认', () => {
  vi.useFakeTimers()
  try {
    const { room, guest, owner, member, notify, revision } = playingOnline()
    const report = {
      revision,
      status: 'following',
      sequence: 1,
      detail: { kind: 'behind', seconds: 10 },
    } as const
    member.update_follow_state({ ...report, revision: 0 })
    member.update_follow_state({ ...report, sequence: 2 })
    member.update_follow_state({
      ...report,
      detail: { kind: 'behind', seconds: -1 },
    })
    owner.update_follow_state(report)
    expect(notify).not.toHaveBeenCalled()
    member.update_follow_state(report)
    expect(guest.followDetail).toEqual(report.detail)
    expect(notify).toHaveBeenCalledWith(
      'user_updated',
      expect.objectContaining({ id: guest.id, followDetail: report.detail }),
    )
    vi.advanceTimersByTime(2000)
    member.update_follow_state(report)
    vi.advanceTimersByTime(5999)
    expect(notify).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1)
    expect(guest.followDetail).toEqual({ kind: 'checking' })
    member.update_follow_state(report)
    expect(guest.followDetail).toEqual({ kind: 'checking' })
    member.update_follow_state({ revision, status: 'paused' })
    expect(guest.followDetail).toBeUndefined()
    const waiting = {
      ...report,
      status: 'waiting',
      detail: { kind: 'buffering' },
    } as const
    member.update_follow_state(waiting)
    expect(guest.followDetail).toEqual(waiting.detail)
    resetMedia(room, room.media.source)
    expect(guest.followDetail).toBeUndefined()
    notify.mockClear()
    member.update_follow_state(waiting)
    vi.advanceTimersByTime(6001)
    expect(guest.followDetail).toBeUndefined()
    expect(notify).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it.each(['到期前一毫秒', '到期时先检查', '到期时心跳先到'])(
  '房主缓冲，%s时只累计可确认的等待',
  order => {
    vi.useFakeTimers()
    const expired = order !== '到期前一毫秒'
    const { owner, room } = setupRoom()
    owner.publish_file(initial, vi.fn())
    const session = screening(room)
    const beat = (state: 'waiting' | 'playing') =>
      owner.playback_command({
        revision: room.media.revision,
        kind: 'heartbeat',
        state,
        afterSequence: room.media.playback!.sequence,
        rate: 1,
        timestamp: 10,
      })
    beat('waiting')
    vi.advanceTimersByTime(2000)
    session.tick(Date.now())
    expect(session.live(false).members[0]?.issue).toBe('buffering')
    vi.advanceTimersByTime(expired ? 6000 : 5999)
    if (order === '到期时先检查') session.tick(Date.now())
    beat('playing')
    session.tick(Date.now())
    expect(session.live(false).members[0]).toMatchObject({
      stale: false,
      playing: true,
      buffers: { count: 1, ms: expired ? 0 : 7999 },
    })
    expect(
      session.events
        .filter(e => e.kind === 'buffering' || e.kind === 'missing')
        .map(e => [e.kind, e.outcome]),
    ).toEqual(
      expired
        ? [
            ['buffering', 'started'],
            ['buffering', 'unknown'],
            ['missing', 'started'],
            ['missing', 'recovered'],
          ]
        : [
            ['buffering', 'started'],
            ['buffering', 'recovered'],
          ],
    )
  },
)

it.each([
  { baseRate: 0.75, rate: 0.5 },
  { baseRate: 1, rate: 1.5 },
  { baseRate: 1.75, rate: 2 },
])(
  '长按调至 $rate 倍后松手，旧心跳不能重设临时速度，后续按 $baseRate 倍补偿',
  ({ rate, baseRate }) => {
    const { owner, room, revision, notify } = playingOnline()
    const hold = {
      revision,
      kind: 'rate',
      state: 'playing',
      rate,
      baseRate,
      timestamp: 21,
    } as const
    owner.playback_command(hold)
    expect(room.media.playback).toMatchObject(hold)
    const held = room.media.playback!.sequence
    owner.playback_command({
      revision,
      kind: 'rate',
      state: 'playing',
      rate: baseRate,
      timestamp: 23,
    })
    const released = room.media.playback
    expect(released).toMatchObject({ sequence: held + 1, rate: baseRate })
    expect(released).not.toHaveProperty('baseRate')
    notify.mockClear()
    owner.playback_command({ ...hold, kind: 'heartbeat', afterSequence: held })
    expect(room.media.playback).toBe(released)
    expect(notify).not.toHaveBeenCalled()
    const now = vi.spyOn(Date, 'now').mockReturnValue(10000)
    try {
      owner.playback_command({
        revision,
        kind: 'heartbeat',
        state: 'playing',
        afterSequence: held + 1,
        timestamp: 24,
        rate: baseRate,
        capturedAt: 9500,
      })
      expect(room.media.playback).toMatchObject({
        sequence: held + 2,
        rate: baseRate,
        timestamp: 24 + baseRate / 2,
      })
      expect(room.media.playback).not.toHaveProperty('baseRate')
      expect(notify).toHaveBeenCalledExactlyOnceWith(
        'playback_updated',
        room.media.playback,
      )
    } finally {
      now.mockRestore()
    }
  },
)
