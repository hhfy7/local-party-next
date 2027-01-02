import { defaultSettings, validSettings } from '@local-party/shared/admin'
import { snapshots } from './snapshots'
import { migrate, schemaVersion } from './migrations'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Request } from './messages'
import { terminalTasks, type Change } from '../sessions/records'
import { history, liveTask } from './history'
import type { CloseRecord } from '@local-party/shared'

const day = 86400000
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
  let cache: ReturnType<typeof snapshots>
  function cleanupHistory(now: number) {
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
    return transaction(() => {
      migrate(db)
      // Independent of history and snapshots, so a previous release can still open the file.
      db.exec(`CREATE TABLE IF NOT EXISTS system_settings (
        id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, payload TEXT NOT NULL
      )`)
      db.prepare('INSERT OR IGNORE INTO system_settings VALUES(1, 0, ?)').run(
        JSON.stringify(defaultSettings),
      )
      const now = Date.now()
      cleanupHistory(now)
      cache = snapshots(db, file, now)
      const rooms = cache.restore()
      db.exec(`UPDATE operations SET result='unknown' WHERE result='pending';
               UPDATE tasks SET status='interrupted' WHERE status NOT IN ${terminal};`)
      db.prepare(
        "UPDATE sessions SET discovered=?,reason='interrupted',gap=1 WHERE reason IS NULL AND sessionId NOT IN (SELECT sessionId FROM room_snapshots)",
      ).run(now)
      return rooms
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
          'INSERT INTO events(sessionId,at,member,kind,outcome,taskId,step,source,phase,result,elapsed,error,departure,memberName,previousName) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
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
          e.memberName ?? null,
          e.previousName ?? null,
        )
      if (t)
        db.prepare(
          `INSERT INTO tasks(taskId,sessionId,sender,receiver,started,updated,status,step,side,failure,transferLogRef,senderName,receiverName,diagnosis) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(taskId) DO UPDATE SET updated=excluded.updated,status=excluded.status,step=excluded.step,
        side=excluded.side,failure=excluded.failure,diagnosis=excluded.diagnosis WHERE tasks.status NOT IN ${terminal}`,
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
          t.transferLogRef ?? null,
          t.senderName ?? null,
          t.receiverName ?? null,
          t.diagnosis ? JSON.stringify(t.diagnosis) : null,
        )
      if (s.reason) cache.remove(s.sessionId)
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
  function lookup(operation: string) {
    return db
      .prepare('SELECT * FROM operations WHERE operation=?')
      .get(operation) as unknown as CloseRecord | undefined
  }
  return (request: Request) => {
    switch (request.kind) {
      case 'start':
        return start()
      case 'settings': {
        const row = db
          .prepare('SELECT revision,payload FROM system_settings WHERE id=1')
          .get()
        const values: unknown = JSON.parse(String(row?.payload))
        if (!validSettings(values) || !Number.isSafeInteger(row?.revision))
          throw Error('系统设置无效')
        return { revision: Number(row!.revision), values }
      }
      case 'configure': {
        const { revision, values } = request.snapshot
        return (
          db
            .prepare(
              'UPDATE system_settings SET revision=revision+1,payload=? WHERE id=1 AND revision=?',
            )
            .run(JSON.stringify(values), revision).changes === 1
        )
      }
      case 'stop':
        return db.close()
      case 'checkpoint':
        return transaction(() =>
          request.rooms.forEach(room => cache.save(room)),
        )
      case 'cleanup':
        return transaction(() => {
          const now = Date.now()
          cleanupHistory(now)
          cache.cleanup(now)
        })
      case 'probe':
        return transaction(() =>
          db.exec(`PRAGMA user_version=${schemaVersion}`),
        )
      case 'create':
        return transaction(() => {
          const s = request.change.session
          db.prepare(
            'INSERT INTO sessions(sessionId,started,roomLogRef,roomCode,roomName) VALUES(?,?,?,?,?)',
          ).run(
            s.sessionId,
            s.started,
            s.roomLogRef ?? null,
            s.roomCode ?? null,
            s.roomName ?? null,
          )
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
      case 'liveTask':
        return liveTask(db, request.number)
      case 'history':
        return history(db, request.filters)
    }
  }
}
