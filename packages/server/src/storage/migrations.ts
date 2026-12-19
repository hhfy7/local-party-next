import type { DatabaseSync } from 'node:sqlite'

export const schemaVersion = 4
export class UnsupportedSchema extends Error {}

// Called within the exclusive startup transaction. Unobserved historical
// fields stay NULL. Never infer an anonymous reference for an older session.
export function migrate(db: DatabaseSync) {
  const version = db.prepare('PRAGMA user_version').get()?.user_version
  if (typeof version !== 'number' || version < 0 || version > schemaVersion)
    throw new UnsupportedSchema('数据库版本不匹配')
  if (version === 0) {
    db.exec(`
          CREATE TABLE sessions(
            sessionId TEXT PRIMARY KEY, started INTEGER, lastActive INTEGER, ended INTEGER,
            reason TEXT, peak INTEGER, together INTEGER, gap INTEGER NOT NULL DEFAULT 0, discovered INTEGER
          );
          CREATE TABLE events(
            seq INTEGER PRIMARY KEY, sessionId TEXT REFERENCES sessions ON DELETE CASCADE,
            at INTEGER, member TEXT, kind TEXT, outcome TEXT, taskId TEXT, step TEXT
          );
          CREATE INDEX timeline ON events(sessionId,seq);
          CREATE INDEX problems ON events(sessionId,kind);
          CREATE TABLE tasks(
            taskId TEXT PRIMARY KEY,sessionId TEXT REFERENCES sessions ON DELETE CASCADE,
            sender TEXT,receiver TEXT,started INTEGER,updated INTEGER,status TEXT,step TEXT,side TEXT,failure TEXT
          );
          CREATE INDEX shares ON tasks(sessionId);
          CREATE TABLE operations(
            operation TEXT PRIMARY KEY, sessionId TEXT, at INTEGER, reason TEXT, people INTEGER, tasks INTEGER, result TEXT
          );
          CREATE INDEX actions ON operations(sessionId);
        `)
  }
  if (version < 2)
    db.exec(`
          ALTER TABLE events ADD COLUMN source TEXT;
          ALTER TABLE events ADD COLUMN phase TEXT;
          ALTER TABLE events ADD COLUMN result TEXT;
          ALTER TABLE events ADD COLUMN elapsed INTEGER;
          ALTER TABLE events ADD COLUMN error TEXT;
        `)
  if (version < 3)
    db.exec(`
          ALTER TABLE sessions ADD COLUMN roomLogRef TEXT;
          ALTER TABLE tasks ADD COLUMN transferLogRef TEXT;
          ALTER TABLE events ADD COLUMN departure TEXT;
        `)
  if (version < 4)
    db.exec(`
    ALTER TABLE sessions ADD COLUMN roomCode TEXT;
    ALTER TABLE sessions ADD COLUMN roomName TEXT;
    ALTER TABLE events ADD COLUMN memberName TEXT;
    ALTER TABLE events ADD COLUMN previousName TEXT;
    ALTER TABLE tasks ADD COLUMN senderName TEXT;
    ALTER TABLE tasks ADD COLUMN receiverName TEXT;
    ALTER TABLE tasks ADD COLUMN diagnosis TEXT;
  `)
  if (version !== schemaVersion) db.exec(`PRAGMA user_version=${schemaVersion}`)
}
