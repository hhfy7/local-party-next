import { playbackIssues } from './types'
import type { VideoSiteId } from './videoLinks'
import type {
  FailureKind,
  IceStatus,
  IceTrace,
  TransferCheckpoint,
  PlaybackSample,
  FollowState,
  PlaybackCommand,
  PlaybackIssue,
  StreamError,
  TransferResult,
  TransferStep,
} from './types'

export const adminSearchLimit = 2048

export const problems = [
  ...playbackIssues,
  'stalled',
  'failed',
  'missing',
  'sourceFailed',
] as const
export type Problem = (typeof problems)[number]

export const closeReasons = ['abuse', 'support', 'maintenance'] as const
type CloseReason = (typeof closeReasons)[number]
export interface CloseRequest {
  sessionId: string
  operation: string
  impact: string
  reason: CloseReason
}
export interface CloseRecord {
  operation: string
  sessionId: string
  at: number
  reason: CloseReason
  people: number
  tasks: number
  result: 'pending' | 'closed' | 'changed' | 'unknown'
}
export type Ending = 'empty' | 'admin' | 'interrupted'
export interface SessionSummary {
  roomCode?: string | null
  roomName?: string | null
  /** Only populated on records created before ID unification. */
  roomLogRef?: string | null
  sessionId: string
  started: number
  lastActive: number
  ended: number | null
  reason: Ending | null
  peak: number
  together: number | null
  gap: number
}
export type TaskStatus = TransferStep | TransferResult['status'] | 'interrupted'
export type IceObservation = IceStatus & { at: number; sampledAt?: number }
export interface TransferSignals {
  iceRestarts: number
  offerForwarded: boolean
  answeredRound?: number
  senderCandidates: number
  receiverCandidates: number
  senderMappedRound?: number
  receiverMappedRound?: number
}
export interface TransferDiagnosis {
  senderTrace?: IceTrace
  receiverTrace?: IceTrace
  senderBuild?: string
  receiverBuild?: string
  iceTimeline?: string
  failureReason?: string
  failureDetails?: string
  signals?: TransferSignals
  overlap?: boolean
  interrupted?: boolean
  senderIce?: IceObservation
  receiverIce?: IceObservation
  noResponse?: boolean
  bothMapped?: boolean
  stalledSince?: number
  connectingAt?: number
  checkpoint?: TransferCheckpoint
  percent?: number
  selectedAt?: number
  readyAt?: number
  submittedAt?: number
  arrivedAt?: number
  writtenAt?: number
  acknowledgedAt?: number
  committedAt?: number
  retryAt?: number[]
  feedbackAt?: number
}
export interface TaskRecord {
  senderName?: string | null
  receiverName?: string | null
  diagnosis?: TransferDiagnosis
  /** Only populated on records created before ID unification. */
  transferLogRef?: string | null
  taskId: string
  sender: string
  receiver: string
  started: number
  updated: number
  status: TaskStatus
  step: TransferStep
  side: 'sender' | 'receiver' | null
  failure: FailureKind | null
}
// Only coarse classifications cross the admin boundary. No media identities.
type SourceKind = 'file' | VideoSiteId
export const sourcePhases = ['identify', 'resolve', 'refresh'] as const
export type SourcePhase = (typeof sourcePhases)[number]
export type SourceResult =
  'ok' | 'timeout' | 'unsupported' | 'part' | 'unavailable'
export interface SourceAttempt {
  source: Exclude<SourceKind, 'file'>
  phase: 'identify' | 'resolve'
  at: number
  result?: SourceResult
  elapsed?: number
}
export interface LivePlayback {
  source: SourceKind
  part?: number
  duration?: number
  estimated: boolean
  position?: number
  rate?: number
  identifyMs?: number
  resolveMs?: number
}
export interface PlatformHealth {
  since: number
  requests: {
    phase: SourcePhase
    total: number
    failed: number
    affected: number
    lastSuccess?: number
  }[]
  affectedMembers: number
  recoveries: number
  automaticRecoveries: number
  repeatedMembers: number
  meanRecoveryMs?: number
}
export type Activity =
  | 'created'
  | 'joined'
  | 'renamed'
  | 'unconfirmed'
  | 'returned'
  | 'left'
  | 'disconnected'
  | 'host'
  | 'media'
  | 'sourceOk'
  | 'address'
  | 'retry'
  | 'manualRetry'
  | 'resumed'
  | 'frame'
  | 'matched'
  | 'together'
  | 'empty'
  | 'admin'
  | 'interrupted'
  | 'task'
  | Problem
export type Departure =
  'leave' | 'switch' | 'timeout' | 'replaced' | 'removed' | 'disconnect'
export interface RoomEvent {
  memberName?: string | null
  previousName?: string | null
  departure?: Departure
  at: number
  member: string | null
  kind: Activity
  outcome: 'started' | 'recovered' | 'unknown' | null
  taskId?: string
  step?: TaskStatus
  source?: SourceKind
  phase?: SourcePhase
  result?: SourceResult | 'automatic' | 'manual'
  elapsed?: number
  error?: StreamError
}
export interface LiveTask extends TaskRecord {
  percent?: number
  speed?: number
  feedback?: number
  stalled?: boolean
  stale?: boolean
}
export interface LiveMember {
  sample?: PlaybackSample
  buffers?: { count: number; ms: number }
  confirmed: boolean
  alias: string
  name: string
  host: boolean
  ready: boolean
  issueSince?: number
  recovery?: 'refreshing' | 'decoding' | 'retry'
  error?: StreamError
  mode: FollowState | 'host'
  playing: boolean
  feedback?: number
  issue?: PlaybackIssue
  stale: boolean
}
export interface LiveRoom extends SessionSummary {
  online: number
  playback?: LivePlayback
  attempt?: SourceAttempt
  code: string
  name: string
  stage: PlaybackCommand['state'] | 'lobby' | 'reconnecting' | 'empty'
  members: LiveMember[]
  tasks: LiveTask[]
  recentTasks?: TaskRecord[]
  attention: boolean
  missing: boolean
  impact: string
  events: RoomEvent[]
}
export function findLiveTask(room: LiveRoom, number: string) {
  const matches = (task: TaskRecord) =>
    task.taskId === number || task.transferLogRef === number
  return room.tasks.find(matches) ?? room.recentTasks?.find(matches)
}

export function matchesLiveRoom(room: LiveRoom, number: string) {
  return (
    room.sessionId === number ||
    room.roomLogRef === number ||
    !!findLiveTask(room, number)
  )
}

export interface Dashboard {
  platform: PlatformHealth
  rooms: LiveRoom[]
  writable: boolean
  at: number
}
interface HistoryRow extends Omit<SessionSummary, 'roomLogRef'> {
  sources: SourceKind[]
  selections: number
  loadFailures: number
  loadRecovered: number
  sourceFailures: number
  problems: Problem[]
  total: number
  completed: number
}
export const historyPageSize = { rooms: 50, events: 200, tasks: 50 } as const
export interface PlaybackSummary {
  selections: number
  recentSources: (SourceKind | null)[]
  requests: { phase: SourcePhase; total: number; failed: number }[]
  loadFailures: number
  loadRecovered: number
  automaticRecoveries: number
  manualRetries: number
  meanRecoveryMs: number | null
  affected: number
  buffering: number
  bufferRecovered: number
  bufferMs: number | null
}
export interface HistoryPage {
  taskMatch?: boolean
  moreEvents: boolean
  moreTasks: boolean
  playback?: PlaybackSummary
  rows: HistoryRow[]
  more: boolean
  selected: SessionSummary | null
  events: RoomEvent[]
  tasks: TaskRecord[]
  operations: CloseRecord[]
}
export * from './settings'
