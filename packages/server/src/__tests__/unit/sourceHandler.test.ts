import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  PlaybackCommand,
  ServerToClientEvents,
  Reply,
  VideoCandidate,
} from '@local-party/shared'
import { parseVideoLink, videoUrl } from '@local-party/shared/videoLinks'
import { platform, PlatformWindow } from '../../sessions/sourceQuality'
import { screening } from '../../sessions/screening'
import { identifyVideo } from '../../sources/registry'
import { registerSourceHandlers } from '../../socket/handlers/sourceHandler'
import { registerSyncHandlers } from '../../socket/handlers/syncHandler'
import { registerP2PHandlers } from '../../socket/handlers/p2pHandler'
import { resetMedia, snapshotMedia } from '../../state/media'
import { capture, restoreRoom } from '../../state/recovery'
import { promoteHost, protectHost } from '../../state/roomMembership'
import { roomStore } from '../../state/roomStore'
import { itemAt, buildMockRoom, buildMockUser } from '../utils/testUtils'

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
  const host = buildMockUser({ id: 'host' })
  const guest = buildMockUser({ id: 'guest', alias: 'B' })
  const room = buildMockRoom({ hostId: host.id, users: [host, guest] })
  resetMedia(room, { kind: 'file', file: film })
  room.hostMemberId = host.clientId
  room.resumeTokens.set(host.clientId, {
    requestId: 'current',
    token: 'host-only',
  })
  roomStore.createRoom(room)
  const emit = vi.fn()
  const io = {
    sockets: { sockets: new Map() },
    to: () => ({ emit }),
  } as unknown as Server<ClientToServerEvents, ServerToClientEvents>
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
      videoId: id,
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
  return { room, host, guest, owner, member, fetch, emit, identify, client, io }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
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
    const parsed = parseVideoLink(input)
    if (!parsed.success) throw new Error(parsed.error)
    expect(await identifyVideo(parsed)).toMatchObject({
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
    expect(videoUrl(parsed)).toBe(link + '/?p=2')
    expect(await identifyVideo(parsed)).toMatchObject({
      videoId: id,
      selectedPartId: 'p2',
    })
  })
  it.each([
    id,
    'https://www.bilibili.com/video/BV123',
    'https://b23.tv/abc/more',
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

describe('首页选片摘要', () => {
  it.each([
    link + '/?p=2&vd_source=secret',
    'https://b23.tv/code?x=secret',
    'https://bili2233.cn/code',
  ])('仅返回所选分 P 的展示字段，首页不取播放地址、不广播 %s', async input => {
    const { client, fetch, emit, room } = setup()
    const visitor = client('home')
    const short = !input.startsWith(link)
    if (short)
      fetch.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: link + '/?p=2&x=secret' },
        }),
      )
    const coverUrl = 'https://i1.hdslb.com/cover.jpg'
    fetch.mockResolvedValueOnce(json({ ...view, pic: coverUrl }))
    expect(await visitor.request('preview_video', input)).toEqual({
      success: true,
      summary: {
        videoId: id,
        title: view.title,
        coverUrl,
        multiple: true,
        multiPart: true,
        part: { id: 'p2', label: 'P2 · 结束', durationSeconds: 21 },
      },
    })
    expect(fetch).toHaveBeenCalledTimes(short ? 2 : 1)
    expect(JSON.stringify(fetch.mock.calls)).not.toMatch(/secret|playurl/)
    expect(emit).not.toHaveBeenCalled()
    expect(screening(room).live(false).attempt).toBeUndefined()
    expect(await visitor.request('identify_video', link)).toMatchObject({
      code: 'forbidden',
    })
  })
  it('非法来源、非字符串、缺少回执和已入房均不请求，拒绝危险短链跳转', async () => {
    const { owner, member, client, fetch } = setup()
    const visitor = client('home')
    visitor.send('preview_video', link)
    for (const input of [null, {}, link + ' ' + link, 'https://evil.org/' + id])
      expect(await visitor.request('preview_video', input)).toMatchObject({
        success: false,
      })
    for (const user of [owner, member])
      expect(await user.request('preview_video', link)).toMatchObject({
        code: 'forbidden',
      })
    expect(fetch).not.toHaveBeenCalled()
    fetch.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.org' },
      }),
    )
    expect(
      await visitor.request('preview_video', 'https://b23.tv/code'),
    ).toMatchObject({ code: 'unsupported_source' })
    expect(fetch).toHaveBeenCalledOnce()
  })
  it('预览不消耗房主识别额度，入房后迟到的短链不能继续访问平台或替换候选', async () => {
    const { room, host, owner, identify, fetch } = setup()
    roomStore.removeMember(room, host.id)
    for (let i = 1; i < 8; i++)
      expect((await owner.request('preview_video', link)).success).toBe(true)
    const response = Promise.withResolvers<Response>()
    fetch.mockReturnValueOnce(response.promise)
    const late = owner.request('preview_video', 'https://b23.tv/code')
    expect(await owner.request('preview_video', link)).toMatchObject({
      code: 'busy',
    })
    roomStore.addMember(room, host)
    const choice = await identify()
    response.resolve(
      new Response(null, { status: 302, headers: { location: link } }),
    )
    expect(await late).toMatchObject({ code: 'cancelled' })
    expect(fetch).toHaveBeenCalledTimes(9)
    expect(await owner.request('select_video', choice)).toEqual({
      success: true,
    })
    for (let i = 2; i < 12; i++) await identify()
  })
  it('连贴时只回最新摘要，未找到指定分 P 不改取首集', async () => {
    const { client, fetch } = setup()
    const home = client('home')
    const earlier = Promise.withResolvers<Response>()
    fetch.mockReturnValueOnce(earlier.promise)
    const late = home.request('preview_video', link)
    expect(await home.request('preview_video', link + '?p=3')).toMatchObject({
      code: 'part_missing',
    })
    earlier.resolve(json(view))
    expect(await late).toMatchObject({ code: 'cancelled' })
  })
  it('换连接仍有总额度，满一分钟后恢复。平台异常不回传原文或诊断', async () => {
    vi.useFakeTimers()
    const { client, fetch } = setup()
    fetch.mockRejectedValue(new Error('secret'))
    for (let i = 0; i < 36; i++) {
      const result = await client('home' + i).request('preview_video', link)
      expect(result).toMatchObject({ code: 'source_unavailable' })
      expect(JSON.stringify(result)).not.toContain('secret')
    }
    const last = client('last')
    expect(await last.request('preview_video', link)).toMatchObject({
      code: 'busy',
    })
    expect(fetch).toHaveBeenCalledTimes(36)
    vi.advanceTimersByTime(60_000)
    expect(await last.request('preview_video', link)).toMatchObject({
      code: 'source_unavailable',
    })
  })
})

describe('在线选片权限与版本', () => {
  it('较早的识别最后才返回时，房主仍能提交最新候选', async () => {
    const { owner, identify, fetch, emit, room } = setup()
    const earlier = Promise.withResolvers<Response>()
    fetch.mockReturnValueOnce(earlier.promise)
    const pending = owner.request('identify_video', link + '?p=1')
    const latest = await identify()
    earlier.resolve(json({ ...view, title: '旧候选' }))
    expect(await pending).toMatchObject({ code: 'invalid_media' })
    expect(emit).not.toHaveBeenCalled()
    expect(await owner.request('select_video', latest)).toEqual({
      success: true,
    })
    expect(room.media.source).toMatchObject({
      title: view.title,
      part: { id: 'p2' },
    })
  })
  it('分集取址期间拒绝重复确认和重新识别，只切换一次影片', async () => {
    const { owner, identify, fetch, room, emit } = setup()
    const choice = await identify()
    const address = Promise.withResolvers<Response>()
    fetch.mockReturnValueOnce(address.promise)
    const pending = owner.request('select_video', choice)
    expect(await owner.request('select_video', choice)).toMatchObject({
      code: 'busy',
    })
    expect(await owner.request('identify_video', link)).toMatchObject({
      code: 'busy',
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(room.media.source).toEqual({ kind: 'file', file: film })
    expect(emit).not.toHaveBeenCalled()
    address.resolve(json(stream))
    expect(await pending).toEqual({ success: true })
    expect(room.media.revision).toBe(choice.revision + 1)
    expect(
      emit.mock.calls.filter(([event]) => event === 'media_updated'),
    ).toHaveLength(1)
  })
  it('没有回执的选片与换址请求不会丢弃候选、请求平台或修改放映', async () => {
    const { owner, member, identify, fetch, emit, room } = setup()
    const choice = await identify()
    owner.send('identify_video', link)
    owner.send('select_video', choice)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(emit).not.toHaveBeenCalled()
    expect(await owner.request('select_video', choice)).toEqual({
      success: true,
    })
    member.send('refresh_stream', { revision: room.media.revision, version: 1 })
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('同一平台的识别和选片共用每分钟 12 次额度，满一分钟后可重试选片', async () => {
    vi.useFakeTimers()
    const { owner, identify, fetch } = setup()
    for (let i = 0; i < 11; i++)
      expect(await owner.request('identify_video', link)).toMatchObject({
        success: true,
      })
    const choice = await identify()
    vi.advanceTimersByTime(59_999)
    expect(await owner.request('select_video', choice)).toMatchObject({
      code: 'busy',
    })
    expect(fetch).toHaveBeenCalledTimes(12)
    vi.advanceTimersByTime(1)
    expect(await owner.request('select_video', choice)).toEqual({
      success: true,
    })
    expect(fetch).toHaveBeenCalledTimes(13)
  })

  it('合并换址失败只记一次，不记录原始异常、分享参数或播放地址', async () => {
    vi.stubEnv('LOG_LEVEL', 'debug')
    const { owner, member, room, identify, fetch } = setup()
    await owner.request('select_video', await identify())
    const data = { revision: room.media.revision, version: 1 }
    fetch.mockRejectedValueOnce(
      new DOMException('private-error', 'TimeoutError'),
    )
    await Promise.all([
      owner.request('refresh_stream', data),
      member.request('refresh_stream', data),
    ])
    const warnings = vi.mocked(console.warn).mock.calls
    expect(warnings).toHaveLength(1)
    expect(JSON.parse(itemAt(warnings, 0)[0])).toMatchObject({
      event: 'source.failed',
      source: 'bilibili',
      action: 'refresh_stream',
      revision: data.revision,
      reason: 'timeout',
      durationMs: expect.any(Number),
    })
    const output = JSON.stringify([
      warnings,
      vi.mocked(console.info).mock.calls,
      vi.mocked(console.debug).mock.calls,
    ])
    for (const secret of [
      'private-error',
      'https://',
      'vd_source',
      id,
      view.title,
    ])
      expect(output).not.toContain(secret)
  })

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
    expect(itemAt(room.users, 0).candidate).toBeDefined()
    vi.advanceTimersByTime(300_000)
    expect(itemAt(room.users, 0).candidate).toBeUndefined()
    expect(await owner.request('select_video', choice)).toMatchObject({
      code: 'invalid_media',
    })
    expect(room.media.source).toEqual({ kind: 'file', file: film })
    expect(emit).not.toHaveBeenCalled()
  })
  it('离房释放候选，同一连接重新加入也不能使用上一次识别结果', async () => {
    const { owner, room, identify } = setup()
    const choice = await identify()
    const member = roomStore.removeMember(room, room.hostId)
    expect(member?.candidate).toBeUndefined()
    roomStore.addMember(room, buildMockUser({ id: room.hostId }))
    expect(await owner.request('select_video', choice)).toMatchObject({
      code: 'invalid_media',
    })
  })
  it('接受平台返回的单段 mp4720 视频', async () => {
    const { owner, fetch, identify } = setup()
    const choice = await identify()
    fetch.mockResolvedValueOnce(json({ ...stream, format: 'mp4720' }))
    expect(await owner.request('select_video', choice)).toEqual({
      success: true,
    })
  })
  it('临时席位不能发起在线选片、上报就绪或刷新播放地址', async () => {
    const { host, guest, room, owner, member, fetch, identify } = setup()
    const choice = await identify()
    expect(await owner.request('select_video', choice)).toEqual({
      success: true,
    })
    const { revision } = room.media
    host.awaitingReceipt = true
    guest.awaitingReceipt = true
    fetch.mockClear()
    expect(await owner.request('identify_video', link)).toMatchObject({
      success: false,
      code: 'forbidden',
    })
    member.send('online_ready', { revision, duration: 20 })
    expect(guest.playbackStatus).toBe('loading')
    expect(
      await member.request('refresh_stream', { revision, version: 1 }),
    ).toMatchObject({
      success: false,
    })
    expect(fetch).not.toHaveBeenCalled()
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
    expect(host.playbackStatus).toBe('loading')
    const revision = room.media.revision
    const command = { requestId: 'current', file: film, revision }
    expect(
      await owner.request('publish_file', {
        ...command,
        revision: choice.revision,
      }),
    ).toMatchObject({ success: false, code: 'invalid_media' })
    expect(await member.request('publish_file', command)).toMatchObject({
      success: false,
      code: 'forbidden',
    })
    member.send('online_ready', { revision: choice.revision, duration: 20 })
    expect(guest.playbackStatus).toBe('loading')
    member.send('online_ready', { revision, duration: 20 })
    expect(guest).toMatchObject({
      matchedRevision: revision,
      playbackStatus: 'ready',
    })
    member.send('online_ready', { revision, duration: null })
    expect(guest).toMatchObject({
      matchedRevision: revision,
      playbackStatus: 'failed',
    })
    expect(itemAt(room.users, 1).videoDuration).toBeUndefined()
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
    expect(itemAt(session.live(false).members, 1)).toMatchObject({
      issue: 'playError',
      playing: false,
    })
    member.send('online_ready', { revision, duration: 20 })
    expect(itemAt(session.live(false).members, 1).mode).toBe('following')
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
    expect(itemAt(session.live(false).members, 0)).toMatchObject({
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
  it('同一分 P 号对应不同 CID 时不签发歧义候选，重试后只播放明确选中的一集', async () => {
    const { owner, room, fetch, identify, emit } = setup()
    const before = structuredClone(room.media)
    fetch.mockResolvedValueOnce(
      json({ ...view, pages: [view.pages[0], { ...view.pages[1], page: 1 }] }),
    )
    const ambiguous = await owner.request('identify_video', link)
    expect(ambiguous).toMatchObject({
      success: false,
      code: 'source_unavailable',
    })
    expect(ambiguous).not.toHaveProperty('candidate')
    expect(room.media).toEqual(before)
    expect(emit).not.toHaveBeenCalled()
    expect(await owner.request('select_video', await identify())).toEqual({
      success: true,
    })
    expect(fetch.mock.lastCall?.[0]).toContain('&cid=456&')
    expect(room.media.source).toMatchObject({ part: { id: 'p2' } })
  })

  it.each([429, 503, 'invalid JSON', 'timeout', '平台业务错误'])(
    '哔哩哔哩网络：识别、取址、换址遇到 %s，原片不变且可重试',
    async fault => {
      const { owner, room, fetch, identify } = setup()
      await owner.request('select_video', await identify())
      const original = structuredClone(room.media)
      const fail = () => {
        if (fault === 'timeout')
          fetch.mockRejectedValueOnce(new DOMException('test', 'TimeoutError'))
        else if (fault === '平台业务错误')
          fetch.mockResolvedValueOnce(
            Response.json({
              code: -404,
              message: '暂不可用',
              data: { ...view, ...stream },
            }),
          )
        else
          fetch.mockResolvedValueOnce(
            typeof fault === 'number'
              ? new Response(null, { status: fault })
              : new Response(fault),
          )
      }
      fail()
      expect(await owner.request('identify_video', link)).toMatchObject({
        code: 'source_unavailable',
      })
      const choice = await identify()
      fail()
      expect(await owner.request('select_video', choice)).toMatchObject({
        code: 'source_unavailable',
      })
      const request = { revision: room.media.revision, version: 1 }
      fail()
      expect(await owner.request('refresh_stream', request)).toMatchObject({
        code: 'source_unavailable',
      })
      expect(room.media).toEqual(original)
      expect(await owner.request('refresh_stream', request)).toMatchObject({
        stream: { version: 2 },
      })
      expect(fetch).toHaveBeenCalledTimes(7)
    },
  )

  it('哔哩哔哩网络：七人并发失败及迟到重试都只向平台申请一次新地址', async () => {
    const { owner, member, client, room, fetch, identify } = setup()
    const peers = [owner, member]
    for (let i = 2; i < 7; i++) {
      const user = buildMockUser({ id: 'viewer' + i })
      roomStore.addMember(room, user)
      peers.push(client(user.id))
    }
    await owner.request('select_video', await identify())
    fetch.mockClear()
    const request = { revision: room.media.revision, version: 1 }
    for (const reply of await Promise.all(
      peers.map(peer => peer.request('refresh_stream', request)),
    ))
      expect(reply).toMatchObject({ stream: { version: 2 } })
    expect(await member.request('refresh_stream', request)).toMatchObject({
      stream: { version: 2 },
    })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('刷新期间同一连接离房重入，旧席位拿不到地址，其他成员仍可复用结果', async () => {
    const { owner, guest, room, member, identify } = setup()
    await owner.request('select_video', await identify())
    const data = { revision: room.media.revision, version: 1 }
    const pending = member.request('refresh_stream', data)
    const current = owner.request('refresh_stream', data)
    roomStore.removeMember(room, guest.id)
    roomStore.addMember(room, { ...guest })
    expect(await pending).toMatchObject({
      success: false,
      code: 'invalid_media',
    })
    expect(await current).toMatchObject({
      success: true,
      stream: { version: 2 },
    })
  })

  it('同一故障共用一次刷新，旧地址复用最新结果，过期请求不会回写新片', async () => {
    const { owner, member, room, identify, fetch, emit } = setup()
    await owner.request('select_video', await identify())
    const { revision, playback } = room.media
    const data = { revision, version: 1 }
    room.media.subtitle = {
      name: 'test.vtt',
      version: 'one',
      size: 6,
      gzip: false,
    }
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
  it('换片后旧地址才超时，两端收到失效回执，不给新片记平台故障', async () => {
    const { owner, member, room, identify, fetch } = setup()
    await owner.request('select_video', await identify())
    const { revision } = room.media
    const data = { revision, version: 1 }
    const late = Promise.withResolvers<Response>()
    fetch.mockReturnValueOnce(late.promise)
    const pending = [owner, member].map(client =>
      client.request('refresh_stream', data),
    )
    expect(fetch).toHaveBeenCalledTimes(3)
    resetMedia(room, { kind: 'file', file: film })
    late.reject(new DOMException('旧请求超时', 'TimeoutError'))
    for (const result of await Promise.all(pending))
      expect(result).toMatchObject({ success: false, code: 'invalid_media' })
    expect(screening(room).events.filter(e => e.phase === 'refresh')).toEqual(
      [],
    )
    expect(console.warn).not.toHaveBeenCalled()
    expect(room.media.source).toEqual({ kind: 'file', file: film })
  })

  it('两端共同换址失败只返回通用错误，下一次刷新仍能取到新地址', async () => {
    const { owner, member, identify, fetch, room, emit } = setup()
    await owner.request('select_video', await identify())
    const data = { revision: room.media.revision, version: 1 }
    const before = structuredClone(room.media)
    emit.mockClear()
    fetch.mockRejectedValueOnce(new Error('network error: private-signed-url'))
    const replies = await Promise.all([
      owner.request('refresh_stream', data),
      member.request('refresh_stream', data),
    ])
    expect(replies[0]).toMatchObject({
      success: false,
      code: 'source_unavailable',
    })
    expect(replies[1]).toEqual(replies[0])
    expect(JSON.stringify(replies)).not.toContain('private-signed-url')
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(room.media).toEqual(before)
    const url = 'https://test.bilivideo.com/new.mp4'
    fetch.mockResolvedValueOnce(json({ ...stream, durl: [{ url }] }))
    expect(await member.request('refresh_stream', data)).toEqual({
      success: true,
      stream: { version: 2, url },
    })
    expect(emit).not.toHaveBeenCalled()
  })
  it('重启不访问上游，首批并发换址按原 CID 获取地址，分 P 换序不串片', async () => {
    const { room, owner, member, host, guest, fetch, identify } = setup()
    await owner.request('select_video', await identify())
    const snapshot = capture(room)
    const summary = { ...screening(room).summary }
    const { revision } = room.media
    fetch.mockClear()
    const restored = restoreRoom({ snapshot, summary }, room.writer)
    expect(restored.media.source).toMatchObject({
      stream: { url: '', version: 1 },
    })
    expect(fetch).not.toHaveBeenCalled()
    roomStore.addMember(restored, host)
    roomStore.addMember(restored, guest)
    const swapped = view.pages
      .slice()
      .reverse()
      .map((part, i) => ({ ...part, page: i + 1 }))
    fetch.mockResolvedValueOnce(json({ ...view, pages: swapped }))
    const request = { revision, version: 1 }
    const replies = await Promise.all([
      owner.request('refresh_stream', request),
      member.request('refresh_stream', request),
    ])
    expect(fetch).toHaveBeenCalledTimes(2)
    const playback = new URL(itemAt(fetch.mock.calls, 1)[0])
    expect(playback.searchParams.get('cid')).toBe('456')
    expect(replies[0]).toMatchObject({
      success: true,
      stream: { url: stream.durl[0]!.url, version: 2 },
    })
    expect(replies[1]).toEqual(replies[0])
    expect(restored.media.playback?.state).toBe('paused')
  })

  it('同一影片的换址额度由全房共享，耗尽后仍可复用已刷新的地址', async () => {
    vi.useFakeTimers()
    const { owner, member, identify, fetch, room } = setup()
    await owner.request('select_video', await identify())
    const { revision } = room.media
    const refresh = (version: number) =>
      member.request('refresh_stream', { revision, version })
    for (let version = 1; version <= 12; version++)
      expect(await refresh(version)).toMatchObject({
        stream: { version: version + 1 },
      })
    vi.advanceTimersByTime(59_999)
    expect(
      await owner.request('refresh_stream', { revision, version: 13 }),
    ).toMatchObject({
      code: 'busy',
    })
    expect(await refresh(12)).toMatchObject({ stream: { version: 13 } })
    expect(fetch).toHaveBeenCalledTimes(14)
    vi.advanceTimersByTime(1)
    expect(await refresh(13)).toMatchObject({ stream: { version: 14 } })
    expect(fetch).toHaveBeenCalledTimes(15)
  })
})

describe('YouTube 官方播放器', () => {
  const videoId = 'M7lc1UVf-VE'
  const url = 'https://www.youtube.com/watch?v=' + videoId
  const item = {
    id: videoId,
    snippet: { title: '点播', liveBroadcastContent: 'none' },
    status: { privacyStatus: 'public', embeddable: true, madeForKids: false },
    contentDetails: { duration: 'P1DT1H2M3S' },
  }
  it('首页仅返回 YouTube 单集摘要，未配置密钥不泄露诊断或访问上游', async () => {
    const { client, fetch } = setup()
    const home = client('home')
    vi.stubEnv('YOUTUBE_API_KEY', '')
    expect(await home.request('preview_video', url)).toEqual({
      success: false,
      code: 'source_unavailable',
      error: expect.stringContaining('暂不支持 YouTube'),
    })
    expect(fetch).not.toHaveBeenCalled()
    vi.stubEnv('YOUTUBE_API_KEY', 'fixture')
    const coverUrl = 'https://i.ytimg.com/vi/' + videoId + '/mqdefault.jpg'
    fetch.mockResolvedValueOnce(
      Response.json({
        items: [
          {
            ...item,
            snippet: {
              ...item.snippet,
              thumbnails: { medium: { url: coverUrl } },
            },
          },
        ],
      }),
    )
    expect(await home.request('preview_video', url)).toEqual({
      success: true,
      summary: {
        videoId,
        title: '点播',
        coverUrl,
        multiple: false,
        multiPart: false,
        part: { id: 'main', label: '点播', durationSeconds: 90123 },
      },
    })
  })
  it.each([
    url + '&t=3&list=abc#hello',
    'https://m.youtube.com/watch?v=' + videoId,
    'https://youtu.be/' + videoId + '?si=secret',
    'https://youtube.com/shorts/' + videoId,
    'https://www.youtube.com/embed/' + videoId,
  ])('仅保留单个视频 ID %s', input => {
    const result = parseVideoLink(input)
    if (!result.success) throw new Error(result.error)
    expect(videoUrl(result)).toBe(url)
  })
  it('拒绝域名仿冒、播放列表、无效编号和缺少的配置，不访问平台', async () => {
    const { owner, fetch, room } = setup()
    vi.stubEnv('YOUTUBE_API_KEY', '')
    for (const input of [
      'https://www.youtube.com.evil.org/watch?v=' + videoId,
      'https://www.youtube.com/playlist?list=abc',
      url + 'a',
      'https://youtu.be/foo?v=' + videoId,
      'https://youtube.com/@channel',
      'https://www.youtube.com/watch?v=bad%2Fvideoid',
    ])
      expect(parseVideoLink(input).success).toBe(false)
    expect(await owner.request('identify_video', url)).toMatchObject({
      code: 'source_unavailable',
      error: expect.stringContaining('暂不支持 YouTube'),
    })
    expect(fetch).not.toHaveBeenCalled()
    expect(screening(room).events.some(e => e.phase)).toBe(false)
    expect(screening(room).live(false).attempt).toBeUndefined()
    expect(
      vi.mocked(console.warn).mock.calls.map(([line]) => JSON.parse(line)),
    ).toMatchObject([
      {
        event: 'source.failed',
        source: 'youtube',
        phase: 'identify',
        reason: 'missing_api_key',
        upstream: false,
      },
    ])
  })
  it.each([
    { id: 'wrong' },
    { status: { ...item.status, privacyStatus: 'private' } },
    { status: { ...item.status, embeddable: false } },
    { status: { ...item.status, madeForKids: true } },
    { status: { ...item.status, madeForKids: undefined } },
    { snippet: { ...item.snippet, liveBroadcastContent: 'live' } },
    { snippet: { ...item.snippet, liveBroadcastContent: 'upcoming' } },
    { snippet: { ...item.snippet, title: '   ' } },
    { contentDetails: { duration: '1:30' } },
    { contentDetails: { duration: 'PT0S' } },
    {
      contentDetails: {
        ...item.contentDetails,
        contentRating: { ytRating: 'ytAgeRestricted' },
      },
    },
  ])('平台元数据不满足播放条件时保留原片 %j', async invalid => {
    const { owner, fetch, room } = setup()
    vi.stubEnv('YOUTUBE_API_KEY', 'fixture')
    fetch.mockResolvedValueOnce(
      Response.json({ items: [{ ...item, ...invalid }] }),
    )
    expect(await owner.request('identify_video', url)).toMatchObject({
      success: false,
    })
    expect(room.media.source).toEqual({ kind: 'file', file: film })
  })
  it.each([400, 401, 403, 429])(
    '密钥或配额异常 %i 时只提示房主，当前 B 站影片和进度保留',
    async status => {
      const { owner, fetch, room, emit, identify } = setup()
      await owner.request('select_video', await identify())
      owner.send('playback_command', {
        revision: room.media.revision,
        kind: 'seek',
        state: 'paused',
        timestamp: 7,
        rate: 1,
      })
      const before = structuredClone(room.media)
      emit.mockClear()
      vi.stubEnv('YOUTUBE_API_KEY', 'private-value')
      const count = itemAt(platform.read(Date.now()).requests, 0).total
      fetch.mockResolvedValueOnce(new Response('private-value', { status }))
      const result = await owner.request('identify_video', url)
      expect(result).toMatchObject({
        success: false,
        code: 'source_unavailable',
        error: expect.stringContaining('暂不支持 YouTube'),
      })
      expect(JSON.stringify(result)).not.toContain('private-value')
      expect(console.warn).toHaveBeenCalledTimes(1)
      const [line] = itemAt(vi.mocked(console.warn).mock.calls, 0)
      expect(JSON.parse(line)).toMatchObject({
        event: 'source.failed',
        action: 'identify_video',
        source: 'youtube',
        upstream: true,
        reason: 'upstream_http',
        status,
      })
      const session = screening(room)
      const event = session.events.at(-1)
      expect(event).toMatchObject({
        kind: 'sourceFailed',
        phase: 'identify',
        source: 'youtube',
        result: 'unavailable',
      })
      expect(JSON.parse(line)).toMatchObject({
        sessionId: session.summary.sessionId,
        phase: event?.phase,
        result: event?.result,
        durationMs: event?.elapsed,
      })
      expect(session.live(false).attempt).toMatchObject({
        source: 'youtube',
        result: 'unavailable',
        elapsed: event?.elapsed,
      })
      expect(itemAt(platform.read(Date.now()).requests, 0).total).toBe(count)
      expect(line).not.toContain('private-value')
      expect(line).not.toContain(videoId)
      expect(emit).not.toHaveBeenCalled()
      expect(room.media).toEqual(before)
      expect(room.stream).toBeDefined()
    },
  )
  it('缺密钥时不访问 Google，反复识别不会挤占 B 站限额', async () => {
    const { owner, fetch, identify } = setup()
    vi.stubEnv('YOUTUBE_API_KEY', '  ')
    for (let i = 0; i < 12; i++)
      expect(await owner.request('identify_video', url)).toMatchObject({
        code: 'source_unavailable',
      })
    expect(await owner.request('identify_video', url)).toMatchObject({
      code: 'busy',
    })
    expect(fetch).not.toHaveBeenCalled()
    expect(await owner.request('select_video', await identify())).toMatchObject(
      { success: true },
    )
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it.each([
    'https://i.ytimg.com/vi/M7lc1UVf-VE/mqdefault.jpg',
    'https://i.ytimg.com.evil.org/vi/M7lc1UVf-VE/a',
    'https://i.ytimg.com/vi/anotherId/a',
    'http://i.ytimg.com/vi/M7lc1UVf-VE/a',
  ])('仅预览对应 YouTube 影片的可信封面 %s', async pic => {
    const { owner, fetch } = setup()
    vi.stubEnv('YOUTUBE_API_KEY', 'fixture')
    fetch.mockResolvedValueOnce(
      Response.json({
        items: [
          {
            ...item,
            snippet: { ...item.snippet, thumbnails: { medium: { url: pic } } },
          },
        ],
      }),
    )
    const result = await owner.request<{ candidate: VideoCandidate }>(
      'identify_video',
      url,
    )
    if (!result.success) throw new Error(result.error)
    expect(result.candidate.coverUrl).toBe(
      pic.endsWith('mqdefault.jpg') ? pic : undefined,
    )
  })
  it.each([
    ['720', '1280', 9 / 16],
    ['1280', '720', 16 / 9],
    ['720', '720', 1],
    ['720', '0', undefined],
    ['bad', '1280', undefined],
  ] as const)(
    '同一次识别读取嵌入宽高 %s × %s，异常值不阻止播放',
    async (embedWidth, embedHeight, ratio) => {
      const { owner, fetch, room } = setup()
      vi.stubEnv('YOUTUBE_API_KEY', 'fixture')
      fetch.mockResolvedValueOnce(
        Response.json({
          items: [
            {
              ...item,
              player: { embedWidth, embedHeight, embedHtml: 'private' },
            },
          ],
        }),
      )
      const result = await owner.request<{ candidate: VideoCandidate }>(
        'identify_video',
        url,
      )
      if (!result.success) throw new Error(result.error)
      const params = new URL(itemAt(fetch.mock.calls, 0)[0]).searchParams
      expect(params.get('part')?.split(',')).toContain('player')
      expect(params.get('fields')).toContain('player(embedWidth,embedHeight)')
      expect(params.get('maxWidth')).toBe('1280')
      expect(params.get('maxHeight')).toBe('1280')
      expect(
        await owner.request('select_video', {
          candidateId: result.candidate.candidateId,
          partId: 'main',
          revision: room.media.revision,
        }),
      ).toEqual({ success: true })
      const source = room.media.source
      if (source?.kind !== 'online') throw new Error('未放入房间')
      expect(source.part.aspectRatio).toBe(ratio)
      expect(JSON.stringify([result, source])).not.toContain('embedHtml')
      expect(fetch).toHaveBeenCalledTimes(1)
    },
  )
  it('平台暂时离线后同一链接可重试，拒绝非布尔值和不支持的连播，保留手动选择', async () => {
    const { room, owner, fetch } = setup()
    vi.stubEnv('YOUTUBE_API_KEY', 'fixture')
    fetch.mockResolvedValueOnce(new Response('private', { status: 503 }))
    expect(await owner.request('identify_video', url)).toMatchObject({
      code: 'source_unavailable',
      error: expect.stringContaining('稍后重试'),
    })
    fetch.mockResolvedValueOnce(Response.json({ items: [item] }))
    const result = await owner.request<{ candidate: VideoCandidate }>(
      'identify_video',
      url,
    )
    if (!result.success) throw Error(result.error)
    const choice = {
      candidateId: result.candidate.candidateId,
      partId: 'main',
      revision: room.media.revision,
    }
    for (const continuous of ['false', true]) {
      expect(
        await owner.request('select_video', { ...choice, continuous }),
      ).toMatchObject({ success: false, code: 'part_missing' })
      expect(room.media.source).toEqual({ kind: 'file', file: film })
    }
    expect(
      await owner.request('select_video', { ...choice, continuous: false }),
    ).toEqual({ success: true })
    expect(room.media.source).toMatchObject({ player: 'youtube', videoId })
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('只由服务端查询元数据，不发布密钥、视频流或外部字幕，仍由房主控制', async () => {
    const { owner, member, fetch, emit, room } = setup()
    const secret = 'fixture-credential'
    vi.stubEnv('YOUTUBE_API_KEY', secret)
    expect(await member.request('identify_video', url)).toMatchObject({
      code: 'forbidden',
    })
    expect(fetch).not.toHaveBeenCalled()
    fetch.mockResolvedValueOnce(new Response(secret, { status: 403 }))
    const denied = await owner.request('identify_video', url)
    expect(denied).toMatchObject({ code: 'source_unavailable' })
    expect(JSON.stringify(denied)).not.toContain(secret)
    fetch.mockResolvedValueOnce(Response.json({ items: [item] }))
    const result = await owner.request<{ candidate: VideoCandidate }>(
      'identify_video',
      url + '&t=6',
    )
    if (!result.success) throw new Error(result.error)
    expect(result.candidate.parts).toEqual([
      { id: 'main', label: '点播', durationSeconds: 90123 },
    ])
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(
        /^https:\/\/youtube\.googleapis\.com\/youtube\/v3\/videos\?id=M7lc1UVf-VE&/,
      ),
      expect.objectContaining({
        headers: { 'X-Goog-Api-Key': secret },
        redirect: 'error',
      }),
    )
    expect(itemAt(fetch.mock.calls, 1)[0]).not.toContain(secret)
    expect(emit).not.toHaveBeenCalled()
    const choice = {
      candidateId: result.candidate.candidateId,
      partId: 'main',
      revision: room.media.revision,
    }
    expect(await owner.request('select_video', choice)).toEqual({
      success: true,
    })
    const { revision } = room.media
    expect(room.media.source).toMatchObject({
      kind: 'online',
      videoId,
      player: 'youtube',
    })
    expect(room.media.source).not.toHaveProperty('stream')
    expect(room.stream).toBeUndefined()
    expect(
      await owner.request('refresh_stream', { revision, version: 1 }),
    ).toMatchObject({ code: 'invalid_media' })
    expect(
      await owner.request('sync_subtitle', {
        revision,
        subtitle: {
          name: 'test.vtt',
          content: 'WEBVTT\n00:01.000 --> 00:02.000\ntest',
        },
      }),
    ).toMatchObject({ code: 'invalid_media' })
    const seek = {
      revision,
      kind: 'seek',
      timestamp: 37,
      state: 'paused',
      rate: 1.5,
    }
    member.send('playback_command', seek)
    expect(room.media.playback?.timestamp).toBe(0)
    owner.send('playback_command', seek)
    expect(room.media.playback).toMatchObject(seek)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(JSON.stringify([result, emit.mock.calls])).not.toContain(secret)
  })
})

it('P2-02 字幕上限按 UTF-8 字节计算，拒绝超限后保留旧轨', async () => {
  const { owner, room } = setup()
  const header = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n'
  const content =
    header + '字'.repeat(160000) + 'a'.repeat(20000 - header.length)
  const submit = (text: string) => {
    const chunk = gzipSync(text)
    return owner.request('sync_subtitle', {
      revision: room.media.revision,
      subtitle: {
        name: '短片.vtt',
        chunk,
        size: chunk.length,
        offset: 0,
        version: null,
        gzip: true,
        secret: 'private',
      },
    })
  }
  expect(Buffer.byteLength(content)).toBe(500000)
  expect(await submit(content)).toMatchObject({ success: true })
  const track = room.media.subtitle
  expect(track).toEqual({
    name: '短片.vtt',
    size: gzipSync(content).length,
    version: expect.any(String),
    gzip: true,
  })
  expect(await submit(content + 'a')).toMatchObject({
    success: false,
    code: 'invalid_media',
  })
  expect(room.media.subtitle).toBe(track)
  expect(room.subtitleBytes).toEqual(gzipSync(content))
})

it('房主可用 0.25 至 4 倍速，非法倍速或进度不广播、不推进序号', () => {
  const { owner, room, emit } = setup()
  const command: PlaybackCommand = {
    revision: room.media.revision,
    kind: 'play',
    state: 'playing',
    timestamp: 0,
    rate: 1,
  }
  for (const rate of [0.24, 4.01, NaN, Infinity])
    owner.send('playback_command', { ...command, rate })
  for (const timestamp of [-1, NaN, Infinity])
    owner.send('playback_command', { ...command, timestamp })
  expect(room.media.playback?.sequence).toBe(0)
  expect(room.messages).toEqual([])
  expect(emit).not.toHaveBeenCalled()

  for (const [rate, sequence] of [
    [0.25, 1],
    [4, 2],
  ]) {
    owner.send('playback_command', { ...command, rate })
    expect(room.media.playback).toMatchObject({ rate, sequence })
    expect(emit).toHaveBeenCalledWith(
      'playback_updated',
      expect.objectContaining({ rate, sequence }),
    )
  }
})

it('A5 迟到的跟随状态和旧序号心跳不改变当前版本', () => {
  const { owner, member, room, guest } = setup()
  const revision = room.media.revision
  member.send('update_follow_state', { revision, status: 'following' })
  member.send('update_follow_state', {
    revision: revision - 1,
    status: 'paused',
  })
  expect(guest.followState).toBe('following')
  const command = { revision, state: 'playing', rate: 2, timestamp: 4 }
  owner.send('playback_command', { ...command, kind: 'play' })
  owner.send('playback_command', { ...command, kind: 'pause', state: 'paused' })
  for (const afterSequence of [undefined, 1, 3]) {
    owner.send('playback_command', {
      ...command,
      kind: 'heartbeat',
      afterSequence,
    })
    expect(room.media.playback).toMatchObject({ sequence: 2, state: 'paused' })
  }
})

it('在线首帧时长为零或无效时继续等待，收到有效时长后才广播可播', async () => {
  const { owner, member, room, guest, identify, emit } = setup()
  await owner.request('select_video', await identify())
  const { revision } = room.media
  emit.mockClear()
  for (const duration of [0, -1, NaN, Infinity])
    member.send('online_ready', { revision, duration })
  expect(guest.playbackStatus).toBe('loading')
  expect(emit).not.toHaveBeenCalled()

  member.send('online_ready', { revision, duration: 21 })
  expect(guest.playbackStatus).toBe('ready')
  expect(emit).toHaveBeenCalledExactlyOnceWith('user_updated', {
    id: guest.id,
    alias: 'B',
    clientId: guest.clientId,
    username: guest.username,
    roomId: room.id,
    matchedRevision: revision,
    playbackStatus: 'ready',
  })
})

it('P1-08 在线房主故障只冻结一次，单个成员失败不影响放映', async () => {
  const { owner, member, room, identify, emit } = setup()
  await owner.request('select_video', await identify())
  const { revision } = room.media
  const failure = { revision, duration: null }
  owner.send('online_ready', { revision, duration: 30 })
  owner.send('playback_command', {
    revision,
    kind: 'play',
    state: 'playing',
    timestamp: 5,
    rate: 2,
  })
  room.playbackAt = performance.now() - 1000
  emit.mockClear()
  member.send('online_ready', failure)
  expect(room.media.playback?.state).toBe('playing')
  owner.send('online_ready', failure)
  owner.send('online_ready', failure)
  expect(room.media.playback?.timestamp).toBeGreaterThanOrEqual(7)
  expect(room.media.playback?.state).toBe('waiting')
  expect(
    emit.mock.calls.filter(([event]) => event === 'playback_updated'),
  ).toHaveLength(1)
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
  const warns = vi.mocked(console.warn).mock.calls.length
  const late = owner.request('identify_video', link)
  const next = identify()
  await Promise.all([late, next])
  expect(console.warn).toHaveBeenCalledTimes(warns)
  expect(s.events.filter(e => e.kind === 'sourceFailed')).toHaveLength(2)
  expect(s.events.filter(e => e.kind === 'media')).toHaveLength(1)
})

it('房主网络出错后，收到首帧仍等待恢复播放，重复心跳只记一次恢复', async () => {
  vi.useFakeTimers()
  const { room, owner, identify } = setup()
  await owner.request('select_video', await identify())
  const { revision } = room.media
  const session = screening(room)
  const ready = { revision, duration: 21 }
  const play = { revision, state: 'playing', timestamp: 5, rate: 1 }
  owner.send('online_ready', ready)
  owner.send('playback_command', { ...play, kind: 'play' })
  owner.send('playback_command', { ...play, kind: 'waiting', state: 'waiting' })
  owner.send('online_ready', { revision, duration: null })
  const resumeEvents = () => session.events.filter(e => e.kind === 'resumed')
  vi.advanceTimersByTime(9000)
  session.tick(Date.now())
  owner.send('online_ready', ready)
  expect(room.media.playback?.state).toBe('waiting')
  expect(resumeEvents()).toEqual([])
  vi.advanceTimersByTime(1500)
  session.tick(Date.now())
  expect(
    session.events.filter(e => e.kind === 'missing' || e.kind === 'buffering'),
  ).toEqual([])
  owner.send('playback_command', { ...play, kind: 'restore' })
  owner.send('playback_command', {
    ...play,
    kind: 'heartbeat',
    afterSequence: 3,
  })
  expect(room.media.playback?.sequence).toBe(4)
  expect(resumeEvents()).toMatchObject([{ member: 'A', elapsed: 10500 }])
  expect(session.summary.together).toBeNull()
})

it.each([false, true])(
  '房主首帧后一直没有新心跳，缺报从首帧起算，故障中收到等待命令 %s',
  async waiting => {
    vi.useFakeTimers()
    const { room, owner, identify } = setup()
    await owner.request('select_video', await identify())
    const { revision } = room.media
    const session = screening(room)
    const play = { revision, state: 'playing', timestamp: 5, rate: 1 }
    owner.send('online_ready', { revision, duration: 21 })
    owner.send('playback_command', { ...play, kind: 'play' })
    owner.send('online_ready', { revision, duration: null })
    if (waiting) {
      owner.send('playback_command', {
        ...play,
        kind: 'waiting',
        state: 'waiting',
      })
      expect(room.media.playback?.sequence).toBe(3)
    }
    vi.advanceTimersByTime(9000)
    owner.send('online_ready', { revision, duration: 21 })
    const gaps = () =>
      session.events.filter(e => e.kind === 'missing').map(e => e.outcome)
    vi.advanceTimersByTime(7999)
    session.tick(Date.now())
    expect(gaps()).toEqual([])
    expect(session.live(false).missing).toBe(false)
    vi.advanceTimersByTime(1)
    expect(session.live(false).missing).toBe(true)
    session.tick(Date.now())
    expect(gaps()).toEqual(['started'])
    owner.send('playback_command', { ...play, kind: 'restore' })
    expect(gaps()).toEqual(['started', 'recovered'])
    expect(session.live(false).missing).toBe(false)
    expect(session.events.some(e => e.kind === 'resumed')).toBe(false)
  },
)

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
  member.send('update_follow_state', { revision, status: 'following' })
  const base = { revision, sessionId: s.id, seq: 1 }
  const retry = {
    ...base,
    kind: 'stream',
    state: 'retry',
    error: 'decode',
  } as const
  s.report(guest, retry)
  expect(itemAt(s.live(false).members, 1).recovery).toBeUndefined()
  member.send('online_ready', { revision, duration: null })
  s.report(guest, { ...retry, revision: revision - 1 })
  s.report(guest, { ...retry, error: 'https://private' as 'decode' })
  expect(itemAt(s.live(false).members, 1).error).toBeUndefined()
  s.report(guest, { ...retry, state: 'refreshing' })
  s.report(guest, { ...retry, state: 'decoding' })
  expect(itemAt(s.live(false).members, 1)).toMatchObject({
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
  expect(itemAt(s.live(false).members, 1).recovery).toBeUndefined()
  expect(s.summary.together).toBeNull()
  vi.advanceTimersByTime(2000)
  s.report(guest, { ...base, kind: 'player', issue: null, playing: true })
  expect(
    s.events.some(e => e.kind === 'resumed' || e.kind === 'together'),
  ).toBe(false)
  owner.send('playback_command', {
    revision,
    state: 'playing',
    timestamp: 18,
    kind: 'heartbeat',
    rate: 1,
    afterSequence: room.media.playback!.sequence,
  })
  s.report(guest, {
    ...base,
    seq: 2,
    kind: 'player',
    issue: null,
    playing: true,
  })
  expect(s.events).toContainEqual(
    expect.objectContaining({ kind: 'resumed', member: 'B', elapsed: 10000 }),
  )
  expect(JSON.stringify(s.live(false))).not.toContain('private')
  member.send('online_ready', { revision, duration: null })
  s.resetPlayback()
  expect(itemAt(s.live(false).members, 1).issue).toBe('playError')
  member.send('online_ready', { revision, duration: 22 })
  const command = { revision, timestamp: 10, rate: 1 }
  owner.send('playback_command', { ...command, kind: 'pause', state: 'paused' })
  vi.advanceTimersByTime(60000)
  owner.send('playback_command', { ...command, kind: 'play', state: 'playing' })
  s.report(guest, { ...base, kind: 'player', issue: null, playing: true })
  expect(s.events.filter(e => e.kind === 'resumed')).toHaveLength(1)
})

it('哔哩哔哩网络：只记录状态变化，自动恢复与实际手动重试分别计数', async () => {
  const { owner, member, guest, room, identify } = setup()
  await owner.request('select_video', await identify())
  const { revision } = room.media
  const s = screening(room)
  const base = { kind: 'stream', revision, sessionId: s.id, seq: 1 } as const
  for (const manual of [false, true]) {
    member.send('online_ready', { revision, duration: null })
    s.report(guest, { ...base, state: 'refreshing', error: 'noProgress' })
    s.report(guest, { ...base, state: 'decoding' })
    if (manual) {
      s.report(guest, { ...base, state: 'retry', error: 'frameTimeout' })
      expect(s.live(false).members[1]).toMatchObject({
        recovery: 'retry',
        error: 'frameTimeout',
      })
      for (let i = 0; i < 100; i++)
        s.report(guest, { ...base, state: 'refreshing' })
      s.report(guest, { ...base, state: 'decoding' })
    }
    member.send('online_ready', { revision, duration: 21 })
    expect(s.live(false).attention).toBe(false)
  }
  expect(s.events.filter(e => e.kind === 'manualRetry')).toHaveLength(1)
  expect(s.events.find(e => e.kind === 'address')?.error).toBe('noProgress')
  expect(
    s.events
      .filter(e => e.kind === 'playError' && e.outcome === 'recovered')
      .map(e => e.result),
  ).toEqual(['automatic', 'manual'])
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
    repeatedMembers: 0,
  })
  window.failed('s1:B', start + 120000)
  expect(window.read(start + 120000).repeatedMembers).toBe(1)
  expect(window.read(start + 600000).repeatedMembers).toBe(0)
  expect(itemAt(window.read(start + 600000).requests, 0).total).toBe(0)
  expect(window.read(start + 720000)).toMatchObject({
    affectedMembers: 0,
    recoveries: 0,
  })
})

describe('B 站合集与分 P 连播', () => {
  const episodes = ['第一集', '第二集', '第三集'].map((title, i) => ({
    title,
    bvid: i === 1 ? id : 'BV1LPdemo00' + (i + 1),
    cid: i === 1 ? 123 : 200 + i,
    page: { page: 1, duration: 45 },
  }))
  const season = {
    title: '合集',
    ep_count: 3,
    sections: [
      { episodes: episodes.slice(0, 1) },
      { episodes: episodes.slice(1) },
    ],
  }
  const ended = (revision: number) => ({
    revision,
    state: 'ended',
    kind: 'ended',
    timestamp: 45,
    rate: 1.25,
  })
  const command = (revision: number) => ({
    revision,
    sequence: 1,
    action: 'advance',
  })
  it('没有 page 的单 P 目录沿用 arc 时长，保留有效封面并丢弃过长封面，选集仍按 CID 核实', async () => {
    const { owner, fetch, room } = setup()
    const compact = episodes.map(({ bvid, cid, title }, i) => ({
      bvid,
      cid,
      title,
      arc: {
        duration: 45 + i,
        pic:
          'http://i0.hdslb.com/' +
          (i === 1 ? 'x'.repeat(512) : 'cover') +
          '.jpg',
      },
    }))
    fetch.mockResolvedValueOnce(
      json({
        ...view,
        ugc_season: { ...season, sections: [{ episodes: compact }] },
      }),
    )
    const result = await owner.request<{ candidate: VideoCandidate }>(
      'identify_video',
      link,
    )
    if (!result.success) throw Error(result.error)
    const list = result.candidate.collection!
    expect(list.index).toBe(1)
    expect(list.episodes[0]).toMatchObject({
      part: { id: 'p1', durationSeconds: 45 },
      coverUrl: 'https://i0.hdslb.com/cover.jpg',
    })
    expect(list.episodes[1]).not.toHaveProperty('coverUrl')
    fetch.mockResolvedValueOnce(
      json({
        ...view,
        bvid: episodes[0]!.bvid,
        pages: [{ ...view.pages[0], cid: 200 }],
      }),
    )
    expect(
      await owner.request('select_video', {
        candidateId: result.candidate.candidateId,
        episodeIndex: 0,
        partId: 'p1',
        revision: room.media.revision,
      }),
    ).toEqual({ success: true })
    expect(fetch.mock.lastCall?.[0]).toContain('&cid=200&')
    expect(room.media.source).toMatchObject({ videoId: episodes[0]?.bvid })
  })
  it('合集其他集只有 P1，不能沿用原视频的 P2，重选后仍可从原集连播', async () => {
    const { owner, fetch, room } = setup()
    fetch.mockResolvedValueOnce(json({ ...view, ugc_season: season }))
    const result = await owner.request<{ candidate: VideoCandidate }>(
      'identify_video',
      link,
    )
    if (!result.success) throw Error(result.error)
    const request = {
      candidateId: result.candidate.candidateId,
      revision: room.media.revision,
    }
    expect(
      await owner.request('select_video', {
        ...request,
        episodeIndex: 0,
        partId: 'p2',
      }),
    ).toMatchObject({
      success: false,
      code: 'part_missing',
    })
    expect(fetch).toHaveBeenCalledOnce()
    expect(room.media).toMatchObject({
      revision: request.revision,
      source: { kind: 'file', file: film },
    })
    expect(
      await owner.request('select_video', {
        ...request,
        partId: 'p1',
        continuous: true,
      }),
    ).toEqual({ success: true })
    expect(room.media.source).toMatchObject({
      videoId: id,
      series: { index: 1, nextTitle: '第三集' },
    })
  })

  it('只对房主返回完整有序目录；其他集仍复核详情和付费限制', async () => {
    const { owner, fetch, room } = setup()
    fetch.mockResolvedValueOnce(json({ ...view, ugc_season: season }))
    const result = await owner.request<{ candidate: VideoCandidate }>(
      'identify_video',
      link,
    )
    if (!result.success) throw Error(result.error)
    const { collection, candidateId } = result.candidate
    expect(collection?.index).toBe(1)
    expect(collection?.episodes.map(item => item.title)).toEqual([
      '第一集',
      '第二集',
      '第三集',
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
    const choice = {
      candidateId,
      revision: room.media.revision,
      partId: 'p1',
      episodeIndex: 0,
      continuous: true,
    }
    expect(
      await owner.request('select_video', { ...choice, episodeIndex: 5 }),
    ).toMatchObject({ success: false })
    fetch.mockResolvedValueOnce(json({ ...view, rights: { pay: 1 } }))
    expect(await owner.request('select_video', choice)).toMatchObject({
      code: 'unsupported_source',
    })
    expect(room.media.source?.kind).toBe('file')
    fetch.mockResolvedValueOnce(
      json({ ...view, pages: [{ ...view.pages[0], cid: 200 }] }),
    )
    expect(await owner.request('select_video', choice)).toEqual({
      success: true,
    })
    expect(room.media.source).toMatchObject({
      videoId: episodes[0]?.bvid,
      series: { index: 0, nextTitle: '第二集', total: 3 },
    })
    expect(JSON.stringify(room.media)).not.toContain('第三集')
  })
  it.each([
    ['集数不足', { ...season, ep_count: 5 }],
    [
      '章节中缺少分集列表',
      { ...season, sections: [season.sections[0], {}, season.sections[1]] },
    ],
    [
      '分集与分 P 的 CID 不一致',
      {
        ...season,
        sections: [
          {
            episodes: [
              { ...episodes[0], page: { ...episodes[0]!.page, cid: 999 } },
              ...episodes.slice(1),
            ],
          },
        ],
      },
    ],
    [
      '目录缺少当前视频',
      {
        ...season,
        ep_count: 2,
        sections: [{ episodes: [episodes[0], episodes[2]] }],
      },
    ],
  ])('合集%s时只允许播放原片，不能把异常目录用于连播', async (_, catalogue) => {
    const { owner, fetch, room } = setup()
    fetch.mockResolvedValueOnce(
      json({
        ...view,
        pages: view.pages.slice(0, 1),
        ugc_season: catalogue,
      }),
    )
    const result = await owner.request<{ candidate: VideoCandidate }>(
      'identify_video',
      link,
    )
    if (!result.success) throw Error(result.error)
    expect(result.candidate.collection).toBeUndefined()
    const arg = {
      candidateId: result.candidate.candidateId,
      partId: 'p1',
      revision: room.media.revision,
    }
    expect(
      await owner.request('select_video', { ...arg, continuous: true }),
    ).toMatchObject({ success: false })
    expect(await owner.request('select_video', arg)).toEqual({ success: true })
    expect(room.media.source).not.toHaveProperty('series')
  })
  it.each([
    ['合集混入其他视频', { bvid: id, pages: [{ ...view.pages[0], cid: 200 }] }],
    [
      '同一分 P 已被替换',
      { bvid: episodes[0]!.bvid, pages: [{ ...view.pages[0], cid: 999 }] },
    ],
    ['平台返回空目录', { bvid: episodes[0]!.bvid, pages: [] }],
  ] as const)(
    '选集复核时%s，不申请地址或中断原片，重新核对原 CID 后可播放',
    async (_, changed) => {
      const { owner, fetch, room } = setup()
      fetch.mockResolvedValueOnce(json({ ...view, ugc_season: season }))
      const result = await owner.request<{ candidate: VideoCandidate }>(
        'identify_video',
        link,
      )
      if (!result.success) throw Error(result.error)
      const before = structuredClone(room.media)
      const choice = {
        candidateId: result.candidate.candidateId,
        revision: before.revision,
        partId: 'p1',
        episodeIndex: 0,
      }
      fetch.mockClear()
      fetch.mockResolvedValueOnce(json({ ...view, ...changed }))
      expect(await owner.request('select_video', choice)).toMatchObject({
        success: false,
      })
      expect(room.media).toEqual(before)
      expect(fetch).toHaveBeenCalledOnce()
      // 目录重排后原 CID 现在是 P2，不可机械地播放新的 P1。
      fetch.mockResolvedValueOnce(
        json({
          ...view,
          bvid: episodes[0]!.bvid,
          pages: [view.pages[0], { ...view.pages[1], cid: 200 }],
        }),
      )
      expect(await owner.request('select_video', choice)).toEqual({
        success: true,
      })
      expect(fetch.mock.lastCall?.[0]).toContain('cid=200&')
      expect(room.media.source).toMatchObject({
        videoId: episodes[0]!.bvid,
        part: { id: 'p2' },
      })
    },
  )

  it('房主从片尾拖回正片后，即使使用最新序号也不能提前切集', async () => {
    const { owner, identify, room, fetch } = setup()
    await owner.request('select_video', {
      ...(await identify()),
      partId: 'p1',
      continuous: true,
    })
    const { revision } = room.media
    owner.send('playback_command', ended(revision))
    owner.send('playback_command', {
      ...ended(revision),
      kind: 'seek',
      state: 'paused',
      timestamp: 12,
    })
    expect(room.media.playback).toMatchObject({ sequence: 2, state: 'paused' })
    fetch.mockClear()
    expect(
      await owner.request('series_control', {
        ...command(revision),
        sequence: 2,
      }),
    ).toMatchObject({ success: false, code: 'invalid_media' })
    expect(fetch).not.toHaveBeenCalled()
    expect(room.media).toMatchObject({ revision, playback: { timestamp: 12 } })
  })
  it('停止连播校验当前播放序号，但无需等到片尾', async () => {
    const { owner, identify, room } = setup()
    await owner.request('select_video', {
      ...(await identify()),
      partId: 'p1',
      continuous: true,
    })
    const { revision } = room.media
    owner.send('playback_command', {
      ...ended(revision),
      kind: 'play',
      state: 'playing',
    })
    const stop = { revision, action: 'stop' }
    for (const sequence of [undefined, '1', 0])
      expect(
        await owner.request('series_control', { ...stop, sequence }),
      ).toMatchObject({ success: false })
    expect(room.stream?.playlist).toBeDefined()
    expect(
      await owner.request('series_control', { ...stop, sequence: 1 }),
    ).toEqual({ success: true })
    expect(room.stream?.playlist).toBeUndefined()
  })
  it('心跳已到达服务端但房主尚未收到新快照时仍能停止连播', async () => {
    const { owner, member, identify, room } = setup()
    await owner.request('select_video', {
      ...(await identify()),
      partId: 'p1',
      continuous: true,
    })
    const { revision } = room.media
    const playing = { revision, state: 'playing', rate: 1, timestamp: 5 }
    owner.send('playback_command', { ...playing, kind: 'play' })
    const stop = {
      action: 'stop',
      revision,
      sequence: room.media.playback!.sequence,
    }
    owner.send('playback_command', {
      ...playing,
      kind: 'heartbeat',
      timestamp: 7,
      afterSequence: stop.sequence,
    })
    const latest = room.media.playback
    expect(latest).toMatchObject({
      kind: 'heartbeat',
      sequence: stop.sequence + 1,
      timestamp: 7,
      state: 'playing',
    })
    expect(await member.request('series_control', stop)).toMatchObject({
      code: 'forbidden',
    })
    for (const invalid of [
      { revision: revision - 1 },
      { sequence: stop.sequence - 1 },
      { sequence: stop.sequence + 2 },
      { sequence: String(stop.sequence) },
    ])
      expect(
        await owner.request('series_control', { ...stop, ...invalid }),
      ).toMatchObject({ code: 'invalid_media' })
    expect(room.stream?.playlist).toBeDefined()
    expect(await owner.request('series_control', stop)).toEqual({
      success: true,
    })
    expect(room.stream?.playlist).toBeUndefined()
    expect(room.media.playback).toBe(latest)
    expect(room.media.revision).toBe(revision)
  })
  it('仅当前房主可在片尾推进一次；新序号与旧版本不能重复触发', async () => {
    const { owner, member, identify, room, fetch } = setup()
    const choice = await identify()
    expect(
      await owner.request('select_video', { ...choice, continuous: true }),
    ).toMatchObject({ success: false })
    await owner.request('select_video', {
      ...choice,
      partId: 'p1',
      continuous: true,
    })
    const { revision } = room.media
    const next = command(revision)
    expect(await owner.request('series_control', next)).toMatchObject({
      success: false,
    })
    owner.send('playback_command', ended(revision))
    expect(await member.request('series_control', next)).toMatchObject({
      code: 'forbidden',
    })
    expect(
      await owner.request('series_control', { ...next, sequence: 2 }),
    ).toMatchObject({ success: false })
    expect(
      await owner.request('series_control', { ...next, action: 'skip' }),
    ).toMatchObject({ success: false })
    const count = fetch.mock.calls.length
    const switching = owner.request('series_control', next)
    expect(await owner.request('series_control', next)).toMatchObject({
      success: false,
    })
    expect(await switching).toEqual({ success: true })
    expect(await owner.request('series_control', next)).toMatchObject({
      success: false,
    })
    expect(fetch.mock.calls.length - count).toBe(2)
    expect(room.media.playback).toMatchObject({
      state: 'paused',
      rate: 1.25,
      timestamp: 0,
    })
    expect(room.media.source).toMatchObject({
      part: { id: 'p2' },
      series: { index: 1, total: 2, startRevision: revision },
    })
    expect(room.stream?.playlist).toBeUndefined()
  })
  async function atEnd() {
    const context = setup()
    const { owner, identify, room } = context
    await owner.request('select_video', {
      ...(await identify()),
      partId: 'p1',
      continuous: true,
    })
    const { revision } = room.media
    owner.send('playback_command', ended(revision))
    return { ...context, next: command(revision) }
  }
  it('成员和已离房连接不能停播，未知操作不能当成下一集', async () => {
    const { owner, member, client, room, fetch, next, emit } = await atEnd()
    fetch.mockClear()
    emit.mockClear()
    for (const sender of [member, client('left')])
      expect(
        await sender.request('series_control', { ...next, action: 'stop' }),
      ).toMatchObject({ success: false, code: 'forbidden' })
    expect(
      await owner.request('series_control', { ...next, action: 'play' }),
    ).toMatchObject({ success: false, code: 'invalid_media' })
    expect(fetch).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
    expect(room.stream?.playlist).toHaveLength(2)
    expect(await owner.request('series_control', next)).toEqual({
      success: true,
    })
  })
  it('末集失败不能越界跳过，重试仍取末集，不重复加载第一集', async () => {
    const { owner, room, fetch, next } = await atEnd()
    fetch.mockResolvedValueOnce(
      json({ ...view, pages: view.pages.slice(0, 1) }),
    )
    expect(await owner.request('series_control', next)).toMatchObject({
      code: 'part_missing',
      failedIndex: 1,
    })
    fetch.mockClear()
    expect(
      await owner.request('series_control', { ...next, action: 'skip' }),
    ).toMatchObject({ success: false, code: 'part_missing' })
    expect(fetch).not.toHaveBeenCalled()
    expect(room.stream?.failedIndex).toBe(1)
    expect(await owner.request('series_control', next)).toEqual({
      success: true,
    })
    expect(room.media.source).toMatchObject({
      part: { id: 'p2' },
      series: { index: 1 },
    })
  })
  it('第一次片尾请求超时不占第二次片尾的位置，也不能显示跳过或解除新请求的互斥', async () => {
    const { owner, room, fetch, next } = await atEnd()
    const first = Promise.withResolvers<Response>()
    const second = Promise.withResolvers<Response>()
    fetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const old = owner.request('series_control', next)
    owner.send('playback_command', {
      ...ended(next.revision),
      kind: 'seek',
      state: 'playing',
      timestamp: 4,
    })
    owner.send('playback_command', ended(next.revision))
    const current = { ...next, sequence: 3 }
    const pending = owner.request('series_control', current)
    first.reject(new DOMException('超时', 'TimeoutError'))
    expect(await old).toMatchObject({ success: false, code: 'invalid_media' })
    expect(room.stream?.failedIndex).toBeUndefined()
    expect(await owner.request('series_control', current)).toMatchObject({
      code: 'busy',
    })
    second.resolve(json(view))
    expect(await pending).toEqual({ success: true })
    expect(room.media.source).toMatchObject({ part: { id: 'p2' } })
    expect(room.media.revision).toBe(next.revision + 1)
  })
  it.each(['stop', 'seek'])('等待下一集时 %s 阻止旧请求换片', async action => {
    const { owner, identify, room, fetch } = setup()
    await owner.request('select_video', {
      ...(await identify()),
      partId: 'p1',
      continuous: true,
    })
    const { revision } = room.media
    owner.send('playback_command', ended(revision))
    let finish!: (r: Response) => void
    fetch.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve
        }),
    )
    const pending = owner.request('series_control', command(revision))
    if (action === 'stop')
      expect(
        await owner.request('series_control', { ...command(revision), action }),
      ).toEqual({ success: true })
    else
      owner.send('playback_command', {
        ...ended(revision),
        state: 'playing',
        kind: 'seek',
        timestamp: 3,
      })
    finish(json(view))
    expect(await pending).toMatchObject({ success: false })
    expect(room.media.revision).toBe(revision)
    expect(room.media.source).toMatchObject({ part: { id: 'p1' } })
  })
  it('接任房主保留当前片、位置与倍速，旧房主的下一集和换址结果都不能覆盖新版本', async () => {
    const { owner, member, guest, host, identify, room, fetch, io } = setup()
    await owner.request('select_video', {
      ...(await identify()),
      partId: 'p1',
      continuous: true,
    })
    const { revision } = room.media
    member.send('online_ready', { revision, duration: 45 })
    owner.send('playback_command', ended(revision))
    const next = Promise.withResolvers<Response>()
    const address = Promise.withResolvers<Response>()
    fetch.mockReturnValueOnce(next.promise).mockReturnValueOnce(address.promise)
    const advance = owner.request('series_control', command(revision))
    const refresh = owner.request('refresh_stream', { revision, version: 1 })
    expect(room.stream?.pending).toBeDefined()
    const original = structuredClone(room.media.source)
    await promoteHost(io, room, guest)
    expect(room.stream?.pending).toBeUndefined()
    expect(room.stream?.playlist).toBeUndefined()
    expect(room.media.source).not.toHaveProperty('series')
    expect(room.media.playback).toMatchObject({
      state: 'paused',
      rate: 1.25,
      timestamp: 45,
      revision: revision + 1,
      sequence: 0,
    })
    expect(room.hostId).toBe(guest.id)
    expect([guest.matchedRevision, host.matchedRevision]).toEqual([
      revision + 1,
      revision + 1,
    ])
    next.resolve(json(view))
    address.resolve(
      json({
        ...stream,
        durl: [{ url: 'https://test.bilivideo.com/late.mp4' }],
      }),
    )
    for (const result of await Promise.all([advance, refresh]))
      expect(result).toMatchObject({ success: false, code: 'invalid_media' })
    if (original?.kind !== 'online') throw new Error('缺少连播片源')
    delete original.series
    expect(room.media.source).toEqual(original)
    expect(
      await member.request('refresh_stream', {
        revision: revision + 1,
        version: 1,
      }),
    ).toMatchObject({ success: true, stream: { version: 2 } })
  })
  it.each(['停止连播', '换成本地文件'])(
    '下一集仍在加载时%s，可立即手动选片，旧响应不能抢占或解锁新请求',
    async action => {
      const { owner, identify, room, fetch } = setup()
      await owner.request('select_video', {
        ...(await identify()),
        partId: 'p1',
        continuous: true,
      })
      const { revision } = room.media
      owner.send('playback_command', ended(revision))
      const episode = Promise.withResolvers<Response>()
      fetch.mockReturnValueOnce(episode.promise)
      const pending = owner.request('series_control', command(revision))
      const cancelled =
        action === '停止连播'
          ? await owner.request('series_control', {
              ...command(revision),
              action: 'stop',
            })
          : await owner.request('publish_file', {
              requestId: 'current',
              revision,
              file: film,
            })
      expect(cancelled.success).toBe(true)
      const original = structuredClone(room.media)
      const choice = await identify()
      const address = Promise.withResolvers<Response>()
      fetch.mockReturnValueOnce(address.promise)
      const replacement = owner.request('select_video', choice)
      episode.resolve(json(view))
      expect(await pending).toMatchObject({ code: 'invalid_media' })
      expect(room.media).toEqual(original)
      expect(await owner.request('select_video', choice)).toMatchObject({
        code: 'busy',
      })
      address.resolve(json(stream))
      expect(await replacement).toEqual({ success: true })
      expect(room.media).toMatchObject({
        revision: original.revision + 1,
        source: { kind: 'online', part: { id: 'p2' } },
      })
    },
  )
  it('下一集 CID 消失时保留原片和目录，允许房主明确跳过', async () => {
    const { owner, room, fetch } = setup()
    const three = {
      ...view,
      pages: [
        ...view.pages,
        { page: 3, cid: 789, part: '第三集', duration: 40 },
      ],
    }
    fetch.mockResolvedValueOnce(json(three))
    const r = await owner.request<{ candidate: VideoCandidate }>(
      'identify_video',
      link,
    )
    if (!r.success) throw Error(r.error)
    await owner.request('select_video', {
      candidateId: r.candidate.candidateId,
      revision: room.media.revision,
      partId: 'p1',
      continuous: true,
    })
    const { revision } = room.media
    owner.send('playback_command', ended(revision))
    fetch.mockResolvedValueOnce(
      json({ ...view, pages: view.pages.slice(0, 1) }),
    )
    expect(
      await owner.request('series_control', command(revision)),
    ).toMatchObject({ code: 'part_missing', failedIndex: 1 })
    expect(room.media.revision).toBe(revision)
    fetch.mockResolvedValueOnce(json(three))
    expect(
      await owner.request('series_control', {
        ...command(revision),
        action: 'skip',
      }),
    ).toEqual({ success: true })
    expect(room.media.source).toMatchObject({
      part: { id: 'p3' },
      series: { index: 2 },
    })
  })
})

describe('房主私下粘贴短链', () => {
  it.each([429, 503])(
    '短链返回 %i 时回报暂不可用，重试重新展开，不能缓存失败',
    async status => {
      const { owner, fetch, room } = setup()
      const input = 'https://b23.tv/fakeCode'
      fetch.mockResolvedValueOnce(new Response(null, { status }))
      expect(await owner.request('identify_video', input)).toMatchObject({
        success: false,
        code: 'source_unavailable',
      })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(room.media.source).toEqual({ kind: 'file', file: film })
      fetch.mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: link } }),
      )
      expect(await owner.request('identify_video', input)).toMatchObject({
        success: true,
        candidate: { videoId: id },
      })
      expect(fetch.mock.calls.map(([url]) => url).slice(0, 2)).toEqual([
        input,
        input,
      ])
    },
  )
  it.each(['b23.tv', 'bili2233.cn'])(
    '只向 %s 发一次 HEAD，按目标分 P 提交，短码缓存不代替新候选',
    async host => {
      const { owner, fetch, room } = setup()
      fetch.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: link + '/?share_session_id=secret&p=2' },
        }),
      )
      const input = 'https://' + host + '/fakeCode?si=secret'
      const first = await owner.request<{ candidate: VideoCandidate }>(
        'identify_video',
        input,
      )
      const second = await owner.request<{ candidate: VideoCandidate }>(
        'identify_video',
        input,
      )
      if (!first.success || !second.success) throw new Error('短链识别失败')
      expect(second.candidate).toMatchObject({
        videoId: id,
        selectedPartId: 'p2',
      })
      expect(fetch).toHaveBeenNthCalledWith(
        1,
        'https://' + host + '/fakeCode',
        expect.objectContaining({
          method: 'HEAD',
          redirect: 'manual',
          credentials: 'omit',
          signal: expect.any(AbortSignal),
        }),
      )
      expect(
        fetch.mock.calls.filter(([url]) => url.includes(host)),
      ).toHaveLength(1)
      expect(JSON.stringify([fetch.mock.calls, first, second])).not.toContain(
        'secret',
      )
      const choose = (candidateId: string) =>
        owner.request('select_video', {
          candidateId,
          partId: 'p2',
          revision: room.media.revision,
        })
      expect(await choose(first.candidate.candidateId)).toMatchObject({
        success: false,
      })
      expect(await choose(second.candidate.candidateId)).toEqual({
        success: true,
      })
      expect(room.media.source).toMatchObject({
        videoId: id,
        part: { id: 'p2' },
      })
    },
  )

  it.each([
    'http://www.bilibili.com/video/' + id,
    'https://b23.tv/second',
    'https://bili2233.cn/second',
    'https://www.bilibili.com.evil.org/video/' + id,
    'https://user@www.bilibili.com/video/' + id,
    'https://www.bilibili.com:8080/video/' + id,
    'https://www.bilibili.com/read/cv123',
    link + '?p=0',
    '/video/' + id,
    '',
  ])('短跳拒绝目标 %s，原片继续', async location => {
    const { owner, fetch, room } = setup()
    fetch.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location } }),
    )
    expect(
      await owner.request('identify_video', 'https://b23.tv/sample'),
    ).toMatchObject({ success: false })
    expect(fetch).toHaveBeenCalledOnce()
    expect(room.media.source).toMatchObject({ kind: 'file' })
  })
})

it.each([
  { role: '房主', at: 8_000, checkFirst: false },
  { role: '房主', at: 8_000, checkFirst: true },
  { role: '成员', at: 90_000, checkFirst: false },
  { role: '成员', at: 90_000, checkFirst: true },
])(
  '$role 反馈到期的同时解码失败，定时检查先到 $checkFirst，缺报以恢复未知结束',
  async ({ role, at, checkFirst }) => {
    vi.useFakeTimers()
    const { room, owner, member, identify } = setup()
    await owner.request('select_video', await identify())
    const { revision } = room.media
    const session = screening(room)
    for (const client of [owner, member])
      client.send('online_ready', { revision, duration: 21 })
    owner.send('playback_command', {
      revision,
      state: 'playing',
      timestamp: 2,
      kind: 'play',
      rate: 1,
    })
    member.send('update_follow_state', { revision, status: 'following' })
    const target = role === '房主' ? owner : member
    const alias = role === '房主' ? 'A' : 'B'
    vi.advanceTimersByTime(at)
    expect(
      session.live(false).members.find(m => m.alias === alias)?.stale,
    ).toBe(true)
    if (checkFirst) session.tick(Date.now())
    target.send('online_ready', { revision, duration: null })
    session.tick(Date.now())
    expect(
      session.events
        .filter(e => e.member === alias && e.kind === 'missing')
        .map(e => e.outcome),
    ).toEqual(['started', 'unknown'])
    expect(
      session.live(false).members.find(m => m.alias === alias),
    ).toMatchObject({ stale: false, issue: 'playError' })
  },
)

it('房主播放中解码失败触发自动等待，等待期间不把成员误报为缺报，恢复后给足新的反馈窗口', async () => {
  vi.useFakeTimers()
  const { room, owner, member, identify } = setup()
  await owner.request('select_video', await identify())
  const { revision } = room.media
  const session = screening(room)
  const ready = { revision, duration: 21 }
  for (const client of [owner, member]) client.send('online_ready', ready)
  const play = { revision, state: 'playing', timestamp: 2, rate: 1 }
  owner.send('playback_command', { ...play, kind: 'play' })
  member.send('update_follow_state', { revision, status: 'following' })
  vi.advanceTimersByTime(2000)
  owner.send('online_ready', { revision, duration: null })
  expect(room.media.playback?.state).toBe('waiting')
  const guest = () => session.live(false).members.find(m => m.alias === 'B')!
  vi.advanceTimersByTime(100_000)
  session.tick(Date.now())
  expect(guest().stale).toBe(false)
  expect(session.events.some(e => e.kind === 'missing')).toBe(false)
  owner.send('online_ready', ready)
  owner.send('playback_command', { ...play, kind: 'restore' })
  vi.advanceTimersByTime(89_999)
  expect(guest().stale).toBe(false)
  vi.advanceTimersByTime(1)
  expect(guest().stale).toBe(true)
})

it.each(['移交', '掉线'])(
  '长按时%s按临时速度结算进度，只保留原速',
  async reason => {
    const { owner, member, guest, host, room, io, emit } = setup()
    const revision = room.media.revision
    member.send('report_file_match', {
      revision,
      matched: true,
      status: 'ready',
      duration: 100,
    })
    const hold = {
      revision,
      kind: 'rate',
      state: 'playing',
      rate: 1.5,
      baseRate: 1.25,
      timestamp: 10,
    } as const
    member.send('playback_command', hold)
    for (const baseRate of [0.1, 3, NaN, 0.75, 2, '1.25'])
      owner.send('playback_command', { ...hold, baseRate })
    expect(room.media.playback?.sequence).toBe(0)
    owner.send('playback_command', hold)
    expect(emit).toHaveBeenCalledWith(
      'playback_updated',
      expect.objectContaining(hold),
    )
    room.playbackAt = performance.now() - 2000
    const saved = capture(room).media.playback
    expect(saved?.timestamp).toBeCloseTo(13, 1)
    expect(saved?.rate).toBe(1.25)
    expect(saved).not.toHaveProperty('baseRate')
    expect(room.media.playback?.rate).toBe(1.5)
    expect(room.messages).toEqual([])
    if (reason === '移交') await promoteHost(io, room, guest)
    else protectHost(io, room, host, snapshotMedia(room))
    expect(room.media.playback?.rate).toBe(1.25)
    expect(room.media.playback?.timestamp).toBeCloseTo(13, 1)
    expect(room.media.playback).not.toHaveProperty('baseRate')
  },
)
