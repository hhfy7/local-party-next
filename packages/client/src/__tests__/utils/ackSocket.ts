import type { Mock } from 'vitest'
import type { AppState } from '@/stores/useAppStore'

export function ackSocket(id: string, emitWithAck: Mock) {
  return {
    id,
    connected: true,
    timeout: () => ({ emitWithAck }),
  } as unknown as AppState['socket']
}
