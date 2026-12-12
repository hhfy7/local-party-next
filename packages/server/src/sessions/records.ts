import type {
  CloseRecord,
  RoomEvent,
  SessionSummary,
  TaskRecord,
} from '@local-party/shared'

// A staged close uses a single ordered batch so an operation cannot be
// acknowledged independently of the session and its final task results.
export interface Change {
  session: SessionSummary
  event?: RoomEvent
  task?: TaskRecord
  operation?: CloseRecord
}

export interface SessionWriter {
  create(change: Change): void | Promise<void>
  save(changes: Change[]): Promise<boolean>
}
