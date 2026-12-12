import type { Diagnostic } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'

type Observation<T> = T extends Diagnostic
  ? Omit<T, 'sessionId' | 'revision' | 'seq'>
  : never
let seq = 0

// Never enqueue observations on a disconnected socket for a later membership.
export function report(
  observation: Observation<Diagnostic>,
  revision?: number,
) {
  const state = useAppStore.getState()
  if (
    !state.instanceId ||
    !state.connected ||
    !state.socket?.connected ||
    state.socket.id !== state.currentUser?.id ||
    (revision !== undefined && state.media.revision !== revision)
  )
    return
  state.socket.emit('diagnostic', {
    ...observation,
    sessionId: state.instanceId,
    revision: state.media.revision,
    seq: ++seq,
  })
}
