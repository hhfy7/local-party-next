import {
  formatDuration,
  type LiveRoom,
  type PlatformHealth,
  type PlaybackSummary,
} from '@local-party/shared'
import { clock, labels, readiness, readableTime, sourceReason } from './labels'

export function PlatformSummary({
  platform,
  rooms,
}: {
  platform: PlatformHealth
  rooms: LiveRoom[]
}) {
  const waiting = rooms
    .filter(room => room.playback?.source === 'bilibili')
    .reduce(
      (count, room) =>
        count + room.members.filter(m => m.recovery === 'retry').length,
      0,
    )
  const multiple = platform.requests.some(r => r.affected >= 2 && r.failed >= 3)
  return (
    <details className="adm-platform">
      <summary>
        哔哩哔哩 · 近 10 分钟{' '}
        {waiting > 0 && (
          <span className="text-attention"> · {waiting} 人待重试</span>
        )}
        {multiple && <span className="text-attention"> · 多场请求失败</span>}
        {platform.repeatedMembers > 0 && (
          <span className="text-attention">
            {' '}
            · {platform.repeatedMembers} 人反复加载失败
          </span>
        )}
      </summary>
      <small>{clock(platform.since)} 起 · 并发换址只计一次上游请求</small>
      {platform.requests.map(r => (
        <div key={r.phase} className="adm-platform-row">
          <span className="adm-between">
            <b>{labels[r.phase]}</b>
            {r.total ? (
              <span className={r.failed ? 'text-attention' : ''}>
                成功 {r.total - r.failed}/{r.total} ·{' '}
                {Math.round((1 - r.failed / r.total) * 100)}%
              </span>
            ) : (
              <small>暂无样本</small>
            )}
          </span>
          {r.failed > 0 && (
            <small>
              失败 {r.failed} 次，涉及 {r.affected} 场
            </small>
          )}
          {r.lastSuccess && (
            <small className="block">最近成功 {clock(r.lastSuccess)}</small>
          )}
        </div>
      ))}
      <div className="adm-platform-row">
        <b>浏览器加载</b>
        <small className="block">
          加载失败涉及 {platform.affectedMembers} 人次 · 首帧恢复{' '}
          {platform.recoveries} 次
          {platform.automaticRecoveries > 0 &&
            '（自动 ' + platform.automaticRecoveries + ' 次）'}
          {platform.meanRecoveryMs !== undefined &&
            ' · 上报后平均用时 ' + readableTime(platform.meanRecoveryMs)}
        </small>
      </div>
    </details>
  )
}

function Attempt({ room }: { room: LiveRoom }) {
  const a = room.attempt
  if (!a) return null
  const failed = a.result && a.result !== 'ok'
  const result = !a.result
    ? labels[a.phase] + '中'
    : failed
      ? labels[a.phase] + '失败 · ' + sourceReason[a.result]
      : '识别成功，尚未放入房间'
  const tip =
    a.source === 'youtube'
      ? a.result === 'unsupported'
        ? '请选择允许嵌入播放的公开视频。'
        : '请核对视频可见性和服务端 YouTube 配置。'
      : a.source !== 'bilibili'
        ? '请检查公开片源、设备解码和网络。'
        : a.result === 'unsupported'
          ? '请选择无需登录、支持单段 MP4 的公开视频。'
          : a.result === 'part'
            ? '请核对链接中的分 P 序号。'
            : '请稍后重试，若多场同时失败可查看平台请求统计。'
  return (
    <div className={failed ? 'adm-notice' : 'adm-meta'}>
      <b>
        {room.playback ? '最近换片' : '最近选片'} · {labels[a.source]} ·{' '}
        {result}
      </b>
      <div>
        {clock(a.at)}
        {a.elapsed !== undefined && ' · ' + readableTime(a.elapsed)}
        {room.playback && ' · 当前影片未更换'}
      </div>
      {failed && <p>{tip}</p>}
    </div>
  )
}

export function PlaybackPanel({ room }: { room: LiveRoom }) {
  const p = room.playback
  if (!p) return <Attempt room={room} />
  const { position, duration } = p
  const percent =
    position !== undefined && duration
      ? Math.min(100, Math.floor((position / duration) * 100))
      : undefined
  const host = room.members.find(m => m.host)
  return (
    <>
      <div className="adm-playback">
        <div className="adm-between">
          <strong>
            {labels[p.source]}
            {p.part && ' · P' + p.part}
          </strong>
          {room.online > 0 && <span>{readiness(room)}</span>}
        </div>
        {position !== undefined && (
          <>
            <div className="adm-between adm-position">
              <span>
                <b>{formatDuration(position)}</b>
                {duration
                  ? ' / ' +
                    (p.estimated ? '约 ' : '') +
                    formatDuration(duration)
                  : ' · 时长未知'}
              </span>
              <span>
                {!host || host.stale ? '最后进度' : '房主进度'} · {p.rate}×{' '}
                {percent !== undefined && ' · ' + percent + '%'}
              </span>
            </div>
            {percent !== undefined && (
              <progress aria-label="房主进度" value={percent} max={100} />
            )}
          </>
        )}
        {p.source !== 'file' && p.source !== 'youtube' && (
          <div className="adm-facts">
            <div>
              <small>当前影片识别</small>
              <b>
                {p.identifyMs === undefined
                  ? '未记录'
                  : '成功 · ' + readableTime(p.identifyMs)}
              </b>
            </div>
            <div>
              <small>
                {p.source === 'bilibili' ? '初次获取地址' : '确认播放地址'}
              </small>
              <b>
                {p.resolveMs === undefined
                  ? '未记录'
                  : '成功 · ' + readableTime(p.resolveMs)}
              </b>
            </div>
            <div>
              <small>首帧解码</small>
              <b>{room.online ? readiness(room) : '暂无成员'}</b>
            </div>
          </div>
        )}
      </div>
      <Attempt room={room} />
    </>
  )
}

export function Guidance({ room, at }: { room: LiveRoom; at: number }) {
  const host = room.members.find(m => m.host)
  const waiting = room.members.filter(
    m =>
      m.confirmed &&
      !m.host &&
      m.ready &&
      !m.issue &&
      !m.stale &&
      (m.mode === 'following' || m.mode === 'waiting'),
  ).length
  return (
    <>
      {room.members.map(m => {
        if (!m.confirmed || (!m.issue && !m.stale)) return null
        let tip = ''
        if (m.stale) tip = '未收到预期反馈，请核对连接状态。'
        else if (m.recovery === 'retry')
          tip = '请该成员在播放器中点「重试」，仍失败时可由房主换片。'
        else if (m.recovery === 'decoding')
          tip = '已获取新地址，等待这台设备解出首帧。'
        else if (m.recovery === 'refreshing') tip = '正在重新获取播放地址。'
        else if (m.issue === 'blocked') tip = '请该成员手动点播放。'
        else if (m.issue === 'drift')
          tip = '播放器反复校正进度，请核对该端的播放状态。'
        else if (m.issue === 'buffering')
          tip = m.host ? '优先检查房主端。' : '该端播放中途等待数据。'
        else if (m.issue === 'previewError' || room.playback?.source === 'file')
          tip = '请核对本地文件能否在浏览器中播放。'
        const impact =
          m.host && room.stage === 'waiting' && waiting > 0
            ? ' · ' + waiting + ' 人等待房主'
            : ''
        return (
          <div key={m.alias} className="adm-notice">
            <b>
              {m.host ? '房主 ' : ''}
              {m.name} · {m.stale ? labels.missing : m.issue && labels[m.issue]}
              {m.issueSince !== undefined &&
                ' · 已持续 ' + readableTime(at - m.issueSince)}
              {impact}
            </b>
            <p>
              {m.error && labels[m.error] + '。'}
              {tip}
            </p>
          </div>
        )
      })}
      {room.tasks
        .filter(t => t.stalled || t.stale)
        .map(t => (
          <p className="adm-notice" key={t.taskId}>
            {t.senderName ?? t.sender} → {t.receiverName ?? t.receiver} ·{' '}
            {t.stale
              ? '接收反馈已过期，请检查接收端连接。'
              : '传输停滞，请检查接收端存储与连接。'}
          </p>
        ))}
      {host && !host.issue && !host.stale && room.stage === 'waiting' && (
        <p className="adm-meta">房主正在等待播放数据，房间进度已暂停。</p>
      )}
    </>
  )
}

export function PlaybackHistory({ summary }: { summary: PlaybackSummary }) {
  const {
    selections,
    recentSources,
    requests,
    loadFailures,
    loadRecovered,
    affected,
    buffering,
    bufferRecovered,
    bufferMs,
  } = summary
  return (
    <section className="adm-section">
      <h3>播放概况</h3>
      <p className="adm-meta">
        {selections
          ? '选片 ' +
            selections +
            ' 次 · ' +
            (selections > recentSources.length
              ? '最近 ' + recentSources.length + ' 次 '
              : '') +
            recentSources
              .map(source => (source ? labels[source] : '来源未记录'))
              .join(' → ')
          : '未记录选片'}
      </p>
      {requests.map(({ phase, total, failed }) => (
        <p className="adm-meta" key={phase}>
          {labels[phase]} {total} 次 · 成功 {total - failed} 次 · 失败 {failed}{' '}
          次
        </p>
      ))}
      {loadFailures > 0 && (
        <p className="adm-meta">
          在线加载失败 {loadFailures} 次 · 涉及 {affected} 人 · 首帧恢复{' '}
          {loadRecovered} 次
          {summary.automaticRecoveries > 0 &&
            '（自动 ' + summary.automaticRecoveries + ' 次）'}
          {summary.meanRecoveryMs != null &&
            ' · 上报后平均用时 ' + readableTime(summary.meanRecoveryMs)}
          {summary.manualRetries > 0 &&
            ' · 手动重试 ' + summary.manualRetries + ' 次'}
        </p>
      )}
      {buffering > 0 && (
        <p className="adm-meta">
          缓冲 {buffering} 次 · 已恢复 {bufferRecovered} 次
          {bufferMs != null &&
            ' · 已确认的成员缓冲时间合计 ' + readableTime(bufferMs)}
        </p>
      )}
    </section>
  )
}
