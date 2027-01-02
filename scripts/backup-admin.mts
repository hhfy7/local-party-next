// Run offline with the same Node version as the room service.
import { DatabaseSync, backup } from 'node:sqlite'
import { open, unlink } from 'node:fs/promises'

const [, , source, target] = process.argv
if (!source || !target)
  throw Error('用法：node scripts/backup-admin.mts 源数据库 新备份路径')
const db = new DatabaseSync(source, { readOnly: true })
let created = false
try {
  const version = db.prepare('PRAGMA user_version').get()?.user_version
  if (typeof version !== 'number' || ![1, 2, 3, 4].includes(version))
    throw Error('请使用匹配数据库版本的备份工具')
  const file = await open(target, 'wx', 0o600)
  created = true
  await file.close()
  await backup(db, target)
  const check = new DatabaseSync(target)
  try {
    // Backups retain history and settings, never live room credentials.
    check.exec('PRAGMA secure_delete=ON; DROP TABLE IF EXISTS room_snapshots')
    if (
      check.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
      check.prepare('PRAGMA user_version').get()?.user_version !== version ||
      check.prepare('PRAGMA foreign_key_check').get()
    )
      throw Error('备份校验失败')
  } finally {
    check.close()
  }
  console.log('备份校验通过，SQLite 结构版本', version)
} catch (error) {
  if (created) await unlink(target)
  throw error
} finally {
  db.close()
}
