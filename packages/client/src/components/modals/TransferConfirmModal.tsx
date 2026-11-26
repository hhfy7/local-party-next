import { useEffect, useId, useRef } from 'react'
import type { TransferFileInfo } from '@local-party/shared/src/types'
import { formatFileSize } from '@/utils/fileHelpers'

interface Props {
  file: TransferFileInfo
  peer: string
  onConfirm: () => void
  onCancel: () => void
}

export function TransferConfirmModal({
  file,
  peer,
  onConfirm,
  onCancel,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      onCancel={event => {
        event.preventDefault()
      }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none rounded-t-2xl border-0 bg-white px-6 pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-gray-900 shadow-xl backdrop:bg-black/50 md:inset-0 md:m-auto md:max-w-md md:rounded-2xl"
    >
      <h2 id={title} className="text-lg font-bold">
        收到视频分享
      </h2>
      <p className="mt-2 text-sm text-gray-600">
        {peer}{' '}
        想把这个视频发给你。接收期间请保留页面，整部视频会暂存在浏览器内存中。
      </p>
      <div className="my-5 rounded-lg bg-gray-50 p-3">
        <p className="font-medium break-all">{file.name}</p>
        <p className="mt-1 text-sm text-gray-500">
          {formatFileSize(file.size)}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={onCancel}
          className="rounded-xl border border-gray-200 px-4 py-3 text-sm font-semibold"
        >
          拒绝
        </button>
        <button
          onClick={onConfirm}
          className="rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white"
        >
          接受
        </button>
      </div>
    </dialog>
  )
}
