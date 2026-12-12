import type { LiveMember, LiveRoom } from '@local-party/shared'

export const labels = {
  created: '创建房间',
  joined: '加入房间',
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
  local: '本地观看',
}
export const stage = (room: LiveRoom) =>
  room.stage === 'empty'
    ? '等待回收'
    : room.stage === 'waiting'
      ? '房主缓冲'
      : labels[room.stage]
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
    hour12: false,
  })
export function condition(member: LiveMember, room: LiveRoom) {
  if (member.stale) return labels.missing
  if (member.issue) return labels[member.issue]
  if (member.host) return stage(room)
  if (member.mode === 'following' || member.mode === 'waiting') {
    if (room.stage === 'waiting' || room.stage === 'reconnecting')
      return '等待房主'
    if (room.stage === 'paused') return '跟随暂停'
    if (member.playing) return '跟随播放'
  }
  return labels[member.mode]
}

export function attention(room: LiveRoom) {
  const issues = room.members.flatMap(m =>
    m.issue ? [m.name + ' · ' + labels[m.issue]] : [],
  )
  for (const task of room.tasks)
    if (task.stalled) issues.push(task.receiver + ' · 传输停滞')
  if (room.missing) issues.push(labels.missing)
  return issues
}
