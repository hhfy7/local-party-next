import { motionAllowed, playFeedback } from '@/components/ui/motion'

// The card can grow after metadata arrives. Check the changed part, not
// just the card, so a reader above the fold never gets a deferred cue.
export function inChatView(
  element: Element | null | undefined,
): element is Element {
  const log = element?.closest('[role="log"]')
  if (!element || !log || !motionAllowed() || element.closest('[inert]'))
    return false
  const area = log.getBoundingClientRect()
  const rect = element.getBoundingClientRect()
  return (
    rect.right > Math.max(0, area.left) &&
    rect.left < Math.min(innerWidth, area.right) &&
    rect.bottom > Math.max(0, area.top) &&
    rect.top < Math.min(innerHeight, area.bottom)
  )
}

// Both the recommendation and its inline episode picker return focus
// immediately. Keep the active buttons stationary throughout the swap.
export function revealChoice(
  button: HTMLButtonElement | null,
  opening: boolean,
) {
  const row = button?.parentElement
  if (!inChatView(row)) return
  const hint = opening
    ? row.parentElement?.querySelector('.recommend-warning')
    : null
  const stopHint =
    hint &&
    playFeedback(
      hint,
      [
        { opacity: 0.15, transform: 'translateY(-6px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 205, easing: 'cubic-bezier(.2,.8,.2,1)' },
    )
  const stopRow = playFeedback(
    row,
    [
      { opacity: 0.45, backgroundColor: 'var(--accent-soft)' },
      { opacity: 1, backgroundColor: 'transparent' },
    ],
    {
      id: opening ? 'recommend-confirm' : 'recommend-return',
      duration: opening ? 210 : 160,
      easing: 'ease-out',
    },
  )
  return () => {
    stopHint?.()
    stopRow?.()
  }
}
