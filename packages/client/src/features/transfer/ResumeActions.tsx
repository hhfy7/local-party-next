import { useContext, useState } from 'react'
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
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState(false)
  const { id, transferId, bytes } = record
  const remaining = formatFileSize(record.size - record.bytes)
  const time = new Date(record.expiresAt).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
  const remove = async () => {
    setConfirming(false)
    if (invitation)
      return actions.acceptTransfer(invitation, false, {
        id,
        transferId,
        bytes,
        action: 'restart',
      })
    const removed = await discardResume(record).catch(() => false)
    setError(!removed)
  }
  return (
    <div className="share-decision">
      <p className="text-muted text-xs">
        本机已暂存 {formatFileSize(record.bytes)}，还需接收 {remaining}。
        <span className="inline-block tabular-nums">{time} 到期</span>
      </p>
      {error && (
        <p role="alert">暂时无法删除，请关闭正在使用该文件的页面后重试。</p>
      )}
      {confirming ? (
        <>
          <p role="alert">将删除已接收的部分，之后需要从头传输。</p>
          <div className="flex gap-2">
            <button onClick={() => setConfirming(false)}>保留暂存</button>
            <button onClick={remove}>
              {invitation ? '确认从头接收' : '确认删除'}
            </button>
          </div>
        </>
      ) : invitation ? (
        <div className="flex flex-wrap gap-2">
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
          <button onClick={() => setConfirming(true)}>从头接收</button>
          <button onClick={() => actions.rejectTransfer(invitation)}>
            拒绝
          </button>
        </div>
      ) : (
        <button onClick={() => setConfirming(true)}>删除暂存</button>
      )}
    </div>
  )
}
