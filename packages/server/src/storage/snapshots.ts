import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import type { SessionSummary } from '@local-party/shared'
import type { RestoredRoom, RoomSnapshot } from '../state/recovery'

export class SnapshotError extends Error {}

function loadKey(file: string, hasSnapshots: boolean) {
  if (file === ':memory:') return randomBytes(32)
  const path = file + '.room-key'
  if (existsSync(path)) {
    const key = readFileSync(path)
    if (key.length !== 32) throw new SnapshotError('Invalid room key')
    return key
  }
  if (hasSnapshots) throw new SnapshotError('Missing room key')
  const key = randomBytes(32)
  writeFileSync(path, key, { flag: 'wx', mode: 0o600 })
  return key
}

// This short-lived cache is additive. Older binaries can still open the
// history schema, and mark any sessions they cannot resume as interrupted.
export function snapshots(db: DatabaseSync, file: string, now: number) {
  db.exec(`CREATE TABLE IF NOT EXISTS room_snapshots (
    sessionId TEXT PRIMARY KEY REFERENCES sessions ON DELETE CASCADE,
    expires INTEGER NOT NULL, payload BLOB NOT NULL
  )`)
  function cleanup(at: number) {
    db.prepare('DELETE FROM room_snapshots WHERE expires<=?').run(at)
  }
  cleanup(now)
  db.exec(`DELETE FROM room_snapshots WHERE sessionId IN
    (SELECT sessionId FROM sessions WHERE reason IS NOT NULL
     UNION SELECT sessionId FROM operations WHERE result IN ('pending','closed','unknown'))`)
  const key = loadKey(
    file,
    !!db.prepare('SELECT 1 FROM room_snapshots LIMIT 1').get(),
  )

  const put =
    db.prepare(`INSERT INTO room_snapshots(sessionId, expires, payload)
    SELECT sessionId, ?, ? FROM sessions WHERE sessionId=? AND reason IS NULL
    ON CONFLICT(sessionId) DO UPDATE SET expires=excluded.expires,payload=excluded.payload`)
  const remove = db.prepare('DELETE FROM room_snapshots WHERE sessionId=?')
  return {
    remove(id: string) {
      remove.run(id)
    },
    cleanup,
    save(room: RoomSnapshot) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from(room.instanceId))
      const body = cipher.update(JSON.stringify(room))
      const tail = cipher.final()
      put.run(
        room.expires,
        Buffer.concat([iv, cipher.getAuthTag(), body, tail]),
        room.instanceId,
      )
    },
    restore() {
      // History can advance between checkpoints. Always read its committed
      // values in this startup transaction, never from a playback snapshot.
      const rows = db
        .prepare(
          `SELECT payload, sessionId, started, lastActive,
        ended, reason, peak, together, gap, roomCode, roomName, roomLogRef
        FROM room_snapshots JOIN sessions USING(sessionId)`,
        )
        .all()
      const rooms: RestoredRoom[] = []
      for (const { payload, ...summary } of rows) {
        const id = String(summary.sessionId)
        const bytes = payload as Uint8Array
        try {
          const decipher = createDecipheriv(
            'aes-256-gcm',
            key,
            bytes.subarray(0, 12),
          )
          decipher.setAAD(Buffer.from(id))
          decipher.setAuthTag(bytes.subarray(12, 28))
          const room: RoomSnapshot = JSON.parse(
            Buffer.concat([
              decipher.update(bytes.subarray(28)),
              decipher.final(),
            ]).toString(),
          )
          if (
            room.version !== 1 ||
            room.instanceId !== id ||
            !(room.expires > now)
          )
            throw new SnapshotError('Invalid room snapshot')
          rooms.push({
            snapshot: room,
            summary: summary as unknown as SessionSummary,
          })
        } catch (error) {
          if (error instanceof SnapshotError) throw error
          // Roll back startup. Replacing a missing or incorrect key must
          // still allow the original, unexpired sessions to be restored.
          throw new SnapshotError('Cannot restore room snapshot')
        }
      }
      return rooms
    },
  }
}
