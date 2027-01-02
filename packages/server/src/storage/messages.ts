import type { CloseRecord, Problem } from '@local-party/shared'
import type { Change } from '../sessions/records'

export interface Filters {
  query?: string
  sessionId?: string
  selected?: string
  from: number
  to: number
  problem?: Problem
  offset: number
  eventOffset?: number
  taskOffset?: number
  summaryOnly?: boolean
}
export type Request =
  | { kind: 'settings' }
  | {
      kind: 'configure'
      snapshot: import('@local-party/shared').SettingsSnapshot
    }
  | { kind: 'checkpoint'; rooms: import('../state/recovery').RoomSnapshot[] }
  | { kind: 'start' | 'stop' | 'probe' | 'cleanup' }
  | { kind: 'create'; change: Change }
  | { kind: 'save'; changes: Change[] }
  | { kind: 'intent'; record: CloseRecord }
  | { kind: 'lookup'; operation: string }
  | { kind: 'liveTask'; number: string }
  | { kind: 'history'; filters: Filters }
