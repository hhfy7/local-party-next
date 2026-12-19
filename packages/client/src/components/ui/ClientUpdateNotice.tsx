import { OverlayPresence } from '@/components/ui/OverlayPresence'
import { useAppStore } from '@/stores/useAppStore'
import { useState } from 'react'
import { Dialog } from './Dialog'
import { Button } from './CinemaUI'

export function ClientUpdateNotice({
  hasActive,
  save,
}: {
  hasActive?: () => boolean
  save?: (() => void) | undefined
}) {
  const [confirm, setConfirm] = useState(false)
  const cancel = () => setConfirm(false)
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
      <Button
        variant="primary"
        onClick={event => {
          if (save || hasActive?.()) {
            event.currentTarget.focus({ preventScroll: true })
            setConfirm(true)
          } else window.location.reload()
        }}
      >
        立即刷新
      </Button>
      <OverlayPresence>
        {confirm && (
          <Dialog sheet title="现在刷新？" onCancel={cancel}>
            <p className="text-sm leading-relaxed">
              {hasActive?.() &&
                '刷新将中断当前分享，未传完的影片需要从头接收。'}
              {save &&
                '本页暂存会失效，未另存影片需要重新分享。请等保存完成后再刷新。'}
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button autoFocus onClick={cancel}>
                留在本页
              </Button>
              {save && (
                <Button
                  variant="primary"
                  onClick={() => {
                    cancel()
                    save()
                  }}
                >
                  先保存视频
                </Button>
              )}
              <Button variant="quiet" onClick={() => window.location.reload()}>
                仍要刷新
              </Button>
            </div>
          </Dialog>
        )}
      </OverlayPresence>
    </div>
  )
}
