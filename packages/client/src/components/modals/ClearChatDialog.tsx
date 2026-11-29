import { useEffect, useRef } from 'react'

export function ClearChatDialog({
  onClose,
  onConfirm,
}: {
  onClose: () => void
  onConfirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    const opener = document.activeElement
    element?.showModal()
    return () => {
      element?.close()
      if (opener instanceof HTMLElement) opener.focus()
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      aria-labelledby="clear-chat-title"
      onCancel={onClose}
      className="m-auto w-[calc(100%-2rem)] max-w-xs rounded-2xl bg-white p-5 text-gray-900 shadow-xl backdrop:bg-black/50"
    >
      <h2 id="clear-chat-title" className="mb-4 font-semibold">
        确定要清空所有聊天记录吗？
      </h2>
      <div className="flex gap-3">
        <button
          type="button"
          autoFocus
          onClick={onClose}
          className="min-h-11 flex-1 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200"
        >
          取消
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="min-h-11 flex-1 rounded-lg bg-red-700 text-white hover:bg-red-800"
        >
          清空
        </button>
      </div>
    </dialog>
  )
}
