import { useState } from 'react'
import toast from 'react-hot-toast'
import { describeIceTraces } from '../transfer/iceReport'
import { ICE_LAN_HINT, STUN_SERVERS } from '@local-party/shared'
import type {
  IceObservation,
  LiveTask,
  TransferDiagnosis,
} from '@local-party/shared/admin'
import { observations } from '../transfer/transferDiagnostics'
import { clock, date, labels, readableTime } from './labels'

function endpoint(
  side: string,
  data: IceObservation | undefined,
  round: number,
  early: boolean,
  ready: boolean,
) {
  if (!data) return side + (early ? ' · 未到首次定时采样' : ' · 未收到诊断')
  const { checks, ice, at, sampledAt, rejected, errors } = data
  return [
    side,
    data.round === round ? '本轮' : '旧轮次 ' + data.round,
    'ICE ' + ice,
    '报告 ' + clock(at),
    checks
      ? '探测 ' +
        checks.tested +
        ' 组，收到对端请求 ' +
        (checks.incoming === undefined ? '未知' : checks.incoming + ' 组') +
        '，应答 ' +
        checks.responded +
        ' 组，' +
        (ready && !checks.succeeded
          ? '文件通道已就绪，采样未见成功状态'
          : '采样时已连通 ' + checks.succeeded + ' 组')
      : '未提供路径统计',
    sampledAt !== undefined && '采样约 ' + clock(sampledAt),
    rejected > 0 && '累计拒绝 ' + rejected + ' 个候选',
    ...errors.map(
      e =>
        'STUN ' +
        (e.url ?? STUN_SERVERS[e.server] ?? '未知服务') +
        ' 错误 ' +
        e.code +
        (e.text ? ' ' + e.text : ''),
    ),
  ]
    .filter(Boolean)
    .join(' · ')
}

function conclusion(task: LiveTask, d: TransferDiagnosis) {
  if (task.status === 'completed')
    return '房间已确认传输完成，播放状态请看成员反馈。'
  if (task.stale) return '上次写入进度已过期，请确认接收页面是否仍在运行。'
  if (
    task.status === 'cancelled' ||
    task.status === 'interrupted' ||
    task.status === 'rejected'
  )
    return null
  if (d.interrupted && !task.failure) return '房间连接中断，等待原页面恢复。'
  if (task.status === 'confirming')
    return d.committedAt
      ? '校验与保存成功，等待房间确认。'
      : '正在校验或保存文件。'
  if (task.failure === 'timeout' && d.checkpoint === 'ice' && d.noResponse) {
    return (
      '双方本轮均发出探测但未收到应答。' +
      (d.bothMapped ? '可先在同一非访客 Wi-Fi 下对照。' : '') +
      ICE_LAN_HINT
    )
  }
  if (d.checkpoint)
    return (
      observations[d.checkpoint] +
      (d.checkpoint === 'write' ? '。请检查接收设备的存储状态。' : '')
    )
  if (task.status === 'connecting') {
    // A channel can open between ICE samples, before the next receiver report.
    if (d.readyAt !== undefined) return '通道已确认，等待接收反馈。'
    if (d.selectedAt !== undefined) return '发送端已选择通道，等待接收端确认。'
    if (d.noResponse) return '双方本轮均发出了探测，暂未收到应答。'
    if (d.signals?.answeredRound !== d.signals?.iceRestarts)
      return d.signals?.offerForwarded
        ? '已转发连接请求，等待应答。'
        : '等待发送端发起协商。'
    return '双方描述已转发，等待文件通道确认。'
  }
  if (task.status === 'transferring' && !d.writtenAt)
    return d.arrivedAt ? '首片已到，等待首次写入。' : '等待接收端报告首片。'
  return null
}

const milestones = [
  ['connectingAt', '已分配槽位'],
  ['selectedAt', '发送端已选择通道'],
  ['readyAt', '发送端收到通道确认'],
  ['submittedAt', '首片已提交'],
  ['arrivedAt', '首片已到达'],
  ['writtenAt', '首次写入'],
  ['acknowledgedAt', '首次收到写入确认'],
  ['committedAt', '接收端校验与保存成功'],
] as const

export function TransferEvidence({
  task,
  now,
  sessionId,
  matched,
}: {
  sessionId?: string
  matched?: boolean | undefined
  task: LiveTask
  now: number
}) {
  const [manual, setManual] = useState<string>()
  const d = task.diagnosis
  if (!d) return null
  const s = d.signals
  const early =
    d.connectingAt !== undefined && (d.readyAt ?? now) - d.connectingAt < 15000
  const note = conclusion(task, d)
  const steps: { at: number; label: string }[] = milestones.flatMap(
    ([key, label]) => {
      const at = d[key]
      return at === undefined ? [] : [{ at, label }]
    },
  )
  d.retryAt?.forEach((at, i) =>
    steps.push({ at, label: '第 ' + (i + 1) + ' 次重试' }),
  )
  const paths = describeIceTraces(d.senderTrace, d.receiverTrace, !!d.overlap)
  const lines = [
    d.failureReason && '失败原因 · ' + d.failureReason,
    d.failureDetails,
    (d.senderBuild || d.receiverBuild) &&
      `发送端版本 ${d.senderBuild ?? '未知'} · 接收端版本 ${d.receiverBuild ?? '未知'}`,
    s &&
      `本轮转发 · offer ${s.offerForwarded ? '是' : '否'} / answer ${s.answeredRound === s.iceRestarts ? '是' : '否'}`,
    s &&
      `累计候选 · 发送端 ${s.senderCandidates} / 接收端 ${s.receiverCandidates} · 本轮观察到映射 ${s.senderMappedRound === s.iceRestarts ? '是' : '否'} / ${s.receiverMappedRound === s.iceRestarts ? '是' : '否'}`,
    s &&
      endpoint(
        '发送端',
        d.senderIce,
        s.iceRestarts,
        early,
        !!d.senderTrace?.ready &&
          d.senderTrace.ready.round === d.senderIce?.round,
      ),
    s &&
      endpoint(
        '接收端',
        d.receiverIce,
        s.iceRestarts,
        early,
        !!d.receiverTrace?.ready &&
          d.receiverTrace.ready.round === d.receiverIce?.round,
      ),
    ...steps
      .sort((a, b) => a.at - b.at)
      .map(({ at, label }) => clock(at) + '　' + label),
    d.feedbackAt !== undefined && '末次接收反馈 ' + clock(d.feedbackAt),
    d.iceTimeline,
    paths,
  ].filter(Boolean)
  if (!lines.length && !note) return null
  const summary =
    s &&
    [
      s.iceRestarts ? '第 ' + s.iceRestarts + ' 次重试' : '首轮直连',
      d.overlap && '末轮重叠',
      d.connectingAt !== undefined &&
        d.readyAt !== undefined &&
        '通道确认用时 ' + readableTime(d.readyAt - d.connectingAt),
    ]
      .filter(Boolean)
      .join(' · ')
  async function copy() {
    const report = [
      '任务编号 ' + task.taskId,
      sessionId && '场次编号 ' + sessionId,
      `${date(task.started)} · ${task.senderName ?? task.sender} → ${task.receiverName ?? task.receiver} · ${labels[task.status]}`,
      [
        task.side && labels[task.side],
        labels[task.step],
        task.failure && labels[task.failure],
      ]
        .filter(Boolean)
        .join(' · '),
      note,
      summary,
      ...lines,
    ]
      .filter(Boolean)
      .join('\n')
    try {
      await navigator.clipboard.writeText(report)
      setManual(undefined)
      toast.success('诊断已复制')
    } catch {
      setManual(report)
      toast('复制失败，请手动复制')
    }
  }
  return (
    <div className="adm-evidence">
      {note && <p>{note}</p>}
      {summary && <p>{summary}</p>}
      <details open={matched}>
        <summary>双端诊断与关键时间</summary>
        <button className="text-action min-h-11 font-semibold" onClick={copy}>
          复制诊断
        </button>
        {manual && (
          <textarea
            readOnly
            aria-label="手动复制诊断"
            className="cinema-field w-full"
            rows={6}
            value={manual}
            onFocus={e => e.currentTarget.select()}
          />
        )}
        {lines.map((line, i) => (
          <p key={i} className="whitespace-pre-wrap select-text">
            {line}
          </p>
        ))}
      </details>
    </div>
  )
}
