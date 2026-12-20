import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import type { RoomSnapshot } from '../state/recovery'

// This short-lived cache is additive. Older binaries can still open the
// history schema, and mark any sessions they cannot resume as interrupted.
export function snapshots(db: DatabaseSync, file: string) {
  db.exec(`CREATE TABLE IF NOT EXISTS room_snapshots (
    sessionId TEXT PRIMARY KEY REFERENCES sessions ON DELETE CASCADE,
    expires INTEGER NOT NULL, payload BLOB NOT NULL
  )`)
  const path = file + '.room-key'
  const inMemory = file === ':memory:'
  const key =
    !inMemory && existsSync(path) ? readFileSync(path) : randomBytes(32)
  if (key.length !== 32) throw Error('Invalid room key')
  if (!inMemory && !existsSync(path))
    writeFileSync(path, key, { flag: 'wx', mode: 0o600 })

  const put =
    db.prepare(`INSERT INTO room_snapshots(sessionId, expires, payload)
    SELECT sessionId, ?, ? FROM sessions WHERE sessionId=? AND reason IS NULL
    ON CONFLICT(sessionId) DO UPDATE SET expires=excluded.expires,payload=excluded.payload`)
  const remove = db.prepare('DELETE FROM room_snapshots WHERE sessionId=?')
  return {
    remove(id: string) {
      remove.run(id)
    },
    cleanup(now: number) {
      db.prepare('DELETE FROM room_snapshots WHERE expires<=?').run(now)
    },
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
    restore(now: number) {
      db.exec(`DELETE FROM room_snapshots WHERE sessionId IN
        (SELECT sessionId FROM sessions WHERE reason IS NOT NULL
         UNION SELECT sessionId FROM operations WHERE result IN ('pending','closed','unknown'))`)
      const rooms: RoomSnapshot[] = []
      for (const row of db
        .prepare('SELECT sessionId,payload FROM room_snapshots')
        .all()) {
        const id = String(row.sessionId)
        const bytes = row.payload as Uint8Array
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
            room.version === 1 &&
            room.instanceId === id &&
            room.expires > now
          ) {
            rooms.push(room)
            continue
          }
        } catch {
          // A missing volume key or a damaged payload must never grant access.
        }
        remove.run(id)
      }
      return rooms
    },
  }
}
