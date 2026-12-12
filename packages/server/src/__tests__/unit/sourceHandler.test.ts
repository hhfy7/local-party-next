import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  Reply,
  VideoCandidate,
} from '@local-party/shared'
import { mediaReadiness } from '@local-party/shared'
import { parseVideoLink } from '@local-party/shared/videoLinks'
import { PlatformWindow } from '../../admin/sourceQuality'
import { screening } from '../../admin/screening'
import { identifyVideo } from '../../sources/registry'
import { registerSourceHandlers } from '../../socket/handlers/sourceHandler'
import { registerSyncHandlers } from '../../socket/handlers/syncHandler'
import { registerP2PHandlers } from '../../socket/handlers/p2pHandler'
import { resetMedia } from '../../state/media'
import { roomStore } from '../../state/roomStore'
import { buildMockRoom, buildMockUser } from '../utils/testUtils'

const id = 'BV1PnnK61E6r'
const link = 'https://www.bilibili.com/video/' + id
const shareLink = link + '/?spm_id_from=333.1007.0.0&vd_source=example'
const view = {
  title: '短片',
  aid: 98647868,
  pages: [
    { page: 1, cid: 123, part: '开场', duration: 45 },
    { page: 2, cid: 456, part: '结束', duration: 21 },
  ],
}
const stream = {
  format: 'mp4',
  durl: [{ url: 'https://test.bilivideo.com/video.mp4' }],
}
const json = (data: unknown) => Response.json({ code: 0, data })
const film = { fileName: 'local.mp4', fileSize: 10, fileHash: 'a'.repeat(64) }

function setup() {
  const host = buildMockUser({ id: 'host', ...film })
  const guest = buildMockUser({ id: 'guest' })
  const room = buildMockRoom({ hostId: host.id, users: [host, guest] })
  resetMedia(room, { kind: 'file', file: film })
  roomStore.createRoom(room)
  const emit = vi.fn()
  const io = { to: () => ({ emit }) } as unknown as Server<
    ClientToServerEvents,
    ServerToClientEvents
  >
  const client = (socketId: string) => {
    const events = new Map<string, (...args: unknown[]) => void>()
    const socket = {
      id: socketId,
      on: events.set.bind(events),
    } as unknown as Socket<ClientToServerEvents, ServerToClientEvents>
    registerSourceHandlers(io, socket)
    registerSyncHandlers(io, socket)
    registerP2PHandlers(io, socket)
    const send = (event: keyof ClientToServerEvents, ...args: unknown[]) =>
      events.get(event)!(...args)
    return {
      send,
      request: <T extends object = Record<never, never>>(
        event: keyof ClientToServerEvents,
        ...args: unknown[]
      ) => new Promise<Reply<T>>(resolve => send(event, ...args, resolve)),
    }
  }
  const owner = client(host.id)
  const member = client(guest.id)
  const fetch = vi.fn(async (url: string) =>
    json(url.includes('web-interface') ? view : stream),
  )
  vi.stubGlobal('fetch', fetch)
  const identify = async () => {
    const result = await owner.request<{ candidate: VideoCandidate }>(
      'identify_video',
      shareLink,
    )
    if (!result.success) throw new Error(result.error)
    expect(result.candidate).toEqual({
      candidateId: expect.any(String),
      provider: { id: 'bilibili', name: '哔哩哔哩' },
      title: '短片',
      partLabel: '分 P',
      selectedPartId: 'p1',
      parts: [
        { id: 'p1', label: 'P1 · 开场', durationSeconds: 45 },
        { id: 'p2', label: 'P2 · 结束', durationSeconds: 21 },
      ],
    })
    return {
      candidateId: result.candidate.candidateId,
      partId: 'p2',
      revision: room.media.revision,
    }
  }
  return { room, host, guest, owner, member, fetch, emit, identify }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  for (const id of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(id)
})

describe('哔哩哔哩输入边界', () => {
  it.each([
    [
      'http://i0.hdslb.com/archive/cover.jpg',
      'https://i0.hdslb.com/archive/cover.jpg',
    ],
    ['https://i1.hdslb.com/a.jpg', 'https://i1.hdslb.com/a.jpg'],
    ['https://i0.hdslb.com.example.org/a.jpg', undefined],
    ['https://user@i0.hdslb.com/a.jpg', undefined],
    ['https://i0.hdslb.com:8080/a.jpg', undefined],
    ['data:text/plain,bad', undefined],
  ])(
    '预览封面只使用可信 HTTPS 图片，忽略不可用地址 %s',
    async (pic, expected) => {
      const { fetch, owner, room } = setup()
      fetch.mockResolvedValueOnce(json({ ...view, pic }))
      const reply = await owner.request<{ candidate: VideoCandidate }>(
        'identify_video',
        link,
      )
      if (!reply.success) throw new Error(reply.error)
      expect(reply.candidate.coverUrl).toBe(expected)
      expect(
        await owner.request('select_video', {
          candidateId: reply.candidate.candidateId,
          partId: 'p1',
          revision: room.media.revision,
        }),
      ).toEqual({ success: true })
      expect(room.media.source).not.toHaveProperty('coverUrl')
    },
  )

  it.each([shareLink, link + '/', link])('从 %s 识别同一影片', async input => {
    setup()
    expect(await identifyVideo(input)).toMatchObject({
      provider: { id: 'bilibili' },
      videoId: id,
      selectedPartId: 'p1',
    })
  })
  it('客户端与服务端共用链接规则，保留第一个分 P，清除分享参数和片段', async () => {
    setup()
    const url = 'https://m.bilibili.com/video/' + id + '/'
    const parsed = parseVideoLink(
      ' ' + url + '?x=1&p=2&p=1&vd_source=example#t=1 ',
    )
    if (!parsed.success) throw new Error(parsed.error)
    expect(parsed.url.href).toBe(url + '?p=2')
    expect(await identifyVideo(parsed.url.href)).toMatchObject({
      videoId: id,
      selectedPartId: 'p2',
    })
  })
  it.each([
    id,
    'https://www.bilibili.com/video/BV123',
    'https://b23.tv/abc',
    'https://bilibili.com.evil.org/video/' + id,
    'https://evil.org@www.bilibili.com/video/' + id,
    'https://www.bilibili.com/video/' + id + '?p=-2',
    'file:///video/' + id,
    'https://bilibili.com/video/' + id + '?p=1.5',
    'https://www.bilibili.com:8080/video/' + id,
    link + '?p=',
  ])('拒绝 %s，不访问平台', async input => {
    const { owner, fetch } = setup()
    expect(await owner.request('identify_video', input)).toMatchObject({
      success: false,
    })
    expect(fetch).not.toHaveBeenCalled()
  })
  it('不信任绕过客户端提交的非字符串和超长输入', async () => {
    const { owner, fetch } = setup()
    for (const input of [undefined, {}, link + '?x=' + 'a'.repeat(2048)]) {
      expect(await owner.request('identify_video', input)).toMatchObject({
        code: 'invalid_input',
      })
    }
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('在线选片权限与版本', () => {
  it('识别和解析失败不打断原片，候选只给当前房主并在五分钟后过期', async () => {
    vi.useFakeTimers()
    const { owner, member, room, fetch, emit, identify } = setup()
    expect(await member.request('identify_video', link)).toMatchObject({
      code: 'forbidden',
    })
    expect(fetch).not.toHaveBeenCalled()
    const choice = await identify()
    expect(emit).not.toHaveBeenCalled()
    expect(await member.request('select_video', choice)).toMatchObject({
      code: 'forbidden',
    })
    expect(
      await owner.request('select_video', { ...choice, partId: 'p3' }),
    ).toMatchObject({ code: 'part_missing' })
    for (const bad of [
      { format: 'dash' },
      { ...stream, durl: [...stream.durl, ...stream.durl] },
      { ...stream, durl: [{ url: 'http://test.bilivideo.com/file.mp4' }] },
      { ...stream, durl: [{ url: 'https://evil.example/video.mp4' }] },
    ]) {
      fetch.mockResolvedValueOnce(json(bad))
      expect(await owner.request('select_video', choice)).toMatchObject({
        code: 'unsupported_source',
      })
    }
    vi.advanceTimersByTime(300_000)
    expect(await owner.request('select_video', choice)).toMatchObject({
      code: 'invalid_media',
    })
    expect(room.media.source).toEqual({ kind: 'file', file: film })
    expect(emit).not.toHaveBeenCalled()
  })
  it('接受平台返回的单段 mp4720 视频', async () => {
    const { owner, fetch, identify } = setup()
    const choice = await identify()
    fetch.mockResolvedValueOnce(json({ ...stream, format: 'mp4720' }))
    expect(await owner.request('select_video', choice)).toEqual({
      success: true,
    })
  })
  it('仅向固定接口请求选定分 P，拒绝迟到的文件和就绪事件，禁止在线片文件传输', async () => {
    const { owner, member, room, host, guest, fetch, identify } = setup()
    const choice = await identify()
    expect(await owner.request('select_video', choice)).toEqual({
      success: true,
    })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://api.bilibili.com/x/web-interface/view?bvid=' + id,
      'https://api.bilibili.com/x/player/playurl?avid=98647868&cid=456&qn=80&platform=html5&high_quality=1&fnval=1',
    ])
    expect(host.fileHash).toBeUndefined()
    const revision = room.media.revision
    owner.send('update_media', { file: null, revision: choice.revision })
    owner.send('update_media', { file: film, duration: 20 })
    member.send('update_media', { file: null, revision })
    member.send('online_ready', { revision: choice.revision, duration: 20 })
    expect(guest.onlinePlayback).toBeUndefined()
    expect(mediaReadiness(guest, room.media)).toBe('loading')
    member.send('online_ready', { revision, duration: 20 })
    expect(guest.onlinePlayback).toEqual({ revision, status: 'ready' })
    expect(mediaReadiness(guest, room.media)).toBe('ready')
    member.send('online_ready', { revision, duration: null })
    expect(guest.onlinePlayback).toEqual({ revision, status: 'failed' })
    expect(mediaReadiness(guest, room.media)).toBe('failed')
    expect(guest.videoDuration).toBeUndefined()
    expect(room.media.source).toMatchObject({
      kind: 'online',
      videoId: id,
      part: { id: 'p2' },
    })
    expect(
      await owner.request(
        'send_transfer_offer',
        { name: 'a', size: 10, type: 'video/mp4', sha256: film.fileHash },
        revision,
        [{ id: 'offer', receiverId: guest.id }],
      ),
    ).toMatchObject({ code: 'invalid_media' })
  })
  it('场次按当前在线影片记录单端失败与首帧恢复，换片不继承故障或地址', async () => {
    const { room, guest, owner, member, identify } = setup()
    const session = screening(room)
    await owner.request('select_video', await identify())
    const { revision } = room.media
    const failed = { revision, duration: null }
    member.send('online_ready', failed)
    member.send('online_ready', failed)
    member.send('online_ready', { revision: revision - 1, duration: 20 })
    session.report(guest, {
      kind: 'player',
      sessionId: session.id,
      revision,
      seq: 1,
      playing: true,
      issue: null,
    })
    expect(session.live(false).members[1]).toMatchObject({
      issue: 'playError',
      playing: false,
    })
    member.send('online_ready', { revision, duration: 20 })
    expect(session.live(false).members[1].mode).toBe('following')
    expect(session.summary.together).toBeNull()
    expect(session.events.filter(e => e.kind === 'playError')).toMatchObject([
      { member: 'B', outcome: 'started' },
      { member: 'B', outcome: 'recovered' },
    ])
    owner.send('playback_command', {
      revision,
      kind: 'waiting',
      state: 'waiting',
      timestamp: 1,
      rate: 1,
    })
    owner.send('online_ready', failed)
    session.tick(Date.now() + 10000)
    expect(session.live(false).members[0]).toMatchObject({
      issue: 'playError',
      stale: false,
    })
    await owner.request('select_video', await identify())
    owner.send('online_ready', failed)
    expect(session.live(false).attention).toBe(false)
    expect(session.events.filter(e => e.kind === 'media')).toHaveLength(2)
    expect(JSON.stringify(session.live(false))).not.toMatch(
      /bilivideo|BV1PnnK61E6r|短片|结束/,
    )
  })
  it('仅在成功提交在线影片后结束旧文件的分享邀请', async () => {
    const { room, owner, guest, identify } = setup()
    await owner.request(
      'send_transfer_offer',
      { name: 'a', size: 10, type: 'video/mp4', sha256: film.fileHash },
      room.media.revision,
      [{ id: 'local-offer', receiverId: guest.id }],
    )
    const choice = await identify()
    expect(room.messages[0]).toMatchObject({ state: { status: 'offered' } })
    await owner.request('select_video', choice)
    expect(room.messages[0]).toMatchObject({ state: { status: 'cancelled' } })
  })
  it('换片和权限变化使还在解析的请求失效', async () => {
    const { room, owner, identify } = setup()
    const selecting = owner.request('select_video', await identify())
    room.hostId = 'guest'
    expect(await selecting).toMatchObject({ code: 'invalid_media' })
    expect(screening(room).live(false).attempt).toBeUndefined()
    expect(screening(room).events.some(e => e.kind === 'sourceFailed')).toBe(
      false,
    )
    expect(room.media.source?.kind).toBe('file')
  })
  it('同一故障共用一次刷新，旧地址复用最新结果，过期请求不会回写新片', async () => {
    const { owner, member, room, identify, fetch, emit } = setup()
    await owner.request('select_video', await identify())
    const { revision, playback } = room.media
    const data = { revision, version: 1 }
    room.media.subtitle = { name: 'test.vtt', content: 'WEBVTT' }
    emit.mockClear()
    const responses = await Promise.all([
      owner.request('refresh_stream', data),
      member.request('refresh_stream', data),
    ])
    expect(responses[0]).toMatchObject({ stream: { version: 2 } })
    expect(responses[0]).toEqual(responses[1])
    expect(await member.request('refresh_stream', data)).toEqual(responses[0])
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(room.media).toMatchObject({
      revision,
      playback,
      subtitle: { name: 'test.vtt' },
    })
    expect(emit).not.toHaveBeenCalled()
    const late = owner.request('refresh_stream', { revision, version: 2 })
    resetMedia(room, { kind: 'file', file: film })
    expect(await late).toMatchObject({ code: 'invalid_media' })
    expect(
      screening(room).events.filter(e => e.phase === 'refresh'),
    ).toHaveLength(1)
    expect(room.media.source?.kind).toBe('file')
  })
})

it('识别失败和换片失败与当前放映隔离，过时响应不产生失败记录', async () => {
  const { owner, room, fetch, identify } = setup()
  const s = screening(room)
  const choice = await identify()
  expect(s.live(false).attempt).toMatchObject({
    phase: 'identify',
    result: 'ok',
  })
  await owner.request('select_video', choice)
  expect(s.live(false).attempt).toBeUndefined()
  const current = s.live(false).playback
  expect(current).toMatchObject({
    part: 2,
    source: 'bilibili',
    estimated: true,
    duration: 21,
    identifyMs: expect.any(Number),
    resolveMs: expect.any(Number),
  })
  owner.send('online_ready', { revision: room.media.revision, duration: 23 })
  expect(s.live(false).playback).toMatchObject({
    duration: 23,
    estimated: false,
  })
  fetch.mockRejectedValueOnce(
    new DOMException('sensitive text', 'TimeoutError'),
  )
  await owner.request('identify_video', link)
  expect(s.live(false)).toMatchObject({
    attempt: { phase: 'identify', result: 'timeout' },
    attention: false,
  })
  const another = await identify()
  fetch.mockResolvedValueOnce(json({ format: 'dash' }))
  await owner.request('select_video', another)
  expect(s.live(false)).toMatchObject({
    attempt: { phase: 'resolve', result: 'unsupported' },
    playback: { part: 2, duration: 23 },
    attention: false,
  })
  expect(JSON.stringify(s.live(false))).not.toMatch(
    /sensitive|开场|结束|短片|BV1PnnK61E6r|bilivideo|vd_source|videoId|https:/,
  )
  fetch.mockRejectedValueOnce(new Error('late'))
  const late = owner.request('identify_video', link)
  const next = identify()
  await Promise.all([late, next])
  expect(s.events.filter(e => e.kind === 'sourceFailed')).toHaveLength(2)
  expect(s.events.filter(e => e.kind === 'media')).toHaveLength(1)
})

it('成员解码故障、换址、首帧、恢复跟随分别计时，拒绝迟到和原始错误', async () => {
  vi.useFakeTimers()
  const { room, owner, member, guest, identify } = setup()
  await owner.request('select_video', await identify())
  const s = screening(room)
  const revision = room.media.revision
  owner.send('playback_command', {
    revision,
    state: 'playing',
    timestamp: 8,
    kind: 'play',
    rate: 1,
  })
  member.send('update_follow_state', 'following')
  const base = { revision, sessionId: s.id, seq: 1 }
  const retry = {
    ...base,
    kind: 'stream',
    state: 'retry',
    error: 'decode',
  } as const
  s.report(guest, retry)
  expect(s.live(false).members[1].recovery).toBeUndefined()
  member.send('online_ready', { revision, duration: null })
  s.report(guest, { ...retry, revision: revision - 1 })
  s.report(guest, { ...retry, error: 'https://private' as 'decode' })
  expect(s.live(false).members[1].error).toBeUndefined()
  s.report(guest, { ...retry, state: 'refreshing' })
  s.report(guest, { ...retry, state: 'decoding' })
  expect(s.live(false).members[1]).toMatchObject({
    recovery: 'decoding',
    error: 'decode',
    ready: false,
  })
  vi.advanceTimersByTime(8000)
  member.send('online_ready', { revision, duration: 22 })
  expect(s.events[s.events.length - 1]).toMatchObject({
    kind: 'playError',
    outcome: 'recovered',
    elapsed: 8000,
  })
  expect(s.live(false).members[1].recovery).toBeUndefined()
  expect(s.summary.together).toBeNull()
  vi.advanceTimersByTime(2000)
  s.report(guest, { ...base, kind: 'player', issue: null, playing: true })
  expect(s.events).toContainEqual(
    expect.objectContaining({ kind: 'resumed', member: 'B', elapsed: 10000 }),
  )
  expect(JSON.stringify(s.live(false))).not.toContain('private')
  member.send('online_ready', { revision, duration: null })
  s.resetPlayback()
  expect(s.live(false).members[1].issue).toBe('playError')
  member.send('online_ready', { revision, duration: 22 })
  const command = { revision, timestamp: 10, rate: 1 }
  owner.send('playback_command', { ...command, kind: 'pause', state: 'paused' })
  vi.advanceTimersByTime(60000)
  owner.send('playback_command', { ...command, kind: 'play', state: 'playing' })
  s.report(guest, { ...base, kind: 'player', issue: null, playing: true })
  expect(s.events.filter(e => e.kind === 'resumed')).toHaveLength(1)
})

it('近十分钟按请求计次，受影响场次与成员去重，窗口外不保留样本', () => {
  const window = new PlatformWindow()
  const start = 6000000
  window.request('s1', 'identify', 'ok', start)
  window.request('s1', 'resolve', 'timeout', start)
  window.request('s1', 'resolve', 'timeout', start + 60000)
  window.request('s2', 'resolve', 'unsupported', start + 60000)
  window.failed('s1:B', start)
  window.failed('s1:B', start + 120000)
  window.recovered(1300, start)
  window.recovered(2700, start + 120000)
  const stats = window.read(start + 120000)
  expect(stats.requests).toMatchObject([
    { phase: 'identify', total: 1, failed: 0, lastSuccess: start },
    { phase: 'resolve', total: 3, failed: 3, affected: 2 },
    { phase: 'refresh', total: 0 },
  ])
  expect(stats).toMatchObject({
    affectedMembers: 1,
    recoveries: 2,
    meanRecoveryMs: 2000,
  })
  expect(window.read(start + 600000).requests[0].total).toBe(0)
  expect(window.read(start + 720000)).toMatchObject({
    affectedMembers: 0,
    recoveries: 0,
  })
})
