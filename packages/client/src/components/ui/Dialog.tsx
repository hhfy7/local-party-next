import { useLayoutEffect, useId, useRef, type ReactNode } from 'react'

export function Dialog({
  title,
  description,
  children,
  onCancel,
  sheet = false,
  anchored = false,
  nearby = false,
}: {
  title: string
  description?: ReactNode
  children: ReactNode
  onCancel: () => void
  sheet?: boolean
  anchored?: boolean
  nearby?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const element = ref.current
    const opener = document.activeElement
    if (!element) return
    element.showModal()
    // A top-layer dialog can sit next to a control inside a scrolling list
    // without being clipped by that list. Keep the trigger visible when possible.
    const position = () => {
      if (!(opener instanceof HTMLElement)) return
      const box = opener.getBoundingClientRect()
      const width = element.offsetWidth
      const height = element.offsetHeight
      const left = Math.min(box.right - width, innerWidth - width - 12)
      const below = box.bottom + 6
      const top =
        below + height <= innerHeight - 12
          ? below
          : box.top - height >= 18
            ? box.top - height - 6
            : innerHeight - height - 12
      element.style.left = Math.max(12, left) + 'px'
      element.style.top = Math.max(12, top) + 'px'
    }
    let observer: ResizeObserver | undefined
    if (nearby) {
      position()
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(position)
        observer.observe(element)
      }
      window.addEventListener('resize', position)
      document.addEventListener('scroll', position, true)
    }
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', position, true)
      element.close()
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true })
    }
  }, [nearby])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      aria-describedby={description ? `${id}-description` : undefined}
      onCancel={event => {
        event.preventDefault()
        onCancel()
      }}
      onClick={event => {
        if (!nearby || event.target !== event.currentTarget) return
        const box = event.currentTarget.getBoundingClientRect()
        if (
          event.clientX < box.left ||
          event.clientX > box.right ||
          event.clientY < box.top ||
          event.clientY > box.bottom
        )
          onCancel()
      }}
      className={`bg-panel text-body max-h-[calc(100dvh-2rem)] overflow-y-auto border-0 p-5 shadow-xl ${nearby || anchored ? 'backdrop:bg-black/10' : 'backdrop:bg-black/50'} ${
        nearby
          ? 'ring-line fixed inset-auto m-0 w-[calc(100%-1.5rem)] max-w-[19rem] rounded-2xl ring-1'
          : anchored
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
