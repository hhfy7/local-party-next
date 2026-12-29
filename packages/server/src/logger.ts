import type { TransferDiagnosis } from '@local-party/shared'
import type { ClientToServerEvents, Reply } from '@local-party/shared'
import type { RoomState } from './state/RoomState'

const levels = ['debug', 'info', 'warn', 'error'] as const
type Level = (typeof levels)[number]

const events = {
  'server.start_failed': [
    'error',
    '服务初始化失败，请检查前端构建产物、SQLite 目录权限、版本、房间快照密钥和独占锁',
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
  'room.renamed': ['info', '成员已改名'],
  'media.issue': ['warn', '播放反馈异常'],
  'media.recovered': ['info', '播放反馈已恢复'],
  'transfer.retry': ['info', '已转发新一轮直连请求'],
  'transfer.first_write': ['info', '接收端已写入首片'],
  'transfer.stalled': ['warn', '接收端写入停滞'],
  'transfer.feedback_missing': ['warn', '接收反馈已过期'],
  'transfer.feedback_received': ['info', '接收反馈已恢复'],
  'transfer.resumed': ['info', '接收端已恢复写入'],
  'transfer.queued': ['info', '接收方已接受分享，等待发送槽位'],
  'transfer.started': ['info', '已分配发送槽位，双方可建立连接'],
  'transfer.rejoined': ['info', '原页面已重新入房，恢复分享信令'],
  'transfer.ended': ['info', '分享已结束'],
  'transfer.failed': ['warn', '分享失败'],
} satisfies Record<string, [Level, string]>

// Keep the same allowlist at compile time and when serializing. An object
// passed through a variable may contain more properties than its type shows.
const contextKeys = [
  'roomCode',
  'roomName',
  'memberName',
  'previousName',
  'senderName',
  'receiverName',
  'sender',
  'percent',
  'noWriteMs',
  'connectMs',
  'firstWriteMs',
  'feedbackAgeMs',
  'senderTested',
  'senderIncoming',
  'senderResponded',
  'senderSucceeded',
  'receiverTested',
  'receiverIncoming',
  'receiverResponded',
  'receiverSucceeded',
  'senderRound',
  'receiverRound',
  'answeredRound',
  'noResponse',
  'bothMapped',
  'overlap',
  'sessionId',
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
  'taskId',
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
type Context = Partial<
  Record<(typeof contextKeys)[number], string | number | boolean | undefined>
>

export function log(
  event: keyof typeof events,
  fields: Context = {},
  diagnosis?: TransferDiagnosis,
) {
  const [level, message] = events[event]
  const configured = process.env.LOG_LEVEL?.trim().toLowerCase()
  const threshold = levels.find(value => value === configured) ?? 'info'
  if (levels.indexOf(level) < levels.indexOf(threshold)) return
  let messageText: string = message
  if (event === 'transfer.failed') {
    if (fields.failure === 'timeout' && fields.checkpoint === 'ice') {
      messageText = fields.noResponse
        ? '直连超时，双方本轮均未收到探测应答'
        : fields.noResponse === undefined
          ? '直连超时，双端证据不完整'
          : '直连超时，请核对双方路径统计'
    } else if (
      fields.failure === 'timeout' &&
      fields.checkpoint === 'description'
    )
      messageText = '直连超时，双方未完成连接协商'
    else if (fields.failure === 'quota') messageText = '接收设备存储空间不足'
    else if (fields.failure === 'storage') messageText = '接收端写入失败'
    else if (fields.failure === 'integrity') messageText = '文件校验失败'
    else if (fields.failure === 'disconnected') messageText = '分享期间连接中断'
  }
  // Nested diagnostics come from the validated task snapshot only. Never
  // spread a client event (or arbitrary extra fields) into a log entry.
  const context: Context = {}
  for (const key of contextKeys) {
    const value = fields[key]
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    )
      context[key] = value
  }
  console[level](
    JSON.stringify({
      time: new Date().toISOString(),
      level,
      event,
      message: messageText,
      ...context,
      diagnosis,
    }),
  )
}

export function roomFields(
  room: RoomState,
  user?: { clientId: string; username: string },
) {
  return {
    sessionId: room.instanceId,
    roomName: room.name,
    roomCode: room.id,
    ...(user && {
      member: memberNumber(room, user.clientId),
      memberName: user.username,
    }),
  }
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
        ...(room && roomFields(room)),
        code: result.code,
      })
    reply(result)
  }
}
