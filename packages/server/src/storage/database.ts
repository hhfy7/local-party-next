import { migrate, schemaVersion } from './migrations'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Filters, Request } from './messages'
import { terminalTasks, type Change } from '../sessions/records'
import { problems } from '@local-party/shared'
import type { CloseRecord, HistoryRow, Problem } from '@local-party/shared'

const day = 86400000
const columns = 'sessionId,started,lastActive,ended,reason,peak,together,gap'
const terminal = "('" + terminalTasks.join("','") + "')"

export function database(file: string) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(file, { timeout: 0 })
  function transaction<T>(fn: () => T) {
    db.exec('BEGIN EXCLUSIVE')
    try {
      const value = fn()
      db.exec('COMMIT')
      return value
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  }
  function cleanup(now: number) {
    db.prepare(
      'DELETE FROM sessions WHERE COALESCE(ended,discovered) <= ?',
    ).run(now - 7 * day)
    db.prepare('DELETE FROM operations WHERE at <= ?').run(now - 30 * day)
  }
  function start() {
    if (file !== ':memory:') chmodSync(file, 0o600)
    db.exec(
      'PRAGMA locking_mode=EXCLUSIVE; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL',
    )
    transaction(() => {
      migrate(db)
      const now = Date.now()
      db.exec(`UPDATE operations SET result='unknown' WHERE result='pending';
               UPDATE tasks SET status='interrupted' WHERE status NOT IN ${terminal};`)
      db.prepare(
        "UPDATE sessions SET discovered=?,reason='interrupted',gap=1 WHERE reason IS NULL",
      ).run(now)
      cleanup(now)
    })
  }
  function write({ session: s, event: e, task: t, operation: o }: Change) {
    // An ended session is immutable, including on replay after a lost response.
    const result = db
      .prepare(
        `UPDATE sessions SET lastActive=?,ended=?,reason=?,peak=?,together=?,gap=max(gap,?)
      WHERE sessionId=? AND reason IS NULL`,
      )
      .run(
        s.lastActive,
        s.ended,
        s.reason,
        s.peak,
        s.together,
        s.gap,
        s.sessionId,
      )
    if (result.changes) {
      if (e)
        db.prepare(
          'INSERT INTO events(sessionId,at,member,kind,outcome,taskId,step,source,phase,result,elapsed,error,departure) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        ).run(
          s.sessionId,
          e.at,
          e.member,
          e.kind,
          e.outcome,
          e.taskId ?? null,
          e.step ?? null,
          e.source ?? null,
          e.phase ?? null,
          e.result ?? null,
          e.elapsed ?? null,
          e.error ?? null,
          e.departure ?? null,
        )
      if (t)
        db.prepare(
          `INSERT INTO tasks(taskId,sessionId,sender,receiver,started,updated,status,step,side,failure,transferLogRef) VALUES(?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(taskId) DO UPDATE SET updated=excluded.updated,status=excluded.status,step=excluded.step,
        side=excluded.side,failure=excluded.failure WHERE tasks.status NOT IN ${terminal}`,
        ).run(
          t.taskId,
          s.sessionId,
          t.sender,
          t.receiver,
          t.started,
          t.updated,
          t.status,
          t.step,
          t.side,
          t.failure,
          t.transferLogRef,
        )
      if (s.reason)
        db.prepare(
          `UPDATE tasks SET status='interrupted' WHERE sessionId=? AND status NOT IN ${terminal}`,
        ).run(s.sessionId)
    }
    if (o)
      db.prepare(
        "UPDATE operations SET result=? WHERE operation=? AND sessionId=? AND result='pending'",
      ).run(o.result, o.operation, s.sessionId)
  }
  function history(f: Filters) {
    const rows = db
      .prepare(
        `SELECT ${columns},
      (SELECT group_concat(DISTINCT kind) FROM events WHERE sessionId=s.sessionId AND kind IN (${problems.map(() => '?').join(',')})) issues,
      (SELECT group_concat(DISTINCT source) FROM events WHERE sessionId=s.sessionId AND kind='media') sources,
      (SELECT count(*) FROM events WHERE sessionId=s.sessionId AND kind='media') selections,
      (SELECT count(*) FROM events WHERE sessionId=s.sessionId AND kind='playError' AND source IN ('bilibili','youtube') AND outcome='started') loadFailures,
      (SELECT count(*) FROM events WHERE sessionId=s.sessionId AND kind='playError' AND source IN ('bilibili','youtube') AND outcome='recovered') loadRecovered,
      (SELECT count(*) FROM events WHERE sessionId=s.sessionId AND kind='sourceFailed') sourceFailures,
      (SELECT count(*) FROM tasks WHERE sessionId=s.sessionId) total,
      (SELECT count(*) FROM tasks WHERE sessionId=s.sessionId AND status='completed') completed
      FROM sessions s WHERE reason IS NOT NULL AND COALESCE(ended,discovered)>=? AND COALESCE(ended,discovered)<?
      AND (? IS NULL OR sessionId=?)
      AND (? IS NULL OR EXISTS(SELECT 1 FROM events WHERE sessionId=s.sessionId AND kind=?))
      ORDER BY COALESCE(ended,discovered) DESC,sessionId LIMIT 51 OFFSET ?`,
      )
      .all(
        ...problems,
        f.from,
        f.to,
        f.sessionId ?? null,
        f.sessionId ?? null,
        f.problem ?? null,
        f.problem ?? null,
        f.offset,
      )
    const id = f.selected ?? f.sessionId ?? ''
    const selected =
      db
        .prepare(
          `SELECT ${columns},roomLogRef FROM sessions WHERE sessionId=? AND reason IS NOT NULL`,
        )
        .get(id) ?? null
    return {
      rows: rows.slice(0, 50).map(
        ({ issues, sources, ...row }) =>
          ({
            ...row,
            sources: sources ? String(sources).split(',') : [],
            problems: issues ? (String(issues).split(',') as Problem[]) : [],
          }) as HistoryRow,
      ),
      more: rows.length > 50,
      selected,
      events: !selected
        ? []
        : db
            .prepare(
              'SELECT at,member,kind,outcome,taskId,step,source,phase,result,elapsed,error,departure FROM events WHERE sessionId=? ORDER BY seq',
            )
            .all(id),
      tasks: !selected
        ? []
        : db
            .prepare(
              'SELECT taskId,sender,receiver,started,updated,status,step,side,failure,transferLogRef FROM tasks WHERE sessionId=? ORDER BY started',
            )
            .all(id),
      operations: db
        .prepare('SELECT * FROM operations WHERE sessionId=? ORDER BY at')
        .all(id),
    }
  }
  function lookup(operation: string) {
    return db
      .prepare('SELECT * FROM operations WHERE operation=?')
      .get(operation) as unknown as CloseRecord | undefined
  }
  return (request: Request) => {
    switch (request.kind) {
      case 'start':
        return start()
      case 'stop':
        return db.close()
      case 'cleanup':
        return transaction(() => cleanup(Date.now()))
      case 'probe':
        return transaction(() =>
          db.exec(`PRAGMA user_version=${schemaVersion}`),
        )
      case 'create':
        return transaction(() => {
          const s = request.change.session
          db.prepare(
            'INSERT INTO sessions(sessionId,started,roomLogRef) VALUES(?,?,?)',
          ).run(s.sessionId, s.started, s.roomLogRef ?? null)
          write(request.change)
        })
      case 'save':
        return transaction(() => request.changes.forEach(write))
      case 'lookup':
        return lookup(request.operation)
      case 'intent':
        return transaction(() => {
          const r = request.record
          const old = lookup(r.operation)
          if (old) return old
          db.prepare('INSERT INTO operations VALUES(?,?,?,?,?,?,?)').run(
            r.operation,
            r.sessionId,
            r.at,
            r.reason,
            r.people,
            r.tasks,
            'pending',
          )
          return undefined
        })
      case 'history':
        return history(request.filters)
    }
  }
}
