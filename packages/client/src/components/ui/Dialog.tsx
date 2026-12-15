import { useEffect, useId, useRef, type ReactNode } from 'react'

export function Dialog({
  title,
  description,
  children,
  onCancel,
  sheet = false,
  anchored = false,
}: {
  title: string
  description?: ReactNode
  children: ReactNode
  onCancel: () => void
  sheet?: boolean
  anchored?: boolean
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
      aria-describedby={description ? `${id}-description` : undefined}
      onCancel={event => {
        event.preventDefault()
        onCancel()
      }}
      className={`bg-panel text-body max-h-[calc(100dvh-2rem)] overflow-y-auto border-0 p-5 shadow-xl backdrop:bg-black/50 ${
        anchored
          ? 'queue-panel fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none rounded-t-2xl pb-[max(1.5rem,env(safe-area-inset-bottom))] md:right-auto md:bottom-5 md:left-5 md:max-w-md md:rounded-2xl'
          : sheet
            ? 'room-sheet fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none rounded-t-2xl pb-[max(1.5rem,env(safe-area-inset-bottom))] md:inset-0 md:m-auto md:max-w-md md:rounded-2xl'
            : 'room-dialog m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl'
      }`}
    >
      <h2 id={id} className="mb-3 text-lg font-semibold">
        {title}
      </h2>
      {description && (
        <p
          id={`${id}-description`}
          className="text-muted text-sm leading-relaxed"
        >
          {description}
        </p>
      )}
      {children}
    </dialog>
  )
}
