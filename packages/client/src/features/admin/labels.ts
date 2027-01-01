import type { LiveMember, LiveRoom } from '@local-party/shared'

export const labels = {
  sourceFailed: '片源请求失败',
  sourceOk: '片源请求成功',
  frame: '首帧就绪',
  address: '已换址，等待首帧',
  retry: '等待手动重试',
  resumed: '恢复同步播放',
  identify: '识别',
  resolve: '取址',
  refresh: '换址',
  file: '本地文件',
  youtube: 'YouTube',
  bilibili: '哔哩哔哩',
  network: '浏览器报告网络错误',
  noProgress: '播放与缓冲均无进展',
  frameTimeout: '新地址首帧超时',
  manualRetry: '手动重试',
  decode: '视频解码失败',
  format: '浏览器无法加载此媒体',
  renamed: '改名',
  created: '创建房间',
  joined: '加入房间',
  unconfirmed: '入房未确认',
  leave: '主动退出',
  switch: '切换房间',
  replaced: '其他连接接替',
  removed: '被房主移出',
  disconnect: '连接断开',
  returned: '重新进入',
  left: '离开房间',
  disconnected: '连接中断',
  host: '成为房主',
  media: '房主选片',
  matched: '影片已匹配',
  together: '首次共同开播',
  empty: '自然结束',
  admin: '管理员关闭',
  interrupted: '服务中断',
  task: '影片分享',
  buffering: '本机缓冲',
  blocked: '播放受限',
  playError: '播放失败',
  previewError: '本机选片失败',
  drift: '明显不同步',
  stalled: '传输停滞',
  failed: '分享失败',
  missing: '反馈已过期',
  started: '开始',
  recovered: '已恢复',
  unknown: '恢复未知',
  playing: '播放中',
  paused: '已暂停',
  waiting: '等待房主',
  ended: '播放结束',
  lobby: '候场',
  reconnecting: '等待房主恢复连接',
  invited: '等待回应',
  preparing: '准备存储',
  queued: '排队',
  connecting: '等待直连确认',
  transferring: '接收中',
  confirming: '校验',
  completed: '已完成',
  rejected: '已拒绝',
  cancelled: '已取消',
  sender: '发送端',
  receiver: '接收端',
  quota: '存储空间不足',
  storage: '写入失败',
  integrity: '校验失败',
  connection: '连接失败',
  timeout: '超时',
  read: '读取失败',
  send: '发送失败',
  protocol: '数据异常',
  abuse: '违反使用规则',
  support: '应成员请求',
  maintenance: '房间故障',
  pending: '结果待确认',
  changed: '影响范围变化，未执行',
  closed: '已关闭',
  unmatched: '未匹配影片',
  offline: '已离线',
  following: '跟随房主',
  unsupportedRate: '设备不支持当前倍速',
}
export function stage(room: LiveRoom) {
  if (room.stage === 'empty') return '等待回收'
  const host = room.members.find(m => m.host)
  if (host?.stale) return '房主反馈过期'
  if (host?.recovery === 'refreshing' || host?.recovery === 'decoding')
    return '房主正在恢复'
  if (host?.issue === 'playError') return '房主播放失败'
  if (room.stage === 'waiting')
    return host?.issue === 'buffering' ? '房主缓冲' : '等待房主'
  return labels[room.stage]
}
export const sourceReason = {
  ok: '成功',
  timeout: '平台请求超时',
  unsupported: '不支持的影片或格式',
  part: '分 P 不存在',
  unavailable: '平台请求未成功',
}
export function readableTime(ms: number) {
  if (ms < 1000) return Math.max(0, ms) + ' 毫秒'
  if (ms < 60000) return Number((ms / 1000).toFixed(1)) + ' 秒'
  return (
    Math.floor(ms / 60000) + ' 分 ' + Math.floor((ms % 60000) / 1000) + ' 秒'
  )
}
export function readiness(room: LiveRoom) {
  return (
    room.members.filter(m => m.confirmed && m.ready).length +
    '/' +
    room.online +
    (room.playback?.source === 'file' ? ' 匹配' : ' 就绪')
  )
}
export const date = (at: number | null) =>
  at
    ? new Date(at).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '实际结束时间未知'
export const clock = (at: number) =>
  new Date(at).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
export function condition(member: LiveMember, room: LiveRoom) {
  if (!member.confirmed) return '等待入房确认'
  if (member.stale) return labels.missing
  if (member.recovery === 'refreshing') return '正在换址'
  if (member.recovery === 'decoding') return '等待新地址首帧'
  if (member.recovery === 'retry') return labels.retry
  if (member.issue) return labels[member.issue]
  if (room.playback && room.playback.source !== 'file' && !member.ready)
    return '等待首帧'
  if (member.host) return stage(room)
  if (member.mode === 'following' || member.mode === 'waiting') {
    // A native online follower can keep watching while the host buffers.
    // The admin snapshot doesn't distinguish local buffering from a lead limit.
    if (room.stage === 'waiting' && room.playback?.source === 'bilibili')
      return member.mode === 'waiting' ? '等待中' : labels.following
    if (room.stage === 'waiting' || room.stage === 'reconnecting')
      return '等待房主'
    if (room.stage === 'paused') return '跟随暂停'
    if (member.playing) return '跟随播放'
  }
  return labels[member.mode]
}

export function attention(room: LiveRoom) {
  const issues = room.members.flatMap(m =>
    m.issue
      ? [m.name + ' · ' + (m.recovery ? condition(m, room) : labels[m.issue])]
      : [],
  )
  for (const task of room.tasks)
    if (task.stalled)
      issues.push((task.receiverName ?? task.receiver) + ' · 传输停滞')

  const attempt = room.attempt
  if (attempt?.result && attempt.result !== 'ok') {
    issues.push(
      (room.playback ? '换片未成功' : '选片未成功') +
        ' · ' +
        labels[attempt.phase] +
        '失败',
    )
  }
  return issues
}

export function presence(room: LiveRoom) {
  const waiting = room.members.length - room.online
  return (
    room.online + ' 人在线' + (waiting ? ' · ' + waiting + ' 人确认中' : '')
  )
}
