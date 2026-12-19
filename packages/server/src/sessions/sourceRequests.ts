import type {
  Failure,
  RoomEvent,
  SourceAttempt,
  SourcePhase,
  SourceResult,
} from '@local-party/shared'
import { log, roomFields } from '../logger'
import { SourceError } from '../sources/types'
import type { RoomState } from '../state/RoomState'
import { platform } from './sourceQuality'

const actions = {
  identify: 'identify_video',
  resolve: 'select_video',
  refresh: 'refresh_stream',
} as const

function failure(error: unknown) {
  const known = error instanceof SourceError
  const reply: Failure = known
    ? { success: false, code: error.code, error: error.message }
    : {
        success: false,
        code: 'source_unavailable',
        error: '暂时无法获取视频信息，请稍后重试',
      }
  const timeout = error instanceof Error && error.name === 'TimeoutError'
  const result: SourceResult = timeout
    ? 'timeout'
    : reply.code === 'unsupported_source'
      ? 'unsupported'
      : reply.code === 'part_missing'
        ? 'part'
        : 'unavailable'
  const details = known
    ? error.diagnostic
    : { reason: timeout ? 'timeout' : 'unexpected' }
  return { reply, result, details }
}

export class SourceRequests {
  private attempt: SourceAttempt | undefined
  constructor(
    private room: RoomState,
    private record: (event: RoomEvent) => void,
  ) {}
  clear() {
    this.attempt = undefined
  }
  latest() {
    return this.attempt && Date.now() - this.attempt.at < 300000
      ? this.attempt
      : undefined
  }
  // The caller discards superseded selections. Only a request actually sent
  // upstream counts towards room history and the provider window.
  start(source: SourceAttempt['source'], phase: SourcePhase) {
    const revision = this.room.media.revision
    const attempt =
      phase === 'refresh' ? undefined : { phase, source, at: Date.now() }
    let started: number | undefined
    let finished = false
    const sent = () => {
      started = Date.now()
      if (attempt) this.attempt = attempt
    }
    if (phase !== 'identify') sent()
    const discard = () => {
      finished = true
      if (attempt === this.attempt) this.clear()
    }
    const finish = (error?: ReturnType<typeof failure>, version?: number) => {
      if (finished) return 0
      finished = true
      const at = Date.now()
      const elapsed = started === undefined ? 0 : Math.max(0, at - started)
      const result: SourceResult = error?.result ?? 'ok'
      const facts = { phase, source, result, elapsed }
      const context = {
        ...roomFields(this.room),
        revision,
        source,
        phase,
        action: actions[phase],
        result,
        durationMs: elapsed,
        upstream: started !== undefined,
      }
      if (error)
        log('source.failed', {
          ...context,
          code: error.reply.code,
          ...error.details,
        })
      else
        log(phase === 'refresh' ? 'source.refreshed' : 'source.succeeded', {
          ...context,
          version,
        })
      if (started === undefined) return elapsed
      if (attempt && attempt === this.attempt)
        this.attempt = { ...attempt, result, elapsed, at }
      if (source === 'bilibili')
        platform.request(this.room.instanceId, phase, result, at)
      this.record({
        at,
        kind: error ? 'sourceFailed' : 'sourceOk',
        member: null,
        outcome: null,
        ...facts,
      })
      return elapsed
    }
    return {
      sent,
      discard,
      success: (version?: number) => finish(undefined, version),
      failed: (error: unknown) => {
        const outcome = failure(error)
        finish(outcome)
        return outcome.reply
      },
    }
  }
}
