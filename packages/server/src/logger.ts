import { randomBytes } from 'node:crypto'
import type { ClientToServerEvents, Reply } from '@local-party/shared'
import type { RoomState } from './state/RoomState'

const levels = ['debug', 'info', 'warn', 'error'] as const
type Level = (typeof levels)[number]

const events = {
  'server.start_failed': [
    'error',
    '服务初始化失败，请检查前端构建产物、SQLite 目录权限、版本和独占锁',
  ],
  'storage.unavailable': ['warn', '场次存储不可写，暂停建房与关房'],
  'storage.recovered': ['info', '场次存储已恢复，积压记录已补交'],
  'storage.backlog_dropped': ['warn', '补写队列已满，开始丢弃记录'],
  'storage.worker_exited': ['error', '记录线程意外退出，需排空房间后重启服务'],
  'storage.unsaved': ['error', '停服时仍有未保存的记录'],
  'admin.room_closed': ['info', '管理员已关闭房间'],
  'admin.close_changed': ['warn', '关房影响范围已变更，未执行关房'],
  'admin.disabled': ['error', '管理配置无效，管理接口已禁用'],
  'server.listening': ['info', '服务已启动'],
  'server.maintenance': ['info', '维护状态已更新'],
  'server.stopping': ['info', '服务正在关闭'],
  'server.stopped': ['info', '服务已关闭'],
  'server.stop_timeout': ['error', '服务关闭超时'],
  'server.listen_failed': ['error', '服务监听失败'],
  'http.failed': ['error', 'HTTP 请求处理失败'],
  'socket.handshake_failed': ['warn', 'Socket 握手失败'],
  'room.created': ['info', '房间已创建'],
  'room.joined': ['info', '成员加入房间'],
  'room.resumed': ['info', '成员已恢复身份'],
  'room.kicked': ['info', '房主移除成员'],
  'room.left': ['info', '成员离开房间'],
  'room.host_changed': ['info', '房主已移交'],
  'room.expired': ['info', '空房间已回收'],
  'request.rejected': ['warn', '操作被拒绝'],
  'media.changed': ['info', '房间影片已更新'],
  'media.playback': ['debug', '房主更新播放状态'],
  'media.follow': ['debug', '成员跟随状态已变更'],
  'media.frame_recovered': ['info', '在线影片已重新解码首帧'],
  'media.resumed': ['info', '故障后已恢复同步播放'],
  'media.together': ['info', '本场首次共同开播'],
  'media.playback_failed': ['warn', '设备报告在线播放失败'],
  'source.succeeded': ['debug', '在线片源请求成功'],
  'source.failed': ['warn', '在线片源请求失败'],
  'source.refreshed': ['info', '播放地址已刷新'],
  'transfer.offered': ['info', '已发送分享邀请'],
  'transfer.queued': ['debug', '接收方已接受分享，等待发送槽位'],
  'transfer.started': ['info', '已分配发送槽位，双方可建立连接'],
  'transfer.rejoined': ['info', '原页面已重新入房，恢复分享信令'],
  'transfer.ended': ['info', '分享已结束'],
  'transfer.failed': ['warn', '分享失败'],
} satisfies Record<string, [Level, string]>

// Keep the same allowlist at compile time and when serializing. An object
// passed through a variable may contain more properties than its type shows.
const contextKeys = [
  'room',
  'member',
  'host',
  'members',
  'tasks',
  'confirmed',
  'departure',
  'recorded',
  'side',
  'step',
  'failure',
  'result',
  'replaced',
  'recoveryMs',
  'keptMedia',
  'transfer',
  'checkpoint',
  'offerForwarded',
  'answerForwarded',
  'senderCandidates',
  'senderMappedRound',
  'receiverMappedRound',
  'iceRestarts',
  'receiverCandidates',
  'receiver',
  'phase',
  'trigger',
  'revision',
  'source',
  'upstream',
  'version',
  'sequence',
  'state',
  'action',
  'code',
  'status',
  'reason',
  'durationMs',
  'port',
  'commit',
  'client',
  'activeRooms',
  'storageWritable',
  'storageWorkerAlive',
  'pendingWrites',
  'dropped',
  'replayed',
] as const
const logKeys = ['time', 'level', 'event', 'message', ...contextKeys]
type Context = Partial<
  Record<(typeof contextKeys)[number], string | number | boolean | undefined>
>

export function log(event: keyof typeof events, fields: Context = {}) {
  const [level, message] = events[event]
  const configured = process.env.LOG_LEVEL?.trim().toLowerCase()
  const threshold = levels.find(value => value === configured) ?? 'info'
  if (levels.indexOf(level) < levels.indexOf(threshold)) return
  console[level](
    JSON.stringify(
      { ...fields, time: new Date().toISOString(), level, event, message },
      logKeys,
    ),
  )
}

// Separate from join codes and client-provided IDs. No retained history after GC.
const references = new WeakMap<object, string>()
export function logRef(value: object) {
  let ref = references.get(value)
  if (!ref) {
    ref = randomBytes(6).toString('hex')
    references.set(value, ref)
  }
  return ref
}

export function memberNumber(room: RoomState, clientId: string) {
  const index = room.memberOrder?.get(clientId)
  return index === undefined ? undefined : index + 1
}

export function logRejections<T extends Reply>(
  action: keyof ClientToServerEvents,
  room: RoomState | undefined,
  reply: (result: T) => void,
) {
  return (result: T) => {
    // Opening a protected room normally prompts for a password first.
    if (!result.success && result.code !== 'password_required')
      log('request.rejected', {
        action,
        room: room && logRef(room),
        code: result.code,
      })
    reply(result)
  }
}
