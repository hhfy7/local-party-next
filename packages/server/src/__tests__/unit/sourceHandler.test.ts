import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  Reply,
  VideoCandidate,
} from '@local-party/shared'
import { parseVideoLink } from '@local-party/shared/videoLinks'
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
    member.send('online_ready', { revision, duration: 20 })
    expect(guest.onlinePlayback).toEqual({ revision, status: 'ready' })
    member.send('online_ready', { revision, duration: null })
    expect(guest.onlinePlayback).toEqual({ revision, status: 'failed' })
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
    expect(room.media.source?.kind).toBe('file')
  })
})
