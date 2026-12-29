import type { DatabaseSync } from 'node:sqlite'
import { historyPageSize, problems } from '@local-party/shared/admin'
import { terminalTasks } from '../sessions/records'
import type { Filters } from './messages'

const columns =
  'sessionId,started,lastActive,ended,reason,peak,together,gap,roomCode,roomName'
const taskColumns =
  'taskId,sender,receiver,started,updated,status,step,side,failure,transferLogRef,senderName,receiverName,diagnosis'
function readTask({ diagnosis, ...task }: Record<string, unknown>) {
  return diagnosis
    ? { ...task, diagnosis: JSON.parse(String(diagnosis)) }
    : task
}

// Older results may already have left the five-item live list.
export function liveTask(db: DatabaseSync, number: string) {
  const row = db
    .prepare(
      `SELECT sessionId,${taskColumns} FROM tasks
    WHERE sessionId IN (SELECT sessionId FROM sessions WHERE reason IS NULL)
    AND (taskId=? OR transferLogRef=?) AND status IN (${terminalTasks.map(() => '?').join(',')})`,
    )
    .get(number, number, ...terminalTasks)
  if (!row) return
  const { sessionId, ...task } = row
  return { sessionId, task: readTask(task) }
}

const onlineError = "kind='playError' AND source IN ('bilibili','youtube')"

// Aggregate across the complete session, even if the visible page is all
// recent activity. Only the last few source names need to cross the Worker.
function playbackSummary(db: DatabaseSync, id: string) {
  const counts = db
    .prepare(
      `SELECT
    count(*) FILTER (WHERE kind='media') selections,
    count(*) FILTER (WHERE ${onlineError} AND outcome='started') loadFailures,
    count(*) FILTER (WHERE ${onlineError} AND outcome='recovered') loadRecovered,
    count(*) FILTER (WHERE kind='playError' AND outcome='recovered' AND result='automatic') automaticRecoveries,
    count(*) FILTER (WHERE kind='manualRetry') manualRetries,
    round(avg(elapsed) FILTER (WHERE ${onlineError} AND outcome='recovered')) meanRecoveryMs,
    count(DISTINCT member) FILTER (WHERE ${onlineError} AND outcome='started') affected,
    count(*) FILTER (WHERE kind='buffering' AND outcome='started') buffering,
    count(*) FILTER (WHERE kind='buffering' AND outcome='recovered') bufferRecovered,
    sum(elapsed) FILTER (WHERE kind='buffering' AND outcome='recovered') bufferMs
    FROM events WHERE sessionId=?`,
    )
    .get(id)
  const recentSources = db
    .prepare(
      "SELECT source FROM events WHERE sessionId=? AND kind='media' ORDER BY seq DESC LIMIT 10",
    )
    .all(id)
    .map(row => row.source)
    .reverse()
  const requests = db
    .prepare(
      `SELECT phase,count(*) total,count(*) FILTER (WHERE kind='sourceFailed') failed
    FROM events WHERE sessionId=? AND phase IS NOT NULL GROUP BY phase ORDER BY min(seq)`,
    )
    .all(id)
  return { ...counts, recentSources, requests }
}

export function history(db: DatabaseSync, f: Filters) {
  const number =
    f.query && /^(?:[a-f0-9]{12}|[a-f0-9]{20})$/i.test(f.query)
      ? f.query.toLowerCase()
      : null
  // Page sessions before fetching the per-session statistics.
  const rows = db
    .prepare(
      `WITH page AS MATERIALIZED (
      SELECT ${columns},COALESCE(ended,discovered) AS recent
      FROM sessions s WHERE reason IS NOT NULL AND COALESCE(ended,discovered)>=? AND COALESCE(ended,discovered)<?
      AND (? IS NULL OR sessionId=? OR roomLogRef=? OR
        (? IS NOT NULL AND EXISTS(SELECT 1 FROM tasks WHERE sessionId=s.sessionId AND (taskId=? OR transferLogRef=?))) OR
        roomCode=upper(?) OR instr(roomName,?)>0 OR EXISTS(
        SELECT 1 FROM events WHERE sessionId=s.sessionId AND (instr(memberName,?)>0 OR instr(previousName,?)>0)))
      AND (? IS NULL OR sessionId=?)
      AND (? IS NULL OR EXISTS(SELECT 1 FROM events WHERE sessionId=s.sessionId AND kind=?))
      ORDER BY recent DESC,sessionId LIMIT ? OFFSET ?
      )
      SELECT ${columns},
      (SELECT group_concat(DISTINCT kind) FROM events WHERE sessionId=s.sessionId AND kind IN (${problems.map(() => '?').join(',')})) issues,
      (SELECT group_concat(DISTINCT source) FROM events WHERE sessionId=s.sessionId AND kind='media') sources,
      (SELECT count(*) FROM events WHERE sessionId=s.sessionId AND kind='media') selections,
      (SELECT count(*) FROM events WHERE sessionId=s.sessionId AND ${onlineError} AND outcome='started') loadFailures,
      (SELECT count(*) FROM events WHERE sessionId=s.sessionId AND ${onlineError} AND outcome='recovered') loadRecovered,
      (SELECT count(*) FROM events WHERE sessionId=s.sessionId AND kind='sourceFailed') sourceFailures,
      (SELECT count(*) FROM tasks WHERE sessionId=s.sessionId) total,
      (SELECT count(*) FROM tasks WHERE sessionId=s.sessionId AND status='completed') completed
      FROM page s ORDER BY recent DESC,sessionId`,
    )
    .all(
      f.from,
      f.to,
      f.query ?? null,
      ...Array(5).fill(number),
      ...Array(4).fill(f.query ?? null),
      f.sessionId ?? null,
      f.sessionId ?? null,
      f.problem ?? null,
      f.problem ?? null,
      historyPageSize.rooms + 1,
      f.offset,
      ...problems,
    )
  const id = f.selected ?? f.sessionId ?? (number?.length === 20 ? number : '')
  const selected =
    db
      .prepare(
        `SELECT ${columns},roomLogRef FROM sessions WHERE sessionId=? AND reason IS NOT NULL`,
      )
      .get(id) ?? null
  // Ended sessions are immutable. Newest page first, chronological order
  // inside a page. seq and taskId disambiguate equal millisecond timestamps.
  const detail = selected && !f.summaryOnly
  const events = detail
    ? db
        .prepare(
          `SELECT at,member,kind,outcome,taskId,step,source,phase,result,elapsed,error,departure,memberName,previousName
      FROM events WHERE sessionId=? ORDER BY seq DESC LIMIT ? OFFSET ?`,
        )
        .all(id, historyPageSize.events + 1, f.eventOffset ?? 0)
    : []
  // An exact task lookup must locate older shares beyond the first page.
  const taskMatch =
    detail &&
    number &&
    !!db
      .prepare(
        'SELECT 1 FROM tasks WHERE sessionId=? AND (taskId=? OR transferLogRef=?)',
      )
      .get(id, number, number)
  const tasks = detail
    ? db
        .prepare(
          `SELECT ${taskColumns}
      FROM tasks WHERE sessionId=? AND (? IS NULL OR taskId=? OR transferLogRef=?)
      ORDER BY started DESC, taskId DESC LIMIT ? OFFSET ?`,
        )
        .all(
          id,
          taskMatch ? number : null,
          number,
          number,
          historyPageSize.tasks + 1,
          taskMatch ? 0 : (f.taskOffset ?? 0),
        )
    : []
  return {
    rows: rows
      .slice(0, historyPageSize.rooms)
      .map(({ issues, sources, ...row }) => ({
        ...row,
        sources: sources ? String(sources).split(',') : [],
        problems: issues ? String(issues).split(',') : [],
      })),
    more: rows.length > historyPageSize.rooms,
    selected,
    playback: detail ? playbackSummary(db, id) : undefined,
    events: events.slice(0, historyPageSize.events).reverse(),
    moreEvents: events.length > historyPageSize.events,
    tasks: tasks.slice(0, historyPageSize.tasks).reverse().map(readTask),
    ...(taskMatch && { taskMatch: true }),
    moreTasks: tasks.length > historyPageSize.tasks,
    operations: db
      .prepare('SELECT * FROM operations WHERE sessionId=? ORDER BY at')
      .all(id),
  }
}
