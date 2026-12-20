import { Button } from '@/components/ui/CinemaUI'
import { playFeedback } from '@/components/ui/motion'
import { formatFileSize } from '@/utils/fileHelpers'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  clearTemporaryStorage,
  inspectTemporaryStorage,
  type TemporaryUsage,
} from './temporaryFiles'

export function TemporaryStorage() {
  const [open, setOpen] = useState(false)
  return (
    <details
      className="border-line border-t"
      onToggle={event => setOpen(event.currentTarget.open)}
    >
      <summary className="text-body min-h-11 cursor-pointer py-3 font-semibold">
        本机临时存储
      </summary>
      {open && <StoragePanel />}
    </details>
  )
}

function StoragePanel() {
  const panel = useRef<HTMLDivElement>(null)
  const status = useRef<HTMLDivElement>(null)
  const clean = useRef<HTMLButtonElement>(null)
  const refresh = useRef<HTMLButtonElement>(null)
  const restore = useRef<'clean' | 'refresh'>('refresh')
  const [usage, setUsage] = useState<TemporaryUsage>()
  const [phase, setPhase] = useState<
    'loading' | 'ready' | 'confirm' | 'clearing'
  >('loading')
  const [feedback, setFeedback] = useState('')
  // Keep focus inside the disclosure while its buttons are unmounted.
  // A delayed scan must never pull the user back from another control.
  function cancel() {
    restore.current = 'clean'
    panel.current?.focus({ preventScroll: true })
    setPhase('ready')
  }
  useLayoutEffect(() => {
    const node = panel.current
    if (!node || phase === 'loading' || phase === 'clearing') return
    if (phase === 'ready' && document.activeElement === node) {
      const target =
        restore.current === 'clean' && !clean.current?.disabled
          ? clean
          : refresh
      target.current?.focus({ preventScroll: true })
    }
    // The text can be taller than a short phone's scroll area. Keep the
    // action row fully in reach without moving the dialog heading.
    if (node.parentElement?.contains(document.activeElement))
      node.lastElementChild?.scrollIntoView?.({ block: 'nearest' })
    return playFeedback(status.current, [{ opacity: 0.4 }, { opacity: 1 }], {
      id: 'storage-status',
      duration: 160,
      easing: 'ease-out',
    })
  }, [phase])
  useEffect(() => {
    if (phase === 'confirm') {
      function dismiss() {
        if (document.hidden) setPhase('ready')
      }
      document.addEventListener('visibilitychange', dismiss)
      return () => document.removeEventListener('visibilitychange', dismiss)
    }
    if (phase !== 'loading') return
    let active = true
    void inspectTemporaryStorage()
      .catch(() => undefined)
      .then(value => {
        if (!active) return
        setUsage(value)
        setPhase('ready')
      })
    return () => {
      active = false
    }
  }, [phase])

  async function clear() {
    if (!usage) return
    restore.current = 'refresh'
    panel.current?.focus({ preventScroll: true })
    setPhase('clearing')
    try {
      const { removed, skipped, failed } = await clearTemporaryStorage(usage)
      setFeedback(
        [
          removed
            ? `已清理约 ${formatFileSize(removed)}。`
            : '本次未清理文件。',
          skipped ? `${skipped} 项正在使用或已变化，已跳过。` : '',
          failed ? `${failed} 项清理失败，请稍后重试。` : '',
        ].join(''),
      )
    } catch {
      setFeedback('清理未完成，请重新统计后再试。')
    }
    setPhase('loading')
  }

  const amount = formatFileSize(usage?.reclaimable ?? 0)
  return (
    <div
      className="space-y-2 pb-2 text-sm leading-relaxed [@media(max-height:360px)]:space-y-1 [@media(max-height:360px)]:text-xs/4"
      ref={panel}
      tabIndex={-1}
      onKeyDown={event => {
        if (phase !== 'confirm' || event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        cancel()
      }}
    >
      <div ref={status} role="status" className="text-body">
        {feedback && <p>{feedback}</p>}
        {phase === 'loading' ? (
          '正在统计视频暂存…'
        ) : phase === 'clearing' ? (
          '正在清理临时文件…'
        ) : phase === 'confirm' ? (
          <>
            <p>
              清理此浏览器中本站所有场次的闲置视频暂存？
              <span className="inline-block">预计释放约 {amount}。</span>
            </p>
            {usage?.candidates.some(
              item => 'record' in item && item.record.bytes < item.record.size,
            ) && <p>清理后，未收完的视频需要从头接收。</p>}
          </>
        ) : (
          <>
            {usage && (!usage.incomplete || usage.total > 0) && (
              <p>
                {usage.incomplete ? '可读取的' : ''}视频暂存占用约{' '}
                {formatFileSize(usage.total)}，其中 {amount} 可清理。
              </p>
            )}
            {(!usage || usage.incomplete) && (
              <p>浏览器无法读取或确认部分暂存的使用状态，这些文件不会清理。</p>
            )}
          </>
        )}
      </div>
      {phase === 'ready' && usage && usage.total > 0 && (
        <p>未收完的视频暂存 30 分钟。关页期间到期，下次打开本站时清理。</p>
      )}
      <p>正在使用的影片和已保存的文件都不受影响。</p>
      {/* A second tap in the same spot must never hit the destructive action. */}
      {phase === 'confirm' && (
        <div className="grid grid-cols-2 gap-2">
          <Button autoFocus type="button" onClick={cancel}>
            取消
          </Button>
          <Button type="button" variant="danger" onClick={clear}>
            确认清理
          </Button>
        </div>
      )}
      {phase === 'ready' && (
        <div className="grid grid-cols-2 gap-2">
          <Button
            ref={clean}
            type="button"
            disabled={!usage?.reclaimable}
            onClick={() => {
              setFeedback('')
              setPhase('confirm')
            }}
          >
            清理临时文件
          </Button>
          <Button
            ref={refresh}
            type="button"
            variant="quiet"
            onClick={() => {
              restore.current = 'refresh'
              panel.current?.focus({ preventScroll: true })
              setFeedback('')
              setPhase('loading')
            }}
          >
            重新统计
          </Button>
        </div>
      )}
    </div>
  )
}
