import type { RoomSnapshot } from '../state/recovery'
import type {
  CloseRecord,
  RoomEvent,
  SessionSummary,
  TaskRecord,
  TaskStatus,
  TransferStep,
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
  readonly settings: import('@local-party/shared').Settings
  checkpoint(rooms: RoomSnapshot[]): Promise<boolean>
  create(change: Change): void | Promise<void>
  save(changes: Change[]): Promise<boolean>
}

export const terminalTasks = [
  'completed',
  'rejected',
  'cancelled',
  'failed',
  'interrupted',
] as const satisfies readonly Exclude<TaskStatus, TransferStep>[]
export const isTerminalTask = (status: TaskStatus) =>
  terminalTasks.some(terminal => terminal === status)
