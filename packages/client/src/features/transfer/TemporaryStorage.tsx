import { Button } from '@/components/ui/CinemaUI'
import { formatFileSize } from '@/utils/fileHelpers'
import { useEffect, useRef, useState } from 'react'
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
  const [usage, setUsage] = useState<TemporaryUsage>()
  const [phase, setPhase] = useState<
    'loading' | 'ready' | 'confirm' | 'clearing'
  >('loading')
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    if (phase !== 'loading') {
      panel.current?.scrollIntoView?.({ block: 'nearest' })
      return
    }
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
    <div className="space-y-2 pb-2 text-sm leading-relaxed" ref={panel}>
      <div role="status" className="text-body">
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
          <Button autoFocus type="button" onClick={() => setPhase('ready')}>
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
            type="button"
            variant="quiet"
            onClick={() => {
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
