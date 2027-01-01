import type { AppState } from '@/stores/useAppStore'

// Resume the same socket so its existing room and transfer listeners stay bound.
export function watchForegroundConnection(
  socket: NonNullable<AppState['socket']>,
) {
  let generation = 0
  let lastWake = -Infinity
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancel() {
    generation++
    clearTimeout(timer)
    lastWake = -Infinity
  }

  function wake() {
    if (document.hidden) {
      cancel()
      return
    }
    const now = performance.now()
    if (!socket.active || !navigator.onLine || now - lastWake < 1000) return
    lastWake = now
    const version = ++generation
    const connection = socket.id
    const engine = socket.io.engine

    function restart() {
      if (
        generation !== version ||
        document.hidden ||
        !navigator.onLine ||
        !socket.active ||
        socket.id !== connection ||
        socket.io.engine !== engine
      )
        return
      // connect() alone keeps the manager's existing backoff timer.
      socket.disconnect()
      socket.connect()
    }
    if (socket.connected) {
      socket.timeout(3000).emit('measure_latency', error => {
        if (error && socket.connected) restart()
      })
    } else if (
      engine?.readyState === 'opening' ||
      engine?.readyState === 'open'
    ) {
      // Allow a handshake started while the page was waking to complete.
      timer = setTimeout(restart, 1500)
    } else {
      restart()
    }
  }

  function restored(event: PageTransitionEvent) {
    if (event.persisted) wake()
  }
  document.addEventListener('visibilitychange', wake)
  window.addEventListener('pageshow', restored)
  window.addEventListener('online', wake)
  window.addEventListener('offline', cancel)
  return () => {
    cancel()
    document.removeEventListener('visibilitychange', wake)
    window.removeEventListener('pageshow', restored)
    window.removeEventListener('online', wake)
    window.removeEventListener('offline', cancel)
  }
}
