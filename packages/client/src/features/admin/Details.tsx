import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import toast from 'react-hot-toast'
import { ROOM_CAPACITY } from '@local-party/shared'
import {
  historyPageSize,
  closeReasons,
  type RoomEvent,
  type LiveRoom,
  type HistoryPage,
  type CloseRecord,
  type LiveTask,
  type TaskRecord,
} from '@local-party/shared/admin'
import { Button, StatusBadge } from '@/components/ui/CinemaUI'
import { Dialog } from '@/components/ui/Dialog'
import { createRandomId } from '@/utils/randomId'
import {
  labels,
  stage,
  clock,
  date,
  condition,
  presence,
  readableTime,
  sourceReason,
} from './labels'
import { Guidance, PlaybackPanel, PlaybackHistory } from './PlaybackQuality'
import { request, RequestError } from './api'
import { formatFileSize } from '@/utils/fileHelpers'

function CopyNumber({
  id,
  label = '场次编号',
}: {
  id: string
  label?: string
}) {
  return (
    <button
      className="text-action adm-number"
      title={'复制' + label}
      aria-label={'复制' + label}
      onClick={async e => {
        const node = e.currentTarget
        try {
          await navigator.clipboard.writeText(id)
          toast.success(label + '已复制')
        } catch {
          window.getSelection()?.selectAllChildren(node)
          toast('已选中编号，请手动复制')
        }
      }}
    >
      {id}
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      >
        <rect x="6" y="6" width="11" height="11" rx="2" />
        <path d="M13 4V3H3v10h1" />
      </svg>
    </button>
  )
}

function LogReference({
  id,
  task = false,
}: {
  id: string | null
  task?: boolean
}) {
  const label = task ? '分享日志' : '房间日志'
  return (
    <span className="adm-log">
      {label} {id ? <CopyNumber id={id} label={label + '编号'} /> : '未记录'}
    </span>
  )
}

function Timeline({
  events,
  pager,
}: {
  events: RoomEvent[]
  pager?: ReactNode
}) {
  return (
    <section className="adm-section">
      <h3>事件时间线</h3>
      {pager}
      <ol className="adm-timeline">
        {[...events].reverse().map((e, i) => (
          <li key={i}>
            <time title={date(e.at)}>{clock(e.at)}</time>
            <span
              className={
                e.outcome === 'started' ||
                e.kind === 'failed' ||
                e.kind === 'sourceFailed'
                  ? 'text-attention'
                  : e.outcome === 'recovered'
                    ? 'text-ready'
                    : ''
              }
            >
              {e.member && <b>{e.member} · </b>}
              {e.phase
                ? labels[e.phase] + (e.result === 'ok' ? '成功' : '失败')
                : labels[e.kind]}
              {e.departure &&
                e.departure !== 'disconnect' &&
                ' · ' + labels[e.departure]}
              {e.error && ' · ' + labels[e.error]}
              {e.step && e.kind !== 'failed' ? ' · ' + labels[e.step] : ''}
              {e.outcome ? ' · ' + labels[e.outcome] : ''}
              {e.result === 'automatic'
                ? ' · 自动'
                : e.result === 'manual'
                  ? ' · 手动'
                  : e.result &&
                    e.result !== 'ok' &&
                    ' · ' + sourceReason[e.result]}
              {e.source && ' · ' + labels[e.source]}
              {e.elapsed != null &&
                e.outcome !== 'unknown' &&
                ' · ' + readableTime(e.elapsed)}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

function TaskLine({ task }: { task: LiveTask | TaskRecord }) {
  return (
    <div className="adm-transfer">
      <span>
        {task.sender} → {task.receiver} {labels[task.status]}
      </span>
      <LogReference id={task.transferLogRef} task />
      {task.failure && (
        <span className="text-danger">
          {task.side && labels[task.side] + ' · '}
          {labels[task.step]} ·{' '}
          {task.failure === 'unknown' ? '原因未知' : labels[task.failure]}
        </span>
      )}
      {'percent' in task && task.percent !== undefined && (
        <>
          <progress value={task.percent} max={100} />
          {task.percent}%
        </>
      )}
      {'speed' in task &&
        task.speed !== undefined &&
        task.status === 'transferring' && (
          <span>{formatFileSize(task.speed)}/s</span>
        )}
      {'stale' in task && task.stale && (
        <span className="text-attention">反馈已过期</span>
      )}
      {'stalled' in task && task.stalled && (
        <span className="text-attention">传输停滞</span>
      )}
      {'feedback' in task && task.feedback && (
        <time>反馈 {clock(task.feedback)}</time>
      )}
    </div>
  )
}

function CloseDialog({
  room,
  disabled,
  cancel,
  done,
  refresh,
}: {
  room: LiveRoom
  disabled: boolean
  cancel: () => void
  done: (id: string) => void
  refresh: () => void
}) {
  const [operation] = useState(createRandomId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  return (
    <Dialog
      title="确认强制关房"
      onCancel={() => {
        if (!busy) cancel()
      }}
    >
      <p className="font-semibold break-all">
        {room.name} · {room.code}
      </p>
      <p className="text-muted my-2 text-sm">
        场次 {room.sessionId}
        <br />
        创建于 {date(room.started)} · {presence(room)}
      </p>
      <p>所有成员将退出，{room.tasks.length} 笔分享将停止。</p>
      {room.tasks.map(t => (
        <TaskLine key={t.taskId} task={t} />
      ))}
      <form
        onSubmit={async event => {
          event.preventDefault()
          if (busy || disabled || uncertain) return
          setBusy(true)
          const reason = new FormData(event.currentTarget).get('reason')
          try {
            const response = await request<CloseRecord>('close', {
              sessionId: room.sessionId,
              impact: room.impact,
              operation,
              reason,
            })
            if (response.result !== 'closed')
              toast('关房结果待确认，请查看操作记录。')
            done(room.sessionId)
          } catch (err) {
            const uncertain =
              !(err instanceof RequestError) || err.status >= 500
            if (uncertain) {
              // An interrupted response must never cause a second write.
              const saved = await request<CloseRecord>(
                'operations/' + operation,
              ).catch(() => null)
              if (saved?.result === 'closed') {
                done(room.sessionId)
                return
              }
              setUncertain(true)
              setError('操作结果待确认，请到房间记录核对。')
            } else setError((err as Error).message)
            refresh()
          } finally {
            setBusy(false)
          }
        }}
      >
        <label className="my-4 block text-sm">
          关房原因
          <select
            required
            className="cinema-field mt-1"
            name="reason"
            defaultValue=""
          >
            <option value="" disabled>
              请选择原因
            </option>
            {closeReasons.map(r => (
              <option key={r} value={r}>
                {labels[r]}
              </option>
            ))}
          </select>
        </label>
        {(error || disabled) && (
          <p role="alert" className="text-danger mb-3 text-sm">
            {error || '当前状态已变化，请关闭弹窗后重新确认。'}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" disabled={busy} onClick={cancel}>
            取消
          </Button>
          {uncertain ? (
            <Button type="button" onClick={() => done(room.sessionId)}>
              查看记录
            </Button>
          ) : (
            <Button
              className="adm-danger"
              disabled={disabled || busy}
              type="submit"
            >
              {busy ? '正在关闭…' : '确认关闭'}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  )
}

export function RoomDetails({
  room,
  at,
  disabled,
  done,
  refresh,
}: {
  room: LiveRoom
  at: number
  disabled: boolean
  done: (id: string) => void
  refresh: () => void
}) {
  const [confirm, setConfirm] = useState<LiveRoom>()

  return (
    <>
      <section className="adm-section">
        <div className="adm-between">
          <h2>{room.name}</h2>
          <StatusBadge tone={room.attention ? 'attention' : 'ready'}>
            {stage(room)}
          </StatusBadge>
        </div>
        <p className="adm-meta">
          房间 {room.code} · {date(room.started)} 创建 · 房主{' '}
          {room.members.find(m => m.host)?.name ?? '离线'}
        </p>
        <div className="adm-between">
          <CopyNumber id={room.sessionId} />
          <LogReference id={room.roomLogRef} />
        </div>
        {!!room.gap && <p className="adm-notice">本场记录可能不完整</p>}
        <PlaybackPanel room={room} />
        <Guidance room={room} at={at} />
      </section>
      <section className="adm-section">
        <h3>
          在线成员{' '}
          <small>
            {room.online} / {ROOM_CAPACITY}
            {room.members.length > room.online &&
              ' · ' + (room.members.length - room.online) + ' 人确认中'}
          </small>
        </h3>
        {room.members.map(m => (
          <div key={m.alias} className="adm-member">
            <span className="adm-avatar">{m.alias}</span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="break-all">{m.name}</strong>
                {m.host && <StatusBadge>房主</StatusBadge>}
              </div>
              {room.tasks
                .filter(t => t.receiver === m.alias || t.sender === m.alias)
                .map(t => (
                  <TaskLine key={t.taskId} task={t} />
                ))}
            </div>
            <div className="text-right">
              <strong className={m.issue ? 'text-attention' : ''}>
                {condition(m, room)}
              </strong>
              <small className="block">
                {m.feedback ? '反馈 ' + clock(m.feedback) : '暂无播放反馈'}
              </small>
            </div>
          </div>
        ))}
      </section>
      <Timeline events={room.events} />
      <div className="adm-section flex justify-end">
        <Button
          disabled={disabled}
          className="adm-close"
          onClick={() => setConfirm(room)}
        >
          强制关房
        </Button>
      </div>
      {confirm && (
        <CloseDialog
          room={confirm}
          disabled={disabled || confirm.impact !== room.impact}
          cancel={() => setConfirm(undefined)}
          done={done}
          refresh={refresh}
        />
      )}
    </>
  )
}

export function HistoryDetails({
  page,
  loading,
}: {
  page: HistoryPage
  loading: boolean
}) {
  const s = page.selected
  const [params, setParams] = useSearchParams()
  function pager(kind: 'tasks' | 'events') {
    const tasks = kind === 'tasks'
    const key = tasks ? 'taskOffset' : 'eventOffset'
    const label = tasks ? '分享' : '事件'
    const offset = Number(params.get(key) ?? 0)
    const more = tasks ? page.moreTasks : page.moreEvents
    if (!offset && !more && !loading) return null
    const size = historyPageSize[kind]
    const turn = (amount: number) => {
      const next = new URLSearchParams(params)
      if (offset + amount > 0) next.set(key, String(offset + amount))
      else next.delete(key)
      setParams(next, { replace: true })
    }
    return (
      <div className="adm-between">
        <Button
          variant="quiet"
          disabled={loading || !offset}
          onClick={() => turn(-size)}
        >
          较新{label}
        </Button>
        <small role="status">
          {loading
            ? '读取中…'
            : '第 ' + (Math.floor(offset / size) + 1) + ' 页'}
        </small>
        <Button
          variant="quiet"
          disabled={loading || !more}
          onClick={() => turn(size)}
        >
          较早{label}
        </Button>
      </div>
    )
  }
  return (
    <>
      {s ? (
        <section className="adm-section">
          <div className="adm-between">
            <h2>场次记录</h2>
            <StatusBadge>{s.reason && labels[s.reason]}</StatusBadge>
          </div>
          <div className="adm-between">
            <CopyNumber id={s.sessionId} />
            <LogReference id={s.roomLogRef} />
          </div>
          <p className="adm-meta">
            {date(s.started)} — {date(s.ended)} · 峰值 {s.peak} 人
          </p>
          {s.together && (
            <p className="adm-meta">首次共同开播 {date(s.together)}</p>
          )}
          {!s.ended && (
            <p className="adm-meta">最后可靠记录 {date(s.lastActive)}</p>
          )}
          {!!s.gap && <p className="adm-notice">本场记录可能不完整</p>}
        </section>
      ) : (
        <p className="adm-section text-muted">暂无该场次明细</p>
      )}
      {s && page.playback && <PlaybackHistory summary={page.playback} />}
      {!!page.operations.length && (
        <section className="adm-section">
          <h3>关房操作</h3>
          {page.operations.map(op => (
            <div key={op.operation}>
              {!s && <CopyNumber id={op.sessionId} />}
              <p>
                {date(op.at)} · {labels[op.reason]} ·{' '}
                {op.result === 'unknown' ? '结果未确认' : labels[op.result]}
              </p>
              <small>
                影响 {op.people} 人，{op.tasks} 笔分享
              </small>
              <small className="block">操作编号 {op.operation}</small>
            </div>
          ))}
        </section>
      )}
      {s && (page.tasks.length > 0 || params.has('taskOffset')) && (
        <section className="adm-section">
          <h3>影片分享</h3>
          {pager('tasks')}
          {page.tasks.map(t => (
            <div className="adm-history-task" key={t.taskId}>
              <time>
                {clock(t.started)} — {clock(t.updated)}
              </time>
              <TaskLine task={t} />
            </div>
          ))}
        </section>
      )}
      {s && (page.events.length > 0 || params.has('eventOffset')) && (
        <Timeline events={page.events} pager={pager('events')} />
      )}
    </>
  )
}
