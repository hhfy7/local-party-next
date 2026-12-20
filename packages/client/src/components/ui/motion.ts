const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')

export function motionAllowed() {
  return !document.hidden && !reduced?.matches
}

export function observeMotion(change: () => void) {
  document.addEventListener('visibilitychange', change)
  reduced?.addEventListener('change', change)
  return () => {
    document.removeEventListener('visibilitychange', change)
    reduced?.removeEventListener('change', change)
  }
}

// A short cue belongs to the visible change that triggered it. Drop it if
// the page is hidden or motion is turned off, including during a delay.
export function playFeedback(
  element: Element | null,
  frames: Keyframe[],
  timing: KeyframeAnimationOptions,
) {
  if (
    !motionAllowed() ||
    !element?.animate ||
    element.closest('[inert]') ||
    !element.getClientRects().length
  )
    return
  const animation = element.animate(frames, timing)
  function release() {
    animation.onfinish = animation.oncancel = null
    unobserve()
  }
  function stop() {
    release()
    animation.cancel()
  }
  const unobserve = observeMotion(stop)
  animation.onfinish = animation.oncancel = release
  return stop
}
