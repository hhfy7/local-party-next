import { type MouseEvent, useContext, useRef, useState } from 'react'
import { formatFileSize } from '@/utils/fileHelpers'
import { ShareContext } from './shareContext'
import { discardResume, type ResumeRecord } from './resumeStore'

export function ResumeActions({
  record,
  invitation,
}: {
  record: ResumeRecord
  invitation: string | undefined
}) {
  const { actions } = useContext(ShareContext)!.p2p
  const trigger = useRef<HTMLButtonElement>(null)
  const [confirming, setConfirming] = useState<{
    x: number
    y: number
    until: number
  }>()
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState(false)
  const { id, transferId, bytes } = record
  const remaining = formatFileSize(record.size - bytes)
  const time = new Date(record.expiresAt).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })

  function cancel() {
    setConfirming(undefined)
    trigger.current?.focus({ preventScroll: true })
  }

  async function remove(event: MouseEvent) {
    if (!confirming || removing) return
    // The chat follows the bottom edge. Even a confirmation on a different
    // row may land under the pointer after the feed resizes.
    if (
      event.detail > 0 &&
      performance.now() < confirming.until &&
      Math.hypot(event.clientX - confirming.x, event.clientY - confirming.y) <=
        16
    ) {
      trigger.current?.focus({ preventScroll: true })
      return
    }
    setRemoving(true)
    if (invitation)
      return actions.acceptTransfer(invitation, false, {
        id,
        transferId,
        bytes,
        action: 'restart',
      })
    const removed = await discardResume(record).catch(() => false)
    setError(!removed)
    setConfirming(undefined)
    setRemoving(false)
  }

  return (
    <>
      <p className="share-hint tabular-nums">
        本机已暂存 {formatFileSize(bytes)}，还需接收 {remaining}。
        <span className="inline-block">{time} 到期</span>
      </p>
      {error && (
        <p role="alert">暂时无法删除，请关闭正在使用该文件的页面后重试。</p>
      )}
      {confirming && <p role="alert">将删除已接收的部分，之后需要从头传输。</p>}
      <div
        className="resume-choices"
        onKeyDown={event => {
          if (event.key === 'Escape' && confirming && !removing) {
            event.stopPropagation()
            cancel()
          }
        }}
      >
        {!confirming && invitation && (
          <button
            className="share-accept"
            onClick={() =>
              actions.acceptTransfer(invitation, false, {
                id,
                transferId,
                bytes,
                action: 'continue',
              })
            }
          >
            继续接收
          </button>
        )}
        {/* The same button becomes the safe choice and keeps keyboard focus. */}
        <button
          ref={trigger}
          disabled={removing}
          onClick={event => {
            if (confirming) return cancel()
            event.currentTarget.focus({ preventScroll: true })
            setError(false)
            setConfirming({
              x: event.clientX,
              y: event.clientY,
              until: event.detail > 0 ? performance.now() + 500 : 0,
            })
          }}
        >
          {confirming ? '保留暂存' : invitation ? '从头接收' : '删除暂存'}
        </button>
        {confirming ? (
          <button
            className="resume-confirm"
            disabled={removing}
            onClick={remove}
          >
            {invitation ? '确认从头接收' : '确认删除'}
          </button>
        ) : invitation ? (
          <button onClick={() => actions.rejectTransfer(invitation)}>
            拒绝
          </button>
        ) : null}
      </div>
    </>
  )
}
