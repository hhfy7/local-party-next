import type {
  CloseRecord,
  RoomEvent,
  SessionSummary,
  TaskRecord,
  Problem,
} from '@local-party/shared'

export interface Change {
  session: SessionSummary
  event?: RoomEvent
  task?: TaskRecord
  operation?: CloseRecord
}

export interface Filters {
  sessionId?: string
  selected?: string
  from: number
  to: number
  problem?: Problem
  offset: number
}
export type Request =
  | { kind: 'start' | 'stop' | 'probe' | 'cleanup' }
  | { kind: 'create'; change: Change }
  | { kind: 'save'; changes: Change[] }
  | { kind: 'intent'; record: CloseRecord }
  | { kind: 'lookup'; operation: string }
  | { kind: 'history'; filters: Filters }
