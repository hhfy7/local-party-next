// 独立演示。场景切换不调用线上服务，消息、文件和身份均只保留在内存里。
const $ = q => document.querySelector(q)
const screens = $('#screens'),
  sheet = $('#sheet'),
  scenario = $('#scenario')
const views = [0, 1].map((_, i) => {
  const el = $('#screen').content.firstElementChild.cloneNode(true)
  el.dataset.side = i
  el.setAttribute('aria-label', i ? '朋友的屏幕' : '房主的屏幕')
  screens.append(el)
  return el
})
const sub = (i, q) => views[i].querySelector(q)
const escapeText = x =>
  String(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const button = (id, label, cls = '', attrs = '') =>
  '<button type="button" data-act="' +
  id +
  '" class="' +
  cls +
  '" ' +
  attrs +
  '>' +
  label +
  '</button>'
const pressed = on => 'aria-pressed="' + on + '"'
const mediaQuery = matchMedia('(prefers-color-scheme:dark)')
const narrow = matchMedia('(max-width:760px)')
const reduced = matchMedia('(prefers-reduced-motion:reduce)')
const prefs = { motion: !reduced.matches }
const prefsFor = [
  { theme: 'auto', bg: 'auto' },
  { theme: 'auto', bg: 'auto' },
]
const night = i =>
  prefsFor[i].theme === 'night' ||
  (prefsFor[i].theme === 'auto' && mediaQuery.matches)
const scene = i =>
  prefsFor[i].bg === 'auto' ? (night(i) ? 'night' : 'day') : prefsFor[i].bg
const filmNames = ['逐光', '潮汐', '山那边']
const sampleVideo = 'https://www.bilibili.com/video/BV1PnnK61E6r/'
const sampleInvite = code =>
  'https://local-party.example/local-party/room/' + code + '?session=demo'
const roles = ['房主', '朋友']
const statusLabels = {
  choosing: '正在选片',
  waiting: '等待房主选片',
  unmatched: '需要同一文件',
  loading: '加载中',
  ready: '可播放',
  buffering: '缓冲等待',
  blocked: '等待手动播放',
  unknown: '状态待确认',
  offline: '连接中断',
  first: '等待首播',
  failed: '加载异常',
}
const transfers = [
  '等待对方接受',
  '等待发送槽位',
  '正在连接对方',
  '正在发送',
  '等待接收结果',
  '正在确认结果',
  '视频传输完成',
  '传输失败',
  '分享已被拒绝',
  '分享已取消',
]
const recTransfers = [
  '收到视频分享',
  '等待发送槽位',
  '正在连接对方',
  '正在接收',
  '正在校验与保存',
  '文件已校验，等待房间确认',
  '视频传输完成',
  '传输失败',
  '分享已被拒绝',
  '分享已取消',
]
let s,
  side,
  dialogSide = 0,
  loadTimer
const idleTimers = []
function wakeControls(i) {
  const player = sub(i, '.movie')
  player.classList.remove('idle')
  clearTimeout(idleTimers[i])
  if (player.dataset.running !== 'true' || views[i].hidden) return
  idleTimers[i] = setTimeout(() => {
    if (
      !player.matches(':has(.controls :focus-visible)') &&
      !player.matches(':has(.controls input:active)')
    )
      player.classList.add('idle')
  }, 3000)
}
function updateControls(i, running) {
  const node = sub(i, '.movie')
  const active = String(!!running && !views[i].hidden)
  if (node.dataset.running !== active) {
    node.dataset.running = active
    wakeControls(i)
  }
}
const art = makeScreeningArt(
  views,
  prefs,
  i => (i && (s?.paused || s?.issues[1]) ? s.frozen : s?.time || 0),
  advance,
)
function base() {
  return {
    code: '',
    room: '周末放映室',
    names: ['小林', '阿禾'],
    count: 1,
    page: 'create',
    opened: false,
    pick: null,
    reading: null,
    joined: false,
    first: false,
    source: null,
    ready: [false, false],
    issues: ['', ''],
    offline: false,
    paused: false,
    frozen: 0,
    playing: false,
    time: 0,
    queue: [],
    messages: [],
    draft: ['', ''],
    plain: [false, false],
    tab: ['chat', 'chat'],
    expanded: [false, false],
    hide: [false, false],
    fileTransfers: [],
    series: 0,
    confirm: null,
  }
}
function start(which) {
  clearTimeout(loadTimer)
  screens
    .getAnimations({ subtree: true })
    .forEach(animation => animation.cancel())
  screens.querySelectorAll('.response,.arrival span').forEach(el => el.remove())
  sheet.close()
  document.querySelector('.enlarged')?.classList.remove('enlarged')
  cancelTap()
  views.forEach(v => {
    v.querySelector('.entry').replaceChildren()
    v.querySelector('.source-dock').hidden = true
  })
  s = base()
  side = 0
  scenario.value = which
  if (which === 'invite' || which === 'expired' || which === 'ended') {
    s.code = 'PA2V7'
    s.page = which
    side = 1
  } else if (which !== 'home') {
    s.page = 'room'
    s.code = 'PA2V7'
    s.joined = true
    s.count = 2
    if (which === 'recommend') {
      side = 1
      s.draft[1] = sampleVideo
    }
    if (which === 'invitation') {
      s.draft[0] = sampleInvite('X8K2J')
    }
    if (which === 'failed')
      s.messages = [
        {
          time: '20:12',
          by: 1,
          type: 'video',
          kind: 'online',
          name: '逐光',
          platform: '哔哩哔哩',
          failed: true,
        },
      ]
    if (which === 'handoff' || which === 'recover') {
      s.source = {
        name: which === 'recover' ? '逐光.mp4' : '逐光',
        kind: which === 'recover' ? 'file' : 'online',
      }
      s.ready = [true, true]
      s.time = 4
      s.queue = [{ name: '潮汐', kind: 'online' }]
      if (which === 'recover') {
        s.offline = true
        s.ready[0] = false
        s.wasHost = true
      }
    }
    if (which === 'series') {
      s.source = { name: '逐光', kind: 'online' }
      s.ready = [true, true]
      s.time = 8
      s.series = 1
      s.queue = [{ name: '海风', kind: 'online' }]
    }
    if (which === 'queue' || which === 'waiting') {
      s.source = { name: filmNames[0], kind: 'online' }
      s.ready = [true, true]
      s.time = which === 'queue' ? 9 : 4
      if (which === 'queue')
        s.queue = [
          movieFromText(sampleVideo + '?p=2'),
          movieFromText(sampleVideo + '?p=3'),
          { kind: 'file', name: '海风.mp4', size: '1 GB' },
        ]
      else {
        s.issues[1] = 'buffering'
        s.frozen = s.time
        s.playing = true
      }
    }
    if (which === 'transfer' || which === 'share') {
      s.source = { name: '逐光.mp4', kind: 'file' }
      s.ready = [true, false]
      if (which === 'transfer') {
        s.count = 4
        s.names.push('阿宁', '苏苏')
        s.ready.push(false, false)
        s.issues.push('', '')
        s.fileTransfers = [
          { id: 2, phase: 3, progress: 75 },
          { id: 3, phase: 3, progress: 25 },
          { id: 1, phase: 1, progress: 0 },
        ]
      } else {
        s.fileTransfers = [{ id: 1, phase: 0, progress: 0 }]
        side = 1
      }
    }
  }
  if (narrow.matches && side === 'both') side = 0
  render()
}
function stats() {
  if (s.offline) return '重连中'
  return s.source
    ? s.ready.slice(0, s.count).filter(Boolean).length +
        '/' +
        s.count +
        ' 可播放'
    : s.count + '/7'
}
function status(i) {
  if (s.offline) return i === 0 ? '连接中断' : '状态待确认'
  if (!s.source) return i ? statusLabels.waiting : statusLabels.choosing
  if (s.issues[i]) return statusLabels[s.issues[i]]
  if (!s.ready[i])
    return s.source.kind === 'file'
      ? statusLabels.unmatched
      : statusLabels.loading
  if (s.time >= 12) return '已结束'
  if (i === 1 && s.paused) return '临时暂停'
  if (!i) return s.playing ? '播放中' : s.time ? '房间已暂停' : '已选片'
  if (s.issues[0] === 'buffering') return '等待房主'
  return s.playing ? '跟随房主' : '等待房主'
}
function guide() {
  let text = '',
    items = ''
  const ex = (id, str) => button(id, str)
  if (s.page === 'create' || s.page === 'join') {
    text =
      s.page === 'create'
        ? '首页 · 创建成功后才有房间号。'
        : '加入已有房间 · 演示房间号 PA2V7。'
    items =
      (s.page === 'create' ? ex('pickDemo', '试用样片') : '') +
      ex('jumpInvite', '模拟打开邀请')
  } else if (s.page !== 'room') {
    text =
      s.page === 'ended'
        ? '旧链接 · 原场次已结束。'
        : '朋友视角 · 打开邀请链接，加入已创建的房间。'
    items = s.page === 'ended' ? '' : ex('autoJoin', '模拟已记昵称')
  } else {
    const i = side === 1 ? 1 : 0
    text =
      '模拟视角 · ' +
      (side === 'both'
        ? '两台设备独立显示，分别操作。'
        : roles[i] + ' ' + s.names[i])
    if (s.wasHost && s.offline) {
      text += ' · 房主意外断开，暂停并保留身份 60 秒。'
      items = ex('backIn', '模拟回到原房间') + ex('timeout', '模拟保护期结束')
    } else if (!s.joined) {
      text += ' · 已建房。可邀请朋友，也可以先选片。'
      items += ex('addGuest', '模拟朋友加入')
    } else if (
      s.fileTransfers.length &&
      s.fileTransfers.some(x => x.phase < 6)
    ) {
      const t = s.fileTransfers.find(x => x.id === 1)
      text +=
        ' · 模拟直传　' +
        s.fileTransfers.filter(x => x.phase === 1).length +
        ' 人排队 / ' +
        s.fileTransfers.filter(x => x.phase >= 2 && x.phase <= 5).length +
        ' 人占用通道 / ' +
        s.fileTransfers.filter(x => x.phase === 6).length +
        ' 人传完'
      if (t?.phase === 0) {
        if (side === 0) items += ex('recipient', '切到接收方')
        else text += ' · 在聊天卡上接受或拒绝。'
      } else {
        if (s.fileTransfers.some(x => x.recovering)) {
          items +=
            ex('resumeLink', '原通道恢复') + ex('interrupt', '通道已关闭')
        } else {
          items += ex('nextTransfer', '推进传输一步')
          if (s.fileTransfers.some(x => x.phase === 3))
            items += ex('shortBreak', '模拟短断')
        }
        if (
          !s.fileTransfers.some(x => x.recovering) &&
          s.fileTransfers.some(x => x.phase === 3)
        )
          items += ex('interrupt', '模拟中断')
      }
    } else if (scenario.value === 'waiting' && s.source?.kind === 'online') {
      text += ' · 改变一端的状态，看另一端如何回应。'
      items =
        ex('issue:guest', '朋友缓冲') +
        ex('issue:host', '房主缓冲') +
        ex('issue:block', '需手动播放') +
        ex('issue:error', '加载失败') +
        ex('issue:lost', '断线') +
        ex('issue:ok', '恢复')
    } else {
      if (scenario.value === 'handoff')
        text += ' · 在对方那一行点「移交」，手机先点「成员」。'
      else if (scenario.value === 'recover' && s.wasHost)
        text += ' · 重开原件，校验后从原进度继续。'
      else if (scenario.value === 'recommend' && !s.messages.length)
        text += ' · 示例链接已填在聊天框，可点发送。'
      else if (scenario.value === 'series')
        text += ' · 连播优先，房主可停止。待播单独保留。'
      else if (scenario.value === 'invitation')
        text += ' · 站内邀请卡为候选设计。'
      else if (scenario.value === 'queue')
        text +=
          side === 1
            ? ' · 待播由房主私下管理。'
            : ' · 播放至片尾，或打开「待播」调整顺序。'
      else if (
        s.messages.some(m => m.type === 'video') &&
        side === 1 &&
        !s.source
      )
        text += ' · 推荐已送达，切到房主视角可处理。'
      if (scenario.value === 'home') {
        if (side === 1) {
          text = '朋友视角 · 可聊天或发一条推荐。'
          items = ex('sampleVideo', '试发推荐') + ex('sampleInvite', '试发邀请')
        } else if (!s.source) {
          text = '可直接粘贴链接，也可以用样片体验开播。'
          items =
            ex('pickDemo', '试用样片') + ex('friendSuggest', '朋友推荐一部')
        } else if (s.source.kind === 'online' && s.issues[1] === 'first') {
          text = '朋友需要先点一次「开启跟随」。'
          items = ex('seeGuest', '切至朋友')
        } else if (s.source.kind === 'online' && s.issues[1] === 'loading') {
          text = '正在模拟朋友加载影片。'
        } else {
          text = '可随时切换视角，保留放映进度。'
          items =
            s.source.kind === 'online' && s.playing
              ? ex('guestPause', s.paused ? '朋友继续看' : '朋友临时暂停')
              : ex('seeGuest', '查看朋友画面')
        }
      } else {
        items =
          ex('sampleVideo', '填入视频链接') + ex('sampleInvite', '填入邀请链接')
        if (!s.source && side !== 1) items += ex('pickDemo', '试用样片')
      }
      if (
        s.source &&
        !s.ready[1] &&
        s.source.kind === 'online' &&
        s.issues[1] === 'loading'
      )
        items += ex('finishLoad', '完成加载')
    }
  }
  $('#guide').textContent = text
  if ($('#extra').dataset.items !== items) {
    $('#extra').dataset.items = items
    $('#extra').innerHTML = items
    $('#extra').scrollLeft = 0
  }
  $('#roles').hidden = s.page !== 'room' || !s.joined
  for (const b of $('#roles').children) {
    b.hidden = b.dataset.view === 'both' && narrow.matches
    b.setAttribute('aria-pressed', String(b.dataset.view === String(side)))
  }
}
function entry(i) {
  const invite = s.page === 'invite' || s.page === 'expired',
    create = s.page === 'create'
  if (s.page === 'ended')
    return (
      '<h2>原场次已结束</h2><p>请让朋友重新发送邀请。</p>' +
      button('home', '返回首页', 'primary')
    )
  const info = invite
    ? button('home', '← 返回首页', 'more') +
      '<h2>加入房间 ' +
      escapeText(s.code) +
      '</h2><small>你已打开一条放映邀请</small>'
    : '<div class="entry-nav">' +
      button('create', '创建房间', '', pressed(create)) +
      button('join', '加入房间', '', pressed(!create)) +
      '</div>'
  const field = (label, id, value = '', hint = '') =>
    '<label>' +
    label +
    '<input data-field="' +
    id +
    '" autocomplete="off" maxlength="' +
    (id === 'nick' ? 12 : id === 'address' ? 1024 : 30) +
    '" placeholder="' +
    hint +
    '" value="' +
    escapeText(value) +
    '"></label>'
  return (
    info +
    (!invite && !create
      ? field(
          '房间号或邀请链接',
          'address',
          s.address || '',
          '5 位房间号或邀请链接',
        )
      : '') +
    field('你的昵称', 'nick', s.names[i], '例如：Jack') +
    (create
      ? button('pick', '粘贴链接', 'lite quick-mobile') +
        '<div class="home-picker" hidden></div>'
      : '') +
    (!invite
      ? button(
          'more',
          (s.opened ? '⌄ ' : '› ') +
            (create ? '房间名和密码' : '房间密码') +
            '　可选',
          'more',
          'aria-expanded="' + s.opened + '"',
        )
      : '') +
    (create && s.opened
      ? field('房间名称', 'room', s.customName || '', '我的放映室')
      : '') +
    (s.page === 'invite' && s.protected
      ? '<small class="ready">使用免密邀请 · 模拟凭据有效</small>'
      : s.opened || invite
        ? '<label>房间密码<input type="password" data-field="password" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="仅示例，请勿输入真实密码"></label>'
        : '') +
    (s.page === 'expired'
      ? '<p class="error">免密邀请已失效，请输入房间密码。演示用 1234。</p>'
      : '') +
    '<div class="error" role="alert" hidden></div>' +
    button(
      'submit',
      create ? pickerLabel() : '进入房间　→',
      'primary',
      s.names[i].trim() ? '' : 'disabled',
    ) +
    button('privacy', '入房后会自动上报什么？', 'info')
  )
}
function head(i) {
  const room = s.page === 'room'
  sub(i, '.room-name').innerHTML = room
    ? '<b>' +
      escapeText(s.room) +
      '</b><small>房间号 ' +
      s.code +
      '<span class="mobile-count"> · ' +
      (s.offline ? '重连中' : s.count + ' 人') +
      '</span></small>'
    : ''
  sub(i, '.tools').innerHTML =
    (room
      ? '<span class="online">' +
        (s.offline ? '正在恢复连接' : s.count + ' 人在线') +
        '</span>' +
        button('invite', '邀请', 'primary', s.offline ? 'disabled' : '')
      : s.page === 'create' || s.page === 'join'
        ? button('manage', '房间管理')
        : '') +
    button('appearance', '外观') +
    (room
      ? button('panel', s.hide[i] ? '展开侧栏' : '收起侧栏', 'toggle-panel') +
        button('leave', '离开')
      : '')
}
// 个人暂停和设备就绪可以同时成立。只在原本的影片栏里交代下一步。
function company(i) {
  if (s.offline) return '重连中'
  if (!s.joined) return '可邀请朋友加入'
  if (s.count > 2) return stats()
  if (i) {
    if (s.issues[1]) return status(1)
    if (s.paused) return '仅自己暂停'
    if (!s.ready[0]) return '等待房主重新打开'
    if (s.time >= 12) return '已结束'
    if (s.issues[0] === 'buffering') return '等待房主'
    return s.playing ? '跟随房主' : '等待房主开播'
  }
  const who = s.names[1]
  if (s.issues[1] === 'first' || s.issues[1] === 'blocked')
    return '等' + who + '点播放'
  if (s.issues[1]) return who + ' · ' + status(1)
  if (!s.ready[1]) return '等' + who + '匹配影片'
  if (s.paused) return who + ' · 临时暂停'
  if (s.time >= 12) return '已结束'
  if (s.issues[0]) return status(0)
  return s.playing ? '和' + who + '一起看' : who + '已就绪'
}
function drawStage(i) {
  const room = s.page === 'room',
    source = s.source,
    player = room && source && (s.ready[i] || source.kind === 'online'),
    active = s.fileTransfers.find(x => x.id === i && x.phase < 6)
  let title = '和朋友一起看<span>。</span>',
    actions = '',
    note = '粘贴链接或打开本地视频，同步观看。'
  if (s.page === 'create')
    note =
      '<span class="quick-desktop">拖入本地影片，或粘贴视频链接　' +
      button('pick', '粘贴链接', 'link-button') +
      '　⌘ / Ctrl + V</span><span class="quick-mobile">粘贴链接或打开本地视频，同步观看。</span>'
  if (room && !player) {
    if (!i && s.wasHost) {
      title = s.offline ? '等待房主回房' : '继续看'
      actions = s.offline
        ? button('backIn', '回到房间', 'first')
        : button('restore', '重新打开原文件', 'first')
      note = '逐光.mp4 · 00:04 / 00:12'
    } else if (!i) {
      title = '今晚看什么？'
      actions =
        button('pick', '粘贴选片', 'first') + button('local', '打开本地视频')
      note = '也可以直接粘贴链接，或把视频拖到这里'
    } else {
      title = source ? '与房主匹配影片' : '等待房主选片'
      note = source
        ? escapeText(source.name) +
          (active ? '' : ' · 本地文件需手动打开，或等房主分享。')
        : '房主确认在线影片后，这里会自动加载。'
      actions = button(
        'match',
        source ? '打开同一文件' : '选择视频文件',
        'first',
      )
      if (active)
        actions += button(
          'locate',
          active.phase === 0 ? '查看影片邀请' : '查看分享进度',
        )
    }
  }
  sub(i, '.landscape').classList.toggle('show-film', !!player)
  sub(i, '.stage').innerHTML = player
    ? ''
    : '<h1>' +
      title +
      '</h1>' +
      (actions ? '<div class="actions">' + actions + '</div>' : '') +
      '<p class="' +
      (room && !i ? 'drop-guide' : '') +
      '">' +
      note +
      '</p>'
  let media = ''
  if (player) {
    const needs = i && ['blocked', 'first'].includes(s.issues[i])
    const info = s.offline
      ? '连接中断'
      : needs
        ? '点击播放并追赶'
        : s.issues[i]
          ? status(i)
          : s.paused && i
            ? '临时暂停'
            : s.issues[0] === 'buffering' && i
              ? '等待房主'
              : ''
    sub(i, '.notice').textContent =
      info ||
      (s.series && s.series < 3 && s.time >= 7
        ? '下一集 · ' + filmNames[s.series]
        : '')
    sub(i, '.movie').classList.toggle('loading', !s.ready[i])
    const pb = sub(i, '.play')
    pb.textContent = needs
      ? '开启跟随'
      : i
        ? s.paused
          ? '播放并追赶'
          : s.playing
            ? '临时暂停'
            : '等待开播'
        : s.playing
          ? '暂停'
          : s.time >= 12
            ? '重播'
            : '播放'
    pb.disabled =
      s.offline ||
      (!s.ready[i] && !needs) ||
      s.issues[i] === 'buffering' ||
      (!!i && !s.playing && !s.paused && !needs)
    sub(i, '.seek').disabled = !!i || s.offline || !s.ready[0]
    const phase = company(i)
    media =
      '<div class="film-name"><b class="title">' +
      escapeText(source.name) +
      '</b><small class="companions" role="status" title="' +
      escapeText(phase) +
      '">' +
      escapeText(phase) +
      '</small></div>'
    if (s.series)
      media +=
        '<small>连播 · ' +
        s.series +
        '/3</small>' +
        (i ? '' : button('stopSeries', '停止连播'))
    if (!i)
      media +=
        button('change', '换片') +
        (source.kind === 'file'
          ? s.count === 2 &&
            !s.ready[1] &&
            !s.fileTransfers.some(x => x.phase < 6)
            ? button(
                'quickSend',
                '分享给' +
                  escapeText(s.names[1]) +
                  ' · ' +
                  (s.source.size || '1 GB'),
              )
            : button('sendfile', '分享影片')
          : '')
    if (s.issues[i] === 'failed') media += button('retryMedia', '重试')
  }
  if (!i && s.queue.length) media += queueButton()
  const bar = sub(i, '.media')
  const prev = bar.querySelector('.companions')?.textContent
  if (bar.dataset.template !== media) {
    bar.innerHTML = media
    bar.dataset.template = media
    const next = bar.querySelector('.companions')
    if (prev && next && prev !== next.textContent) appear(next)
  }
  updateControls(
    i,
    player &&
      s.playing &&
      !s.offline &&
      s.ready[i] &&
      !s.issues[i] &&
      !(i && s.paused),
  )
}
function canTransfer() {
  return !s.offline && (!s.source || (s.ready[1] && !s.issues[1]))
}
function members(i) {
  const count = stats()
  const previous = sub(i, '.members .meter')?.textContent
  let rows =
    '<div class="flex spread"><b>成员</b><small class="meter ' +
    (previous && previous !== count ? 'changed' : '') +
    '">' +
    count +
    '</small></div>'
  for (let n = 0; n < s.count; n++) {
    const display = status(n)
    const tone =
      s.offline || s.issues[n]
        ? 'wait'
        : s.ready[n] && !(n === 1 && s.paused)
          ? 'ready'
          : 'muted'
    const self = n === i,
      who = escapeText(s.names[n])
    const editing = self && s.editing === i
    const target = !i && n > 0 && s.count === 2
    const controls =
      target && !s.offline && !s.ask
        ? button(
            'memberOptions',
            '移交',
            'member-tools',
            !canTransfer() ? 'disabled title="对方需可播放当前影片"' : '',
          ) + button('kick', '−', 'remove', 'aria-label="移除成员 ' + who + '"')
        : ''
    const editor =
      '<div class="rename"><input maxlength="12" aria-label="昵称" value="' +
      escapeText(s.rename ?? '') +
      '">' +
      button('saveName', '✓', '', 'aria-label="保存昵称"') +
      button('cancelName', '×', '', 'aria-label="取消改名"') +
      '</div>'
    const identity =
      '<div class="member-copy"><div class="member-line">' +
      (self
        ? button('edit', who + ' ✎', 'name', 'aria-label="修改昵称"')
        : '<b>' + who + '</b>') +
      (n ? '' : '<em>房主</em>') +
      (self ? '<em>我</em>' : '') +
      '</div><small class="' +
      tone +
      '">' +
      display +
      '</small></div>'
    rows +=
      '<div class="identity"><span class="avatar">' +
      escapeText([...s.names[n]][0]) +
      '</span>' +
      (editing ? editor : identity) +
      controls +
      '</div>'
    if (target && s.ask) {
      const consequences = [
        s.source ? '保留进度并暂停。' : '',
        s.queue.length ? s.queue.length + ' 项待播将清空。' : '',
        s.series ? '停止连播。' : '',
        s.fileTransfers.some(t => t.phase < 6) ? '未完成的分享将取消。' : '',
      ].join('')
      rows +=
        '<div class="handoff"><b>将房主移交给' +
        who +
        '？</b><p>你将成为成员。' +
        consequences +
        '</p><div class="actions">' +
        button('dismissHandoff', '取消') +
        button(
          'handover',
          '确认移交',
          'primary',
          canTransfer() ? '' : 'disabled',
        ) +
        '</div></div>'
    }
  }
  const list = sub(i, '.members')
  if (list.dataset.template !== rows) {
    list.innerHTML = rows
    list.dataset.template = rows
  }
  if (s.first && !i && !views[i].hidden) {
    const row = list.querySelectorAll('.identity')[1]
    if (row?.offsetWidth) appear(row)
    else if (!s.source) arrival(i, s.names[1])
  }
  const canClear =
    !i && (s.messages.length || s.fileTransfers.some(t => t.phase >= 6))
  sub(i, '.chat-head button').hidden = !canClear
  const tab = s.tab[i]
  sub(i, 'aside').dataset.tab = tab
  const warning =
    !s.offline &&
    s.issues.findIndex(
      (x, j) => ['blocked', 'buffering', 'failed'].includes(x) && i !== j,
    )
  const tip =
    tab === 'chat' && warning !== false && warning >= 0
      ? button(
          'members',
          (s.names[warning].length > 3
            ? '1 人'
            : escapeText(s.names[warning])) +
            ' · ' +
            status(warning),
          'wait',
        )
      : '<small>' + count + '</small>'
  sub(i, '.tabs').innerHTML =
    button('chat', '聊天', '', pressed(tab === 'chat')) +
    button('members', '成员 · ' + s.count, '', pressed(tab === 'members')) +
    tip +
    (canClear && tab === 'chat'
      ? button('clear', '清空', 'clear-mobile')
      : '') +
    button(
      'expand',
      s.expanded[i] ? '⌄' : '⌃',
      'expand',
      'aria-label="' +
        (s.expanded[i] ? '还原画面' : '展开房间面板') +
        '" aria-expanded="' +
        s.expanded[i] +
        '"',
    )
  sub(i, 'aside').classList.toggle('expanded', s.expanded[i])
}
function imageCard(
  name,
  details,
  src = name === '来一起看电影吧' ? 'cover.jpg' : art.posterFor(name),
) {
  return (
    '<div class="card-top"><img class="thumb" src="' +
    src +
    '" alt=""><div><b>' +
    escapeText(name) +
    '</b><br><small>' +
    escapeText(details) +
    '</small></div></div>'
  )
}
function messageHTML(m, k, i) {
  const label =
    '<small class="msg-name"><b>' +
    escapeText(m.by === i ? '我' : s.names[m.by]) +
    '</b><span>' +
    m.time +
    '</span></small>'
  let body = ''
  if (m.type === 'text')
    body = '<div class="bubble">' + escapeText(m.body) + '</div>'
  else if (m.type === 'invite') {
    const same = s.code === m.code
    body =
      '<div class="chat-card">' +
      imageCard('来一起看电影吧', 'Local Party · 房间 ' + m.code) +
      (same
        ? '<small>已在这个房间</small>'
        : button('openInvite:' + k, '查看邀请', 'lite')) +
      '</div>'
  } else {
    const active = sameMovie(m, s.source)
    const queued = s.queue.some(x => sameMovie(x, m))
    const controls = i
      ? active
        ? '<small>' + (s.playing ? '本场正在看' : '本场已选中') + '</small>'
        : ''
      : active
        ? '<small>已在房间</small>'
        : s.confirm === k
          ? '<p>换片会清除原字幕、结束分享，全房从头暂停。</p><div class="actions">' +
            button('cancelPick', '取消') +
            button('confirm:' + k, '确认换片', 'primary') +
            '</div>'
          : '<div class="actions">' +
            (m.kind === 'online' && m.platform === '哔哩哔哩'
              ? button('episodes:' + k, '选集')
              : '') +
            button(
              'enqueue:' + k,
              queued ? '已在待播' : '加入待播',
              'lite',
              queued ? 'disabled' : '',
            ) +
            button('put:' + k, s.source ? '换片' : '放入房间', 'primary') +
            '</div>'
    body =
      '<div class="chat-card">' +
      (m.loading
        ? '正在识别…'
        : m.failed
          ? '推荐暂时加载失败 ' + button('retry:' + k, '重试', 'lite')
          : imageCard(
              m.name,
              m.platform +
                (m.part && m.platform === '哔哩哔哩' ? ' · P' + m.part : '') +
                ' · 00:12 · 样片',
            ) + controls) +
      '</div>'
  }
  return (
    '<div class="' +
    (m.by === i ? 'own' : '') +
    '" data-msg="' +
    k +
    '">' +
    label +
    body +
    '</div>'
  )
}
function fileSize(bytes) {
  const unit =
    bytes >= 2 ** 30 ? 3 : bytes >= 2 ** 20 ? 2 : bytes >= 1024 ? 1 : 0
  return (
    Number((bytes / 1024 ** unit).toFixed(1)) +
    ' ' +
    ['B', 'KB', 'MB', 'GB'][unit]
  )
}
function transferHTML(x, i) {
  const { phase, progress, id } = x
  const other = i !== 0 && i !== id
  const desc =
    other && phase > 0 && phase < 6
      ? '已接受分享'
      : other && phase === 0
        ? '等待回应'
        : (i === id ? recTransfers : transfers)[phase]
  const numeric = !other && [3, 4].includes(phase)
  let controls = ''
  if (phase === 0 && i === id)
    controls = button('accept', '接受', 'primary') + button('reject', '拒绝')
  else if (phase < 6 && !other) controls = button('cancelFile:' + id, '取消')
  else if (phase === 7 && !other)
    controls = button(
      i ? 'match' : 'retryFile:' + id,
      i ? '打开同一文件' : '重新分享',
      'lite',
    )
  const total = s.source.bytes || 2 ** 30
  const bytes = Math.round((total * progress) / 100)
  const seconds = Math.ceil((total - bytes) / (8 * 2 ** 20))
  return (
    '<div class="chat-card" data-transfer="' +
    id +
    '"><small>' +
    escapeText(s.names[0]) +
    ' → ' +
    escapeText(s.names[id]) +
    ' · ' +
    fileSize(total) +
    '</small><b>' +
    escapeText(s.source.name) +
    '</b><span class="' +
    (phase === 6 ? 'ready' : 'wait') +
    '">' +
    (x.recovering && numeric ? '网络暂时中断，正在恢复' : desc) +
    '</span>' +
    (numeric
      ? '<progress value="' +
        Math.min(99, progress) +
        '" max="100"></progress><small>' +
        Math.min(99, progress) +
        '% · ' +
        fileSize(bytes) +
        ' / ' +
        fileSize(total) +
        (phase === 3 && !x.recovering
          ? ' · 8 MB/s · 剩余 ' + seconds + ' 秒'
          : '') +
        '</small>'
      : '') +
    (numeric
      ? '<details><summary>传输详情</summary><small>示例 · 屏幕常亮 ' +
        (x.recovering ? '等待恢复' : '已申请') +
        ' · ' +
        (i ? '接收端写入' : '发送端收到写入确认') +
        ' ' +
        fileSize(bytes) +
        '</small></details>'
      : '') +
    (controls ? '<div class="actions">' + controls + '</div>' : '') +
    '</div>'
  )
}
function chat(i) {
  const box = sub(i, '.messages'),
    bottom = box.scrollHeight - box.scrollTop - box.clientHeight < 8
  const oldScroll = box.scrollTop
  const expanded = [...box.querySelectorAll('details[open]')].map(
    el => el.closest('[data-transfer]').dataset.transfer,
  )
  const oldProgress = new Map(
    [...box.querySelectorAll('[data-transfer] progress')].map(p => [
      p.closest('[data-transfer]').dataset.transfer,
      p.value,
    ]),
  )
  const html =
    s.messages.map((m, k) => messageHTML(m, k, i)).join('') +
    s.fileTransfers.map(x => transferHTML(x, i)).join('')
  if (box.dataset.template !== (html || empty)) {
    box.dataset.template = html || empty
    box.innerHTML = html || empty
    for (const id of expanded) {
      const detail = box.querySelector('[data-transfer="' + id + '"] details')
      if (detail) detail.open = true
    }
    if (prefs.motion)
      for (const p of box.querySelectorAll('[data-transfer] progress')) {
        const old = oldProgress.get(
          p.closest('[data-transfer]').dataset.transfer,
        )
        if (old && old !== p.value) {
          const end = p.value
          p.value = old
          void p.offsetWidth
          p.value = end
        }
      }
    box.scrollTop = bottom || s.scrollChat ? box.scrollHeight : oldScroll
  }
  sub(i, '.compose input').value = s.draft[i]
  sub(i, '.compose input').disabled = s.offline
  hint(i)
}
const empty =
  '<div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 18V6q0-2 2-2h12q2 0 2 2v10q0 2-2 2h-9l-5 3zM8 9h8m-8 4h6"/></svg>暂无消息，打个招呼吧！</div>'
function roomCode(value) {
  if (value === invitationKit.link()) return 'PA2V7'
  if (/^[a-z0-9]{5}$/i.test(value)) return value.toUpperCase()
  try {
    const url = new URL(value)
    if (
      url.username ||
      url.password ||
      !['https://121.43.243.165', 'https://local-party.example'].includes(
        url.origin,
      )
    )
      return
    return url.pathname
      .match(/^\/local-party\/room\/([a-z0-9]{5})\/?$/i)?.[1]
      .toUpperCase()
  } catch {
    return
  }
}
function classify(value) {
  const links = value.trim().match(/https?:\/\/[^\s]+/gi) || []
  if (links.length !== 1) return links.length > 1 ? 'multiple' : 'text'
  if (links[0] === value.trim() && roomCode(links[0])) return 'invite'
  const movie = movieFromText(value)
  if (movie) return movie.platform
  return 'text'
}
function hint(i) {
  const text = s.draft[i].trim(),
    kind = classify(text)
  const h = sub(i, '.hint')
  h.innerHTML = !text
    ? ''
    : kind === 'multiple'
      ? '多个链接将按文字发送，请单独推荐'
      : s.plain[i] || kind === 'text'
        ? '普通文字 · 全房可见'
        : (kind === 'invite' ? '放映邀请 · 仅演示' : '推荐给大家 · ' + kind) +
          button('plain', '仅发文字')
  sub(i, '.compose button').disabled = !text || s.offline
}
function render() {
  const active = document.activeElement
  const screen = active?.closest('.screen')
  const focusKey = active?.dataset.act
  const row = active?.closest('[data-transfer]')?.dataset.transfer
  const editor = active?.closest('.rename') && active
  guide()
  views.forEach((v, i) => {
    v.hidden = side !== 'both' && i !== side
    v.dataset.night = night(i)
    const room = s.page === 'room'
    v.dataset.viewer = roles[i] + ' · ' + s.names[i]
    v.classList.toggle('room', room)
    v.classList.toggle('hide-panel', room && s.hide[i])
    head(i)
    drawStage(i)
    if (room) {
      members(i)
      chat(i)
    } else if (!v.hidden) {
      const form = sub(i, '.entry')
      const password = form.querySelector('[data-field=password]')?.value
      form.innerHTML = entry(i)
      const next = form.querySelector('[data-field=password]')
      if (next && password && form.dataset.mode === s.page)
        next.value = password
      form.dataset.mode = s.page
    }
  })
  screens.classList.toggle('dual', side === 'both')
  if (s.page !== 'create' || !views[0].hidden) showPicker()
  document.body.classList.toggle('still', !prefs.motion)
  art.update(
    [scene(0), scene(1)],
    s.joined,
    s.source?.name || '逐光',
    s.playing && !s.offline && s.issues[0] !== 'buffering',
  )
  s.first = false
  s.scrollChat = false
  if (screen && !sheet.open && !active.isConnected) {
    const next = editor
      ? screen.querySelector('.rename input')
      : focusKey
        ? screen.querySelector('[data-act="' + focusKey + '"]')
        : row
          ? screen.querySelector('[data-transfer="' + row + '"] summary')
          : null
    next?.focus({ preventScroll: true })
  }
}

let dialogOpener
sheet.addEventListener('close', () => {
  if (sheet.open || document.activeElement !== document.body || !dialogOpener)
    return
  const target = sub(dialogOpener.side, '[data-act="' + dialogOpener.key + '"]')
  if (target?.offsetWidth) target.focus({ preventScroll: true })
})
sheet.addEventListener('click', event => {
  if (event.target !== sheet) return
  const rect = sheet.getBoundingClientRect()
  if (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
    sheet.close()
})
function modal(i, title, body, buttons = '', kind = 'plain') {
  if (!sheet.open)
    dialogOpener = { side: i, key: document.activeElement?.dataset?.act }
  sheet.dataset.kind = kind
  sheet.setAttribute('aria-label', title)
  sheet.classList.toggle(
    'bottom-sheet',
    kind === 'queue' || /清空|移除成员|离开|分享影片|选集|邀请朋友/.test(title),
  )
  if (s.reading) {
    s.reading = null
    showPicker()
  }
  dialogSide = i
  sheet.dataset.night = night(i)
  sheet.querySelector('.panel').innerHTML =
    '<div class="flex spread"><h2>' +
    title +
    '</h2>' +
    button('close', '✕', '', 'aria-label="关闭"') +
    '</div>' +
    body +
    (buttons ? '<div class="actions">' + buttons + '</div>' : '')
  if (!sheet.open) sheet.showModal()
  if (sheet.classList.contains('bottom-sheet'))
    sheet.querySelector('.actions [data-act=close]')?.focus()
  sheet.scrollTop = 0
}
function appearance(i) {
  const a = prefsFor[i]
  const themes = [
    ['auto', '自动'],
    ['day', '日场'],
    ['night', '夜场'],
  ]
  const backgrounds = [
    ['auto', '跟随日夜'],
    ['day', '晴海'],
    ['night', '星蚀'],
    ['wood', '山林'],
    ['coast', '海岸'],
    ['dune', '沙丘'],
  ]
  modal(
    i,
    '外观',
    '<div><p>界面主题</p><div class="flex">' +
      themes
        .map(([v, label]) =>
          button(
            'theme:' + v,
            label,
            a.theme === v ? 'chosen' : '',
            pressed(a.theme === v),
          ),
        )
        .join('') +
      '</div></div><div><div class="flex spread"><p>候场背景</p><small>仅自己可见</small></div><div class="scenes">' +
      backgrounds
        .map(([v, label]) =>
          button(
            'bg:' + v,
            '<canvas width="200" height="125"></canvas>' + label,
            v === a.bg ? 'chosen' : '',
            pressed(a.bg === v),
          ),
        )
        .join('') +
      '</div></div><small>原型新增「跟随日夜」，日场用晴海，夜场用星蚀。也可以单独选一幅背景。正式版默认山林。</small>',
    button('motion', prefs.motion ? '暂停场景动效' : '开启场景动效') +
      button('close', '完成', 'primary'),
  )
  sheet.querySelectorAll('.scenes canvas').forEach((c, k) => {
    const id = backgrounds[k][0],
      g = c.getContext('2d')
    const draw = id => {
      const img = sub(i, '[data-bg=' + id + ']')
      if (img instanceof HTMLCanvasElement || img.naturalWidth)
        g.drawImage(img, 0, 0, 200, 125)
    }
    if (id === 'auto') {
      draw('day')
      g.beginPath()
      g.rect(100, 0, 100, 125)
      g.clip()
      draw('night')
    } else draw(id)
  })
}
function invitation(i) {
  modal(
    i,
    '邀请朋友',
    '<div class="invite-print"><img alt="晴海与灯塔" src="cover.jpg"><div><b>来一起看电影吧</b><p>打开 Local Party，和朋友同步播放，边看边聊。</p></div></div>' +
      '<div class="invite-controls">' +
      button('copyInvite:link', '复制链接', 'primary') +
      button('copyInvite:card', '复制卡片', 'lite') +
      '</div>' +
      '<small class="copy-result" role="status" aria-live="polite">示例邀请 · 图文粘贴效果由聊天平台决定。复制后不会自动发送。</small>' +
      '<a href="share.html" target="_blank" rel="noopener noreferrer">查看不同平台的聊天效果 ↗</a>',
    button('fillOwn', '填入本房聊天') +
      (s.joined ? '' : button('guestLink', '模拟朋友打开', 'primary')),
  )
}
function add(movie) {
  if (!s.queue.some(m => sameMovie(m, movie))) s.queue.push(movie)
  if (movie === s.pick?.item) endPicking(false)
  sheet.close()
  render()
  const el = sub(0, '[data-act=queue]')
  if (prefs.motion && el)
    el.animate(
      [
        { transform: 'scale(.93)' },
        { transform: 'scale(1.1)' },
        { transform: 'none' },
      ],
      { duration: 360 },
    )
}
function local(file) {
  if (file && file.size === 0)
    return modal(0, '空文件', '<p>请选择一份非空视频文件。</p>')
  if (
    file &&
    !file.type.startsWith('video/') &&
    !/\.(mp4|mkv|mov|webm)$/i.test(file.name)
  )
    return modal(
      0,
      '无法选择这个文件',
      '<p>请拖入一份视频文件。</p>',
      button('local', '使用示例'),
    )
  previewCandidate({
    kind: 'file',
    name: file?.name || '逐光.mp4',
    size: file ? fileSize(file.size) : '1 GB',
    bytes: file?.size,
  })
}
function submit(i) {
  const field = sub(i, '.entry'),
    error = field.querySelector('.error[role=alert]')
  function invalid(t) {
    error.hidden = false
    error.textContent = t
  }
  const name = s.names[i].trim()
  if (!name) return invalid('请输入昵称')
  const password = field.querySelector('[data-field=password]')?.value
  if (password && !/^\d{4}$/.test(password))
    return invalid('请输入 4 位数字密码')
  if (s.page === 'expired' && password !== '1234')
    return invalid('示例密码为 1234')
  if (s.page === 'create') {
    s.code = 'PA2V7'
    s.room = s.customName?.trim() || name + '的房间'
    side = 0
    s.protected = !!password
  } else {
    if (s.page === 'join') {
      const code = roomCode((s.address || '').trim())
      if (!code) return invalid('请输入 5 位房间号或本站的邀请链接')
      if (code !== 'PA2V7')
        return invalid('本地只提供 PA2V7 示例房间，真实邀请请在正式站点打开')
      s.code = code
      s.names[1] = name
      s.names[0] = '小林'
    }
    side = 1
    addGuest(false)
  }
  if (s.previewingGuest) {
    side = 0
    s.previewingGuest = false
  }
  const quick = s.page === 'create' && s.pick?.item
  const old = sub(i, '.landscape').getBoundingClientRect()
  s.page = 'room'
  if (quick) load(quick)
  else {
    s.reading = null
    render()
    enterRoom(side, old)
  }
  if (prefs.motion) appear(sub(side, 'aside'))
}
const glide = 'cubic-bezier(.2,.8,.25,1)'
// 地平线先留在原来的位置，再按新容器的裁切比例平滑移动。文字和表单不拉伸。
function enterRoom(i, old) {
  const panel = sub(i, '.landscape')
  const now = panel.getBoundingClientRect()
  if (!prefs.motion || !old.width || !now.width) return
  const dx = old.left - now.left,
    dy = old.top - now.top
  const first =
    'inset(0 ' +
    Math.max(0, now.width - old.width) +
    'px ' +
    Math.max(0, now.height - old.height) +
    'px 0 round 16px)'
  const timing = { id: 'enter-room', duration: 390, easing: glide }
  panel.animate(
    [
      { transform: 'translate(' + dx + 'px,' + dy + 'px)', clipPath: first },
      { transform: 'none', clipPath: 'inset(0 round 16px)' },
    ],
    timing,
  )
  const image = panel.querySelector('.sky.current')
  const ratio = image.naturalWidth / image.naturalHeight
  if (ratio) {
    const scale =
      Math.max(old.width, old.height * ratio) /
      Math.max(now.width, now.height * ratio)
    const x = (old.width - scale * now.width) * 0.57
    const y = (old.height - scale * now.height) * 0.5
    image.animate(
      [
        {
          transformOrigin: '0 0',
          transform: 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')',
        },
        { transformOrigin: '0 0', transform: 'none' },
      ],
      timing,
    )
  }
  appear(sub(i, '.stage'))
}
function addGuest(refresh = true) {
  s.joined = true
  s.first = true
  s.count = 2
  if (s.source) {
    s.ready[1] = false
    s.issues[1] = s.source.kind === 'file' ? '' : 'loading'
    if (s.source.platform === 'YouTube') s.issues[1] = 'first'
    else if (s.source.kind !== 'file') waitForLoad()
  }
  if (refresh) render()
}
function formError(msg) {
  const el = sheet.querySelector('.error')
  if (el) el.textContent = msg
}
function draft(i, text) {
  s.draft[i] = text
  s.plain[i] = false
  s.tab[i] = 'chat'
  s.hide[i] = false
  render()
  sub(i, '.compose input').focus({ preventScroll: true })
}
function send(i) {
  const text = s.draft[i].trim(),
    type = classify(text)
  if (!text || s.offline) return
  if (/#token=/i.test(text))
    return modal(
      i,
      '邀请含免密凭据',
      '<p>示例聊天不展示真实凭据。请用上方「填入邀请链接」测试。</p>',
    )
  let m = {
    by: i,
    time: new Date().toTimeString().slice(0, 5),
    type: 'text',
    body: text,
  }
  if (!s.plain[i]) {
    if (type === 'invite') m = { ...m, type, code: roomCode(text) }
    if (['哔哩哔哩', 'YouTube'].includes(type)) {
      const movie = movieFromText(text)
      m = {
        ...m,
        type: 'video',
        ...movie,
        loading: true,
      }
      const batch = s
      setTimeout(() => {
        if (batch === s) {
          m.loading = false
          render()
        }
      }, 540)
    }
  }
  s.messages.push(m)
  s.draft[i] = ''
  s.plain[i] = false
  s.scrollChat = true
  render()
  for (const v of views)
    appear(v.querySelector('[data-msg="' + (s.messages.length - 1) + '"]'))
}
function arrival(i, name) {
  const slot = sub(i, '.arrival')
  const tag = document.createElement('span')
  tag.textContent = name + ' 来了'
  slot.replaceChildren(tag)
  setTimeout(() => tag.remove(), 2100)
}
function appear(row) {
  if (!prefs.motion || !row?.offsetWidth) return
  row.animate(
    [
      { transform: 'translateY(7px)', opacity: 0 },
      { transform: 'none', opacity: 1 },
    ],
    { duration: 255, easing: 'ease-out' },
  )
}
function changeIssue(which) {
  s.offline = which === 'lost'
  s.issues[0] = which === 'host' ? 'buffering' : ''
  s.issues[1] =
    which === 'guest'
      ? 'buffering'
      : which === 'block'
        ? 'blocked'
        : which === 'error'
          ? 'failed'
          : ''
  s.frozen = s.time
  s.ready[1] = !['block', 'error'].includes(which)
  if (which === 'ok' && s.time >= 12) s.playing = false
  render()
}
function finishLoad() {
  clearTimeout(loadTimer)
  if (s.source?.kind === 'online' && s.joined && s.issues[1] === 'loading') {
    s.issues[1] = ''
    s.ready[1] = true
    render()
  }
}
function waitForLoad() {
  clearTimeout(loadTimer)
  loadTimer = setTimeout(finishLoad, 1800)
}
function load(movie, auto = false, series = 0) {
  const firstSelection = !s.source
  // 快速确认选片时结束未完成的入房位移，避免将同一段位移叠到首帧上。
  for (const animation of screens.getAnimations({ subtree: true })) {
    if (animation.id === 'enter-room') animation.finish()
  }
  cancelTap()
  screens.querySelectorAll('.response,.arrival span').forEach(el => el.remove())
  s.series = series
  clearTimeout(loadTimer)
  const covers = views.map((v, i) => {
    if (auto || !prefs.motion || v.hidden) return
    if (!i && sheet.open && sheet.dataset.kind === 'queue')
      return sheet.querySelector('.still img')?.getBoundingClientRect()
    const index = s.messages.indexOf(movie)
    const card =
      !i && movie === s.pick?.item
        ? v.querySelector('.quick .thumb')
        : index >= 0
          ? v.querySelector('[data-msg="' + index + '"] .thumb')
          : null
    const rect = card?.getBoundingClientRect()
    if (!rect?.width || rect.top < 0 || rect.bottom > innerHeight) return
    // 被滚动容器裁掉、在视野外或被其他面板遮住时，不做跨区移动。
    if (
      document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      ) !== card
    )
      return
    const clip = card
      .closest('.messages,.entry,.source-card')
      ?.getBoundingClientRect()
    if (!clip || (rect.top >= clip.top && rect.bottom <= clip.bottom))
      return rect
  })
  sheet.close()
  s.ask = false
  s.editing = null
  s.pick = null
  s.reading = null
  s.source = movie
  s.time = 0
  s.frozen = 0
  if (!series || !auto) s.paused = false
  s.playing = auto
  s.confirm = null
  s.offline = false
  s.fileTransfers = []
  s.ready = Array.from({ length: Math.max(2, s.count) }, (_, j) => !j)
  s.issues = s.ready.map(() => '')
  if (!series) s.queue = s.queue.filter(x => !sameMovie(x, movie))
  if (movie.kind === 'online' && s.joined) {
    s.issues[1] = movie.platform === 'YouTube' ? 'first' : 'loading'
    if (s.issues[1] === 'loading') waitForLoad()
    for (let j = 2; j < s.count; j++) s.ready[j] = true
  }
  render()
  if (prefs.motion)
    views.forEach((v, i) => revealFilm(v, covers[i], auto, firstSelection))
}
// 遮罩只跟随画面。鼠标和触摸从按下确认的那一刻起就可操作播放器。
function revealFilm(view, from, auto, firstSelection) {
  const frame = view.querySelector('.footage')
  const to = frame.getBoundingClientRect()
  if (!to.width) return
  const anchored = from && to.top >= 0 && to.bottom <= innerHeight
  const film = view.querySelector('.movie')
  const panel = film.parentElement
  const moving = anchored && !auto
  const duration = auto ? 160 : moving ? 410 : 280
  if (firstSelection) {
    panel.classList.add('revealing')
    const background = film.animate(
      [{ backgroundColor: 'transparent' }, { backgroundColor: '#060b14' }],
      { duration, easing: glide },
    )
    background.onfinish = background.oncancel = () =>
      panel.classList.remove('revealing')
  }
  const first = moving
    ? {
        transform:
          'translate(' +
          (from.left - to.left) +
          'px,' +
          (from.top - to.top) +
          'px) scale(' +
          from.width / to.width +
          ',' +
          from.height / to.height +
          ')',
        borderRadius: '12%',
        opacity: 0.92,
      }
    : { opacity: 0, transform: auto ? 'none' : 'scale(.985)' }
  const animation = frame.animate(
    [
      first,
      {
        transform: 'none',
        borderRadius: 0,
        opacity: film.classList.contains('loading') ? 0.24 : 1,
      },
    ],
    { duration, easing: glide },
  )
  if (moving) {
    panel.classList.add('projecting')
    animation.onfinish = animation.oncancel = () =>
      panel.classList.remove('projecting')
  }
}
function advance(dt) {
  s.time = Math.min(12, s.time + dt)
  if (s.series && s.series < 3 && s.time >= 7 && s.time - dt < 7)
    views.forEach((_, i) => drawStage(i))
  if (s.time >= 12) {
    if (s.series && s.series < 3) {
      load({ name: filmNames[s.series], kind: 'online' }, true, s.series + 1)
      return
    }
    s.series = 0
    s.playing = false
    render()
    if (s.queue.length && !sheet.open && !s.pick && side !== 1) queueModal(true)
  }
}
function play(i) {
  if (i) {
    if (s.issues[1] === 'blocked' || s.issues[1] === 'first') {
      s.issues[1] = ''
      s.ready[1] = true
    } else {
      if (!s.paused) s.frozen = s.time
      s.paused = !s.paused
    }
  } else {
    if (s.time >= 12) s.time = 0
    s.playing = !s.playing
  }
  render()
}
function allocate() {
  let slots =
    2 - s.fileTransfers.filter(x => x.phase >= 2 && x.phase <= 5).length
  for (const x of s.fileTransfers)
    if (x.phase === 1 && slots > 0) {
      x.phase = 2
      slots--
    }
}
function nextTransfer() {
  for (const x of s.fileTransfers) if (x.phase === 0 && x.id !== 1) x.phase = 1

  for (const x of s.fileTransfers) {
    if (x.phase === 2) {
      x.phase = 3
      x.progress = 25
    } else if (x.phase === 3) {
      x.progress += 25
      if (x.progress >= 100) x.phase = 4
    } else if (x.phase === 4) x.phase = 5
    else if (x.phase === 5) {
      x.phase = 6
      s.ready[x.id] = true
    }
  }
  allocate()
  render()
}
function offer(id) {
  const x = { id, progress: 0, phase: 0 }
  s.fileTransfers = s.fileTransfers.filter(y => y.id !== id).concat(x)
  s.tab[1] = 'chat'
  s.scrollChat = true
  s.hide[0] = s.hide[1] = false
  sheet.close()
  render()
}
function selectFileRecipients() {
  const available = s.ready
    .slice(0, s.count)
    .map((r, id) =>
      !r && !s.fileTransfers.some(x => x.id === id && x.phase < 6) ? id : 0,
    )
    .filter(Boolean)
  modal(
    0,
    '分享影片',
    imageCard(s.source.name, (s.source.size || '1 GB') + ' · 示例文件') +
      (available.length
        ? '<p>仅发出邀请，朋友接受后才开始直传。</p>' +
          available
            .map(
              id =>
                '<label class="flex"><input type="checkbox" value="' +
                id +
                '" ' +
                (available.length === 1 ? 'checked' : '') +
                '>' +
                escapeText(s.names[id]) +
                '</label>',
            )
            .join('') +
          '<small>每批最多邀请两位。</small><p class="error"></p>'
        : '<p>等待朋友加入，或查看已有邀请。</p>'),
    available.length ? button('offer', '发出邀请', 'primary') : '',
  )
}
function locate(i) {
  s.tab[i] = 'chat'
  s.hide[i] = false
  render()
  const node = sub(i, '[data-transfer="1"]')
  if (node) {
    node.scrollIntoView({ block: 'nearest' })
    node.classList.add('ping')
  }
}
// 演示中的左右位置表示角色。交接时昵称、草稿和个人外观随人移动。
function handover() {
  const previous = views.map(v =>
    Array.from(v.querySelectorAll('.identity'), row =>
      row.getBoundingClientRect(),
    ),
  )
  s.pick = null
  s.reading = null
  s.ask = false
  s.editing = null
  sheet.close()
  cancelTap()
  clearTimeout(loadTimer)
  s.offline = false
  s.wasHost = false
  s.playing = false
  s.paused = false
  s.series = 0
  s.queue = []
  s.fileTransfers = []
  s.confirm = null
  for (const list of [
    s.names,
    s.draft,
    s.plain,
    s.tab,
    s.expanded,
    s.hide,
    s.ready,
    s.issues,
    prefsFor,
  ])
    list.reverse()
  for (const m of s.messages) m.by = 1 - m.by
  if (side !== 'both') side = 1 - side
  render()
  if (prefs.motion)
    views.forEach((view, i) => {
      if (view.hidden) return
      view.querySelectorAll('.identity').forEach((row, n) => {
        const before = previous[1 - i][1 - n]
        if (!before?.width || !row.offsetWidth) return
        const delta = before.y - row.getBoundingClientRect().y
        row.animate(
          [
            { transform: 'translateY(' + delta + 'px)', opacity: 0.55 },
            { transform: 'none', opacity: 1 },
          ],
          { duration: 260, easing: glide },
        )
      })
    })
}
function finishEdit(i) {
  s.editing = null
  render()
  sub(i, '[data-act=edit]').focus()
}
function action(id, i) {
  const [cmd, value] = id.split(':'),
    key = Number(value),
    m = s.messages[key]
  switch (cmd) {
    case 'edit':
      s.ask = false
      s.editing = i
      s.rename = s.names[i]
      render()
      sub(i, '.rename input').select()
      break
    case 'saveName':
      if (!s.rename?.trim()) {
        sub(i, '.rename input').focus()
        return
      }
      s.names[i] = s.rename.trim()
      finishEdit(i)
      break
    case 'cancelName':
      finishEdit(i)
      break
    case 'memberOptions':
      if (!canTransfer()) return
      s.editing = null
      s.ask = true
      render()
      const confirmation = sub(0, '.handoff')
      confirmation.scrollIntoView({ block: 'nearest' })
      appear(confirmation)
      sub(0, '[data-act=dismissHandoff]').focus({ preventScroll: true })
      break
    case 'dismissHandoff':
      s.ask = false
      render()
      sub(0, '[data-act=memberOptions]')?.focus()
      break
    case 'kick':
      modal(
        0,
        '移除成员',
        '<p>确认移除 ' +
          escapeText(s.names[1]) +
          '？此操作只影响本次演示。</p>',
        button('close', '取消') + button('kickConfirm', '确认移除', 'primary'),
      )
      break
    case 'kickConfirm':
      clearTimeout(loadTimer)
      sheet.close()
      side = 0
      s.count = 1
      s.ready[1] = false
      s.issues[1] = ''
      s.joined = false
      s.fileTransfers = []
      s.tab[0] = 'members'
      s.paused = false
      render()
      break
    case 'handover':
      if (!canTransfer()) return
      handover()
      break
    case 'timeout':
      handover()
      break
    case 'backIn':
      s.offline = false
      s.queue = []
      side = 0
      render()
      break
    case 'restore':
      modal(
        0,
        '重新打开原文件',
        '<p>逐光.mp4 · 从 00:04 继续。选择错误不会替换房间影片。</p>',
        button('wrong', '模拟选错') +
          button('sameFile', '校验同一文件', 'primary'),
      )
      break
    case 'wrong':
      modal(
        0,
        '与原影片不同',
        '<p>房间影片未改变。</p>',
        button('restore', '重新选择', 'primary'),
      )
      break
    case 'sameFile':
      sheet.close()
      s.wasHost = false
      s.ready[0] = true
      render()
      break
    case 'shortBreak':
      s.fileTransfers.find(x => x.phase === 3).recovering = true
      render()
      break
    case 'resumeLink':
      for (const x of s.fileTransfers) x.recovering = false
      render()
      break
    case 'home':
      start('home')
      break
    case 'removeQuick':
    case 'cancelSource':
      endPicking()
      break
    case 'quickSend':
      offer(1)
      break
    case 'create':
    case 'join':
      if (s.page === cmd) return
      s.pick = null
      s.reading = null
      s.page = cmd
      s.opened = false
      s.names[0] = s.names[0] || '小林'
      side = 0
      render()
      break
    case 'more':
      s.opened = !s.opened
      render()
      break
    case 'submit':
      submit(i)
      break
    case 'privacy':
      modal(
        i,
        '数据与隐私',
        '<p>这里是离线交互演示。示例不会上传昵称、文件或聊天内容。</p><p>在正式房间，服务端记录房间、昵称和播放与直传状态。视频文件由浏览器点对点传输。</p>',
      )
      break
    case 'manage':
      modal(
        i,
        '房间管理',
        '<p>正式管理页需管理口令。成员进度、播放偏差和历史记录仅在管理端查看。</p><p>此原型的房间内只显示人数、当前可播放人数和成员状态。</p>',
      )
      break
    case 'jumpInvite':
      start('invite')
      break
    case 'autoJoin':
      s.names[1] = '阿禾'
      if (s.page === 'expired') render()
      else submit(1)
      break
    case 'addGuest':
      if (!s.joined) addGuest()
      break
    case 'guestLink':
      sheet.close()
      s.page = 'invite'
      s.previewingGuest = true
      side = 1
      render()
      break
    case 'appearance':
      appearance(i)
      break
    case 'theme':
    case 'bg':
      prefsFor[i][cmd] = value
      render()
      appearance(i)
      break
    case 'motion':
      prefs.motion = !prefs.motion
      render()
      appearance(i)
      break
    case 'close':
      sheet.close()
      break
    case 'panel':
      s.hide[i] = !s.hide[i]
      render()
      if (!s.hide[i]) appear(sub(i, 'aside'))
      break
    case 'invite':
      invitation(i)
      break
    case 'copyInvite':
      invitationKit.copy(value, sheet.querySelector('.copy-result'))
      break
    case 'seeGuest':
      side = 1
      render()
      break
    case 'guestPause':
      if (s.playing || s.paused) play(1)
      else {
        side = 1
        render()
      }
      break
    case 'friendSuggest':
      if (s.draft[1]) {
        side = 1
        render()
        break
      }
      s.draft[1] = sampleVideo
      send(1)
      break
    case 'fillOwn':
      sheet.close()
      draft(i, invitationKit.link())
      break
    case 'openInvite':
      modal(
        i,
        '放映邀请',
        imageCard('来一起看电影吧', '房间 ' + m.code) +
          '<p>打开示例会离开当前演示。正式版不会因收到一条消息自动切换房间。</p>',
        button('close', '取消') +
          button('switchInvite:' + key, '打开示例邀请', 'primary'),
      )
      break
    case 'switchInvite':
      start('invite')
      s.code = m.code
      render()
      break
    case 'leave':
      modal(
        i,
        '离开房间',
        '<p>本次体验将结束，未发送的草稿和模拟待播列表会清空。</p>',
        button('close', '取消') + button('home', '离开', 'primary'),
      )
      break
    case 'expand':
      expandPanel(i, !s.expanded[i])
      break
    case 'members':
    case 'chat':
      s.tab[i] = cmd
      render()
      if (cmd === 'members')
        sub(i, '.members .wait')?.scrollIntoView({ block: 'nearest' })
      break
    case 'sampleVideo':
      draft(i, sampleVideo)
      break
    case 'sampleInvite':
      draft(i, sampleInvite('X8K2J'))
      break
    case 'plain':
      s.plain[i] = true
      hint(i)
      break
    case 'send':
      send(i)
      break
    case 'clear':
      if (i) return
      modal(
        i,
        '清空聊天记录',
        '<p>正在进行的影片分享将保留。</p>',
        button('close', '取消') + button('clearConfirm', '清空', 'primary'),
      )
      break
    case 'clearConfirm':
      sheet.close()
      s.messages = []
      s.fileTransfers = s.fileTransfers.filter(t => t.phase < 6)
      s.confirm = null
      render()
      break
    case 'retry': {
      m.failed = false
      m.loading = true
      render()
      const room = s
      setTimeout(() => {
        if (room === s) {
          m.loading = false
          render()
        }
      }, 550)
      break
    }
    case 'episodes':
      s.episodeOrigin = m || s.pick?.item
      modal(
        i,
        '选集',
        '<p>仅房主预览 · 模拟同一部作品的三个分 P</p>' +
          filmNames
            .map((name, j) =>
              button('part:' + j, 'P' + (j + 1) + '　' + name, 'lite'),
            )
            .join('') +
          '<small>从头连播会替换当前影片，从第一集自动开始，结束原分享、清除字幕。</small>',
        button('series', '从头连播', 'primary'),
      )
      break
    case 'series':
      load({ name: filmNames[0], kind: 'online' }, true, 1)
      break
    case 'stopSeries':
      s.series = 0
      render()
      break
    case 'part':
      previewCandidate({
        id: s.episodeOrigin?.id,
        part: key + 1,
        display: (s.episodeOrigin?.id || '示例') + ' · P' + (key + 1),
        name: filmNames[key],
        kind: 'online',
        platform: '哔哩哔哩',
      })
      break
    case 'enqueue':
      add(m)
      break
    case 'put':
      if (s.source) {
        s.confirm = key
        render()
        sub(i, '[data-act=cancelPick]')?.focus()
      } else load(m)
      break
    case 'confirm':
      load(m)
      break
    case 'cancelPick':
      s.confirm = null
      render()
      break
    case 'queue':
      queueModal()
      break
    case 'first':
    case 'remove':
      editQueue(cmd, key)
      break
    case 'useQueue':
      load(s.queue[0])
      break
    case 'pick':
      readMovie()
      break
    case 'change':
      if (s.pick) endPicking()
      else setSelection({ choices: true })
      break
    case 'pickDemo':
      previewCandidate(movieFromText(sampleVideo))
      break
    case 'local':
      side = side === 'both' ? 'both' : 0
      render()
      local()
      break
    case 'addCandidate':
      add(s.pick.item)
      break
    case 'chooseCandidate':
      load(s.pick.item)
      break
    case 'match':
      if (!s.source)
        return modal(
          i,
          '选择视频文件',
          '<p>可以先在自己设备上打开本地片，等待房主选择同一部影片。</p><small>本原型只演示匹配与分享，不读取本地视频。</small>',
          button('waitLocal', '模拟房主已选片', 'primary'),
        )
      modal(
        i,
        '打开同一文件',
        imageCard(s.source.name, '演示本机匹配，视频不上传'),
        button('mismatch', '模拟文件不同') +
          button('matched', '打开同一文件', 'primary'),
      )
      break
    case 'waitLocal':
      load({ name: '逐光.mp4', kind: 'file' })
      break
    case 'mismatch':
      modal(
        i,
        '文件不匹配',
        '<p>请重新打开与房主相同的文件，或等房主分享。</p>',
        button('match', '重新选择', 'primary'),
      )
      break
    case 'matched':
      sheet.close()
      s.ready[1] = true
      s.fileTransfers = s.fileTransfers.filter(x => x.id !== 1)
      allocate()
      render()
      break
    case 'finishLoad':
      finishLoad()
      break
    case 'sendfile':
      selectFileRecipients()
      break
    case 'offer': {
      const ids = [...sheet.querySelectorAll('input:checked')].map(x =>
        Number(x.value),
      )
      if (ids.length < 1 || ids.length > 2)
        return formError('请选择 1 至 2 位成员。')
      ids.forEach(offer)
      break
    }
    case 'recipient':
      side = 1
      locate(1)
      break
    case 'accept':
    case 'reject': {
      const t = s.fileTransfers.find(x => x.id === 1)
      t.phase = cmd === 'accept' ? 1 : 8
      allocate()
      render()
      break
    }
    case 'nextTransfer':
      nextTransfer()
      break
    case 'interrupt': {
      const t = s.fileTransfers.find(x => x.phase === 3)
      t.recovering = false
      t.phase = 7
      allocate()
      render()
      break
    }
    case 'cancelFile':
      s.fileTransfers.find(x => x.id === key).phase = 9
      allocate()
      render()
      break
    case 'retryFile':
      offer(key)
      break
    case 'locate':
      locate(i)
      break
    case 'retryMedia':
      s.issues[1] = 'loading'
      waitForLoad()
      render()
      break
    case 'issue':
      changeIssue(value)
      break
    case 'play':
      wakeControls(i)
      play(i)
      flash(i, i ? (s.paused ? '临时暂停' : '跟随房主') : s.playing ? '▶' : 'Ⅱ')
      break
    case 'full':
      wakeControls(i)
      views[i].classList.toggle('enlarged')
      break
  }
}

document.addEventListener('click', event => {
  const el = event.target.closest('button')
  if (!el) return
  if (el.dataset.view) {
    s.reading = null
    cancelTap()
    side = el.dataset.view === 'both' ? 'both' : Number(el.dataset.view)
    render()
  } else if (el.dataset.act) {
    const i = sheet.contains(el)
      ? dialogSide
      : Number(el.closest('.screen')?.dataset.side ?? (side === 1 ? 1 : 0))
    action(el.dataset.act, i)
  }
})
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || sheet.open) return
  if (e.isComposing) return
  if (s.editing != null) {
    finishEdit(s.editing)
    return
  }
  if (
    side !== 1 &&
    (s.pick || s.reading) &&
    !views[0].classList.contains('enlarged') &&
    !e.target.closest?.('[data-side="1"]')
  ) {
    endPicking()
    return
  }
  if (s.ask) {
    action('dismissHandoff', 0)
    return
  }
  if (document.querySelector('.enlarged'))
    document.querySelector('.enlarged').classList.remove('enlarged')
  else if (s.expanded[side === 1 ? 1 : 0])
    expandPanel(side === 1 ? 1 : 0, false)
  else if (s.confirm != null) {
    s.confirm = null
    render()
  } else {
    s.hide = [false, false]
    render()
  }
})
screens.addEventListener('input', e => {
  const input = e.target,
    i = Number(input.closest('.screen').dataset.side)
  if (input.matches('.paste-field')) {
    if (!e.isComposing) editSelection(input.value)
    return
  }
  if (input.closest('.rename')) {
    s.rename = input.value
    return
  }
  if (input.closest('.compose')) {
    s.draft[i] = input.value
    s.plain[i] = false
    hint(i)
  } else if (input.classList.contains('seek') && !i) {
    s.time = Number(input.value)
    if (s.paused) s.frozen = s.time
    if (s.series || s.time >= 12 || !s.playing) render()
    else art.redraw()
  } else if (input.dataset.field === 'nick') {
    s.names[i] = input.value
    sub(i, '[data-act="submit"]').disabled = !input.value.trim()
    art.focus(i, input.value.length)
  } else if (input.dataset.field === 'room') s.customName = input.value
  else if (input.dataset.field === 'address') s.address = input.value
})
screens.addEventListener('focusin', e => {
  if (e.target.dataset.field === 'nick')
    art.focus(Number(e.target.closest('.screen').dataset.side), 0)
})
screens.addEventListener('keydown', e => {
  if (
    e.key !== 'Enter' ||
    e.isComposing ||
    e.target.tagName !== 'INPUT' ||
    e.target.type === 'range'
  )
    return
  e.preventDefault()
  const i = Number(e.target.closest('.screen').dataset.side)
  if (e.target.matches('.paste-field')) {
    if (s.pick?.item && !s.pick.warning) previewCandidate(s.pick.item)
    return
  }
  if (e.target.closest('.rename')) action('saveName', i)
  else if (e.target.closest('.compose')) send(i)
  else if (e.target.closest('.entry')) submit(i)
})
function dropReady(event) {
  return (
    ['create', 'room'].includes(s.page) &&
    !sheet.open &&
    event.dataTransfer.types.includes('Files')
  )
}
const dropZone = sub(0, '.landscape')
dropZone.ondragover = e => {
  if (dropReady(e)) {
    e.preventDefault()
    dropZone.classList.add('drag')
  }
}
dropZone.ondragleave = e => {
  if (!dropZone.contains(e.relatedTarget)) dropZone.classList.remove('drag')
}
dropZone.ondrop = e => {
  e.preventDefault()
  dropZone.classList.remove('drag')
  if (!dropReady(e)) return
  if (e.dataTransfer.files.length !== 1)
    return modal(0, '一次只选择一部影片', '<p>请拖入一个视频文件。</p>')
  local(e.dataTransfer.files[0])
}
document.addEventListener('paste', pasteMovie)
screens.addEventListener('compositionend', event => {
  if (event.target.matches('.paste-field')) editSelection(event.target.value)
})
scenario.onchange = () => start(scenario.value)
$('#reset').onclick = () => start(scenario.value)
narrow.addEventListener('change', () => {
  if (side === 'both' && narrow.matches) side = 0
  render()
})
mediaQuery.addEventListener('change', render)
reduced.addEventListener('change', () => {
  prefs.motion = !reduced.matches
  render()
})
let tap = null
function cancelTap() {
  if (tap) {
    clearTimeout(tap.timer)
    tap = null
  }
}
function expandPanel(i, open) {
  const panel = sub(i, 'aside')
  const y = panel.getBoundingClientRect().top
  s.expanded[i] = open
  render()
  const delta = y - panel.getBoundingClientRect().top
  if (prefs.motion && delta)
    panel.animate(
      [{ transform: 'translateY(' + delta + 'px)' }, { transform: 'none' }],
      { duration: 190, easing: 'ease-out' },
    )
}
function flash(i, label) {
  const target = sub(i, '.movie')
  target.querySelector('.response')?.remove()
  const badge = document.createElement('div')
  badge.className = 'response'
  badge.textContent = label
  target.append(badge)
  setTimeout(() => badge.remove(), 440)
}
function jump(i, delta) {
  if (i || s.offline || !s.ready[0]) return
  s.time = Math.max(0, Math.min(12, s.time + delta))
  if (s.paused) s.frozen = s.time
  if (s.time >= 12 && s.playing) {
    advance(0)
    return
  }
  render()
  flash(i, (delta > 0 ? '+' : '−') + Math.abs(delta) + ' s')
}
views.forEach((view, i) => {
  const tabs = sub(i, '.tabs')
  let start = null
  tabs.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.target.closest('button')) return
    start = e.clientY
    tabs.setPointerCapture(e.pointerId)
  })
  tabs.addEventListener('pointermove', e => {
    if (start === null || !prefs.motion) return
    tabs.style.transform =
      'translateY(' +
      Math.max(-10, Math.min(10, (e.clientY - start) / 4)) +
      'px)'
  })
  function stopPull(e) {
    tabs.style.transform = ''
    if (
      start !== null &&
      e.type === 'pointerup' &&
      Math.abs(e.clientY - start) >= 36
    )
      expandPanel(i, e.clientY < start)
    start = null
  }
  tabs.addEventListener('pointercancel', stopPull)
  tabs.addEventListener('pointerup', stopPull)
  const movie = sub(i, '.movie')
  movie.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse') wakeControls(i)
  })
  // 触屏上聚焦早于 click。等首次点按结束再唤醒，避免同一次触摸暂停或跳转。
  movie.addEventListener('focusin', e => {
    if (e.target.matches(':focus-visible')) wakeControls(i)
  })
  movie.addEventListener('keydown', e => {
    wakeControls(i)
    if (e.target !== movie || e.isComposing) return
    if (e.key === ' ' && !e.repeat) {
      e.preventDefault()
      sub(i, '.play').click()
    }
    if (e.key.toLowerCase() === 'f' && !e.repeat)
      view.classList.toggle('enlarged')
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      jump(i, e.key === 'ArrowLeft' ? -5 : 5)
    }
  })
  movie.addEventListener('click', e => {
    const waking = movie.classList.contains('idle')
    wakeControls(i)
    if (waking || e.target.closest('.controls')) return
    movie.focus({ preventScroll: true })
    const r = movie.getBoundingClientRect(),
      x = (e.clientX - r.left) / r.width,
      zone = x < 0.3 ? -1 : x > 0.7 ? 1 : 0
    const repeat = tap?.zone === zone && tap.i === i
    cancelTap()
    if (repeat) {
      if (zone === 0) view.classList.toggle('enlarged')
      else jump(i, zone * 10)
      return
    }
    tap = {
      i,
      zone,
      timer: setTimeout(() => {
        tap = null
        sub(i, '.play').click()
      }, 300),
    }
  })
})
const initial =
  new URLSearchParams(location.search).get('invite') === 'PA2V7'
    ? 'invite'
    : location.hash.slice(1)
start([...scenario.options].some(o => o.value === initial) ? initial : 'home')
