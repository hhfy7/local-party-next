import { MAINTENANCE_DRAIN_MS } from '@local-party/shared'
import { useEffect, useState } from 'react'
import { useAppStore } from '@/stores/useAppStore'

type Placement = 'home' | 'room' | 'fullscreen'

export function MaintenanceNotice({
  placement = 'home',
}: {
  placement?: Placement
}) {
  const deadline = useAppStore(s => s.maintenanceAt)
  const connected = useAppStore(s => s.connected)
  if (deadline == null || !connected) return null
  return <Countdown key={deadline} deadline={deadline} placement={placement} />
}

function Countdown({
  deadline,
  placement,
}: {
  deadline: number
  placement: Placement
}) {
  const room = placement !== 'home'
  const fullscreen = placement === 'fullscreen'
  const [now, setNow] = useState(Date.now)
  const [foldedStage, setFoldedStage] = useState<'early' | 'late' | null>(null)
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000))
  const paused = seconds <= MAINTENANCE_DRAIN_MS / 1000
  const urgent = seconds <= 60
  const stage = paused ? 'late' : 'early'
  useEffect(() => {
    const refresh = () => setNow(Date.now())
    const timer = window.setInterval(refresh, 1000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  useEffect(() => {
    if (!room || urgent) return
    const timer = window.setTimeout(() => setFoldedStage(stage), 6000)
    return () => window.clearTimeout(timer)
  }, [room, stage, urgent])

  const time =
    seconds > 60 ? Math.ceil(seconds / 60) + ' 分钟' : seconds + ' 秒'
  let title = '系统维护中'
  let hint = paused ? '暂停建房，可加入已有房间' : '仍可创建和加入房间'
  if (room) {
    title = paused ? '更新提醒' : '更新预告'
    hint = paused
      ? '聊天、字幕和进行中的分享无法恢复'
      : '可继续观影，更新前会再次提醒'
  }
  if (urgent) {
    title = seconds <= 10 ? '即将更新' : '更新倒计时'
    if (room) hint = '请保留页面，更新后将尝试重连'
  }
  if (!seconds) {
    title = '服务更新中'
    hint = '请保留页面，等待服务恢复'
  }
  const folded = room && !urgent && foldedStage === stage
  if (fullscreen && folded) return null
  return (
    <div
      className={`maintenance-notice ${urgent ? 'bg-attention-soft text-attention' : 'bg-accent-soft text-body'}`}
    >
      <span role="status" className="font-semibold">
        {title}
      </span>
      {seconds > 0 && (
        <span role="timer" className="tabular-nums">
          {paused ? '剩余 ' + time : time + '内更新'}
        </span>
      )}
      {room && !fullscreen && !urgent && (
        <button
          type="button"
          className="text-action font-semibold"
          aria-expanded={!folded}
          onClick={() => setFoldedStage(folded ? null : stage)}
        >
          {folded ? '详情' : '收起'}
        </button>
      )}
      {!folded && <span className="text-center">{hint}</span>}
    </div>
  )
}
