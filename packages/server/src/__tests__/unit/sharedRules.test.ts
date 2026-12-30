import { itemAt } from '../utils/testUtils'
import { describe, expect, it } from 'vitest'
import {
  activeShareFor,
  canPlay,
  canTransferHostTo,
  emptyMedia,
  formatDuration,
  isMatched,
  mergeChatMessage,
  normalizeNickname,
  onlineSessionKey,
  sameFile,
  type ChatMessage,
  type OnlineVideo,
  type ShareMessage,
  type TransferResult,
  type User,
} from '@local-party/shared'
import {
  parseVideoInput,
  videoShare,
  pickerLink,
  inputUrl,
  parseVideoLink,
  videoUrl,
} from '@local-party/shared/videoLinks'

it('昵称按 12 个 UTF-16 码元截断，保留完整表情并去掉截断后露出的空格', () => {
  for (const [input, expected] of [
    [null, ''],
    [123, ''],
    ['  ', ''],
    ['  1234567890🎬  ', '1234567890🎬'],
    ['12345678901🎬', '12345678901'],
    ['1234567890 🎬', '1234567890'],
  ] as const) {
    const nickname = normalizeNickname(input)
    expect(nickname).toBe(expected)
    expect(normalizeNickname(nickname)).toBe(nickname)
  }
})

function share(recipient: string, state: ShareMessage['state']): ShareMessage {
  return {
    id: 'card-' + recipient,
    type: 'share',
    senderAlias: 'A',
    recipientAlias: recipient === '甲' ? 'B' : 'C',
    timestamp: 1,
    content: 'movie.mp4',
    transferId: 'transfer-' + recipient,
    sender: '房主',
    recipient,
    recipientClientId: recipient,
    size: 123,
    position: 42,
    revision: 1,
    state,
  }
}

describe('聊天中的分享卡', () => {
  it('只原位更新对应的邀请，不回退状态，不让其他传输覆盖同一张卡', () => {
    const offered = share('甲', { status: 'offered' })
    const unrelated = share('乙', { status: 'offered' })
    const original = [offered, unrelated]
    const accepted = share('甲', { status: 'accepted' })
    const next = mergeChatMessage(original, accepted)
    expect(original.map(item => item.state.status)).toEqual([
      'offered',
      'offered',
    ])
    expect(next).toEqual([accepted, unrelated])
    const completed = share('甲', { status: 'completed' })
    const other = { ...completed, transferId: 'other' }
    expect(mergeChatMessage(next, offered)).toEqual([accepted, unrelated])
    expect(mergeChatMessage(next, other)).toEqual([accepted, unrelated])
    expect(mergeChatMessage(next, completed)).toEqual([completed, unrelated])
  })

  it('首个终态生效后，迟到邀请、接受或其他结算都不能改写结果', () => {
    const results: TransferResult[] = [
      { status: 'completed' },
      { status: 'cancelled' },
      { status: 'rejected' },
      { status: 'failed', reason: '连接失败' },
    ]
    for (const result of results) {
      const final = share('甲', result)
      const history = [final]
      expect(activeShareFor(history, '甲')).toBeUndefined()
      for (const late of [
        { status: 'offered' },
        { status: 'accepted' },
        ...results,
      ] as const) {
        expect(mergeChatMessage(history, share('甲', late))).toEqual([final])
      }
    }
  })

  it('滚动历史只淘汰最早的非活动消息，接收者仍能找到各自的邀请', () => {
    const accepted = share('甲', { status: 'accepted' })
    const offered = share('乙', { status: 'offered' })
    let history: ChatMessage[] = [accepted, offered]
    for (let i = 1; i <= 110; i++) {
      history = mergeChatMessage(history, {
        id: String(i),
        type: 'text',
        alias: 'A',
        content: '消息' + i,
        memberId: 'host',
        username: '房主',
        timestamp: i,
      })
    }
    expect(history).toHaveLength(100)
    expect(itemAt(history, 2).id).toBe('13')
    expect(history.at(-1)?.id).toBe('110')
    expect(activeShareFor(history, '甲')).toEqual(accepted)
    expect(activeShareFor(history, '乙')).toEqual(offered)
    expect(activeShareFor(history, '丙')).toBeUndefined()
  })
})

describe('影片身份与播放资格', () => {
  const member: User = {
    alias: 'A',
    id: 'socket',
    clientId: 'member',
    roomId: 'ABCDE',
    username: '甲',
    followState: 'paused',
    matchedRevision: 2,
    playbackStatus: 'ready',
  }
  const file = {
    fileName: 'movie.mp4',
    fileSize: 123,
    fileHash: 'a'.repeat(64),
  }

  it('同一文件改名仍匹配，大小或完整摘要改变就不匹配', () => {
    expect(sameFile({ ...file, fileName: '副本.mp4' }, file)).toBe(true)
    expect(sameFile({ ...file, fileSize: 124 }, file)).toBe(false)
    expect(sameFile({ ...file, fileHash: 'a'.repeat(63) + 'b' }, file)).toBe(
      false,
    )
  })

  it('同片加载和失败仍算匹配，计入可播放要求当前版本已就绪，与临时暂停无关', () => {
    const media = { ...emptyMedia(2), source: { kind: 'file' as const, file } }
    expect(canPlay(member, media)).toBe(true)
    for (const playbackStatus of ['loading', 'failed'] as const) {
      const device = { ...member, playbackStatus }
      expect(isMatched(device, media)).toBe(true)
      expect(canPlay(device, media)).toBe(false)
    }
    expect(canPlay({ ...member, matchedRevision: 1 }, media)).toBe(false)
    expect(isMatched(member, emptyMedia(2))).toBe(false)
  })

  it('未确认入房不能接任房主，候场时也不例外', () => {
    expect(canTransferHostTo(member, emptyMedia())).toBe(true)
    expect(
      canTransferHostTo({ ...member, awaitingReceipt: true }, emptyMedia()),
    ).toBe(false)
  })

  it.each([
    ['playing', false],
    ['paused', true],
    ['waiting', true],
  ] as const)(
    '成员正在等待房主，房间 %s 时按当前影片就绪状态判断移交',
    (state, eligible) => {
      const media = {
        ...emptyMedia(2),
        source: { kind: 'file', file },
        playback: {
          revision: 2,
          kind: 'restore',
          state,
          rate: 1,
          timestamp: 12,
          sequence: 1,
          lastSeek: null,
          sampledAt: 100,
        },
      } as const
      const waiting = { ...member, followState: 'waiting' as const }
      expect(canTransferHostTo(waiting, media)).toBe(eligible)
      expect(canTransferHostTo({ ...waiting, matchedRevision: 1 }, media)).toBe(
        false,
      )
      expect(
        canTransferHostTo({ ...waiting, playbackStatus: 'loading' }, media),
      ).toBe(false)
    },
  )

  it('在线会话区分媒体版本、平台、视频和分集，保留标题更新和换址前的身份', () => {
    const source = {
      kind: 'online',
      player: 'native',
      provider: { id: 'bilibili', name: '哔哩哔哩' },
      videoId: 'video',
      title: '片名',
      part: { id: '1', label: '第一集', durationSeconds: 60 },
      stream: { url: 'first', version: 1 },
    } satisfies OnlineVideo
    const key = (video: OnlineVideo, revision = 2) =>
      onlineSessionKey({ ...emptyMedia(revision), source: video })
    const current = key(source)
    expect(key({ ...source, title: '新片名' })).toBe(current)
    expect(key({ ...source, stream: { url: 'new', version: 2 } })).toBe(current)
    expect(key(source, 3)).not.toBe(current)
    expect(
      key({ ...source, provider: { id: 'youtube', name: 'YouTube' } }),
    ).not.toBe(current)
    expect(key({ ...source, videoId: 'other' })).not.toBe(current)
    expect(key({ ...source, part: { ...source.part, id: '2' } })).not.toBe(
      current,
    )
    expect(onlineSessionKey(emptyMedia(2))).toBeNull()
  })
})

it.each([
  'https://www.bilibili.com',
  'https://bilibili.com',
  'http://m.bilibili.com',
])('同一 BV 使用标准链接，分 P 区分且忽略分享参数 %s', base => {
  const path = '/video/BV1PnnK61E6r'
  for (const [suffix, partId] of [
    ['', 'p1'],
    ['/?p=1', 'p1'],
    ['?x=3&p=2&p=1#t=1', 'p2'],
  ] as const) {
    const parsed = parseVideoLink(base + path + suffix)
    if (!parsed.success) throw new Error(parsed.error)
    expect(parsed).toMatchObject({
      provider: { id: 'bilibili' },
      videoId: 'BV1PnnK61E6r',
      partId,
    })
    expect(videoUrl(parsed)).toBe(
      'https://www.bilibili.com' + path + (partId === 'p1' ? '/' : '/?p=2'),
    )
    expect(parseVideoLink(videoUrl(parsed))).toEqual(parsed)
  }
})

it('分享链接按清理前的 2048 字符限长，规范化后再次解析结果一致', () => {
  const canonical = 'https://www.bilibili.com/video/BV1PnnK61E6r/?p=2'
  const full = (canonical + '#').padEnd(2048, 'a')
  const parsed = parseVideoLink(full)
  if (!parsed.success) throw new Error(parsed.error)
  expect(videoUrl(parsed)).toBe(canonical)
  expect(parseVideoLink(videoUrl(parsed))).toEqual(parsed)
  expect(parseVideoLink(full + 'a')).toMatchObject({
    success: false,
    code: 'invalid_input',
  })
})

it('播放位置按整秒显示，满一小时才显示小时', () => {
  expect(formatDuration(3599.999)).toBe('59:59')
  expect(formatDuration(3600)).toBe('01:00:00')
  expect(formatDuration(3661.9)).toBe('01:01:01')
})

describe('分享文案和选片输入', () => {
  it.each([
    [
      '【【狼人杀】觉醒守卫大战狼巫加四狼，力挽狂澜-哔哩哔哩】  https://bili2233.cn/sample1?share_source=test  ',
      'https://bili2233.cn/sample1',
    ],
    [
      '【【你听狼人杀】裸点四狼还要操心女巫，这个家没预言家真得散！-哔哩哔哩】\nhttps://b23.tv/sample2。',
      'https://b23.tv/sample2',
    ],
    [
      '（https://youtu.be/m1TNr-eqEyY?si=test&t=42）',
      'https://www.youtube.com/watch?v=m1TNr-eqEyY',
    ],
  ])('两个入口保留身份且删除分享参数 %s', (input, url) => {
    const share = videoShare(input)
    if (!share) throw new Error('未识别')
    expect(inputUrl(share.link)).toBe(url)
    expect(pickerLink(input)).toEqual(share.link)
    expect(share.appTitle).toBe(url.includes('bili') || url.includes('b23'))
  })
  it('普通文字、日志内嵌或格式损坏的链接不会触发推荐，明确分隔的有效链接才能选片', () => {
    const url = 'https://youtu.be/m1TNr-eqEyY'
    for (const draft of [
      '刚才看的片名',
      'redirect=' + url,
      'https://youtu.be：m1TNr-eqEyY',
    ]) {
      expect(videoShare(draft)).toBeUndefined()
      expect(pickerLink(draft)).toMatchObject({ success: false })
    }
    expect(videoShare('刚才看的片名：' + url)).toMatchObject({
      link: { videoId: 'm1TNr-eqEyY' },
      comment: '刚才看的片名：',
    })
  })

  it('保留评论，多个或嵌套链接不自动推荐', () => {
    const url = 'https://youtu.be/m1TNr-eqEyY'
    expect(videoShare('想看 ' + url + ' 今晚一起？')?.comment).toBe(
      '想看 今晚一起？',
    )
    for (const mixed of [url + ' ' + url, url + '?next=' + url]) {
      expect(videoShare(mixed)).toBeUndefined()
      expect(pickerLink(mixed)).toMatchObject({
        success: false,
        error: '请只保留一个视频链接',
      })
    }
    expect(videoShare('  ')).toBeUndefined()
  })
  it.each([
    'http://b23.tv/abc',
    'https://bili2233.cn.evil.org/abc',
    'https://b23.tv:8080/abc',
    'https://me@b23.tv/a',
    'https://b23.tv/../abc',
    'https://b23.tv/x%2Fy',
    'https://b23.tv/' + 'a'.repeat(33),
    'https://2333.com/abc',
  ])('拒绝非法短链 %s', input => {
    expect(parseVideoInput(input).success).toBe(false)
    expect(videoShare(input)).toBeUndefined()
  })
})
