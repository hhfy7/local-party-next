import { MAINTENANCE_DRAIN_MS } from '@local-party/shared'
import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/stores/useAppStore'

// Only re-render forms when admission changes, including after a sleeping tab wakes.
export function useMaintenanceWithin(ms: number) {
  const deadline = useAppStore(s => s.maintenanceAt)
  return useSyncExternalStore(
    refresh => {
      if (deadline === null) return () => {}
      const delay = deadline - ms - Date.now()
      const timer = delay > 0 ? window.setTimeout(refresh, delay) : undefined
      document.addEventListener('visibilitychange', refresh)
      return () => {
        window.clearTimeout(timer)
        document.removeEventListener('visibilitychange', refresh)
      }
    },
    () => deadline !== null && Date.now() >= deadline - ms,
  )
}
export function useCreationPaused() {
  return useMaintenanceWithin(MAINTENANCE_DRAIN_MS)
}
