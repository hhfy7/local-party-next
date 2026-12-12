import { useAppStore } from '@/stores/useAppStore'
import { Button } from './CinemaUI'

export function ClientUpdateNotice() {
  const visible = useAppStore(
    state => state.connected && state.clientUpdate === 'available',
  )
  const deferUpdate = useAppStore(state => state.deferUpdate)
  if (!visible) return null
  return (
    <div className="update-notice bg-accent-soft text-body flex items-center justify-center gap-1 text-sm sm:gap-3">
      <span role="status" className="flex items-center gap-2 font-semibold">
        <span aria-hidden="true" className="bg-ready size-2 rounded-full" />
        发现新版本
      </span>
      <Button variant="quiet" onClick={deferUpdate}>
        稍后提醒
      </Button>
      <Button variant="primary" onClick={() => window.location.reload()}>
        立即刷新
      </Button>
    </div>
  )
}
