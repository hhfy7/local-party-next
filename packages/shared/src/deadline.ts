// Socket events can run before an already due timer. Both paths must expire
// the same operation, without letting a late event extend the original window.
export function startDeadline(ms: number, expire: () => void) {
  const until = performance.now() + ms
  let active = true
  const timer = setTimeout(finish, ms)
  function cancel() {
    active = false
    clearTimeout(timer)
  }
  function finish() {
    if (!active) return
    cancel()
    expire()
  }
  return {
    cancel,
    expireIfDue() {
      if (performance.now() < until) return false
      finish()
      return true
    },
  }
}
