import { useCallback, useState, type ReactElement } from 'react'
import { OverlayState } from './overlayMotion'
import './overlays.css'

// The caller dismisses the overlay and releases the native focus trap in
// the same commit. Retain the inert surface only for its CSS transition.
export function OverlayPresence({
  children,
}: {
  children: ReactElement | false | null | undefined
}) {
  const [last, setLast] = useState({
    content: children,
    closing: false,
    key: 0,
  })
  const release = useCallback(
    () =>
      setLast(previous =>
        previous.closing ? { content: null, closing: false, key: 0 } : previous,
      ),
    [],
  )
  // A quick reopen starts a new interaction. A checked recipient, search
  // text or confirmation from the dismissed panel must never carry over.
  if (children && (last.closing || children !== last.content)) {
    setLast({
      content: children,
      closing: false,
      key: last.key + Number(last.closing),
    })
  } else if (!children && last.content && !last.closing) {
    setLast({ ...last, closing: true })
  }
  if (!last.content) return null
  return (
    <OverlayState
      key={last.key}
      value={{
        release: last.closing ? release : null,
        reopening: last.key > 0,
      }}
    >
      {last.content}
    </OverlayState>
  )
}
