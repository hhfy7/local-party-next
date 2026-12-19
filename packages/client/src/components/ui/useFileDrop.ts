import { useState, type DragEvent } from 'react'

export function preventFileNavigation(event: DragEvent) {
  if (event.dataTransfer.types?.includes('Files')) event.preventDefault()
}

// Keep text and link drops native, including inside a picker. Never drop
// through a top-layer dialog to the stage that happens to contain it.
export function useFileDrop(
  accept: (files: FileList) => void,
  { enabled = true, busy = false } = {},
) {
  const [inside, setInside] = useState(false)
  const dragging = enabled && inside
  function onSurface(event: DragEvent) {
    return (
      enabled &&
      !(
        event.target instanceof Element &&
        event.target.closest('dialog, [popover]')
      )
    )
  }
  const handlers = {
    onDragOver(event: DragEvent) {
      if (!event.dataTransfer.types?.includes('Files')) return
      event.preventDefault()
      const active = onSurface(event)
      event.dataTransfer.dropEffect = active && !busy ? 'copy' : 'none'
      setInside(active)
    },
    onDragLeave(event: DragEvent) {
      const next = event.relatedTarget
      if (!(next instanceof Node) || !event.currentTarget.contains(next))
        setInside(false)
    },
    onDrop(event: DragEvent) {
      setInside(false)
      const { files } = event.dataTransfer
      if (!files?.length && !event.dataTransfer.types?.includes('Files')) return
      event.preventDefault()
      if (onSurface(event) && !busy) accept(files)
    },
    onDragEnd() {
      setInside(false)
    },
  }
  return { dragging, handlers }
}
