import { useEffect, useId, useRef, type ReactNode } from 'react'

export function Dialog({
  title,
  children,
  onCancel,
  sheet = false,
}: {
  title: string
  children: ReactNode
  onCancel: () => void
  sheet?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const element = ref.current
    const opener = document.activeElement
    element?.showModal()
    return () => {
      element?.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={event => {
        event.preventDefault()
        onCancel()
      }}
      className={`max-h-[calc(100dvh-2rem)] overflow-y-auto border-0 bg-white p-5 text-gray-900 shadow-xl backdrop:bg-black/50 ${
        sheet
          ? 'room-sheet fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none rounded-t-2xl pb-[max(1.5rem,env(safe-area-inset-bottom))] md:inset-0 md:m-auto md:max-w-md md:rounded-2xl'
          : 'room-dialog m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl'
      }`}
    >
      <h2 id={id} className="mb-3 text-lg font-semibold">
        {title}
      </h2>
      {children}
    </dialog>
  )
}
