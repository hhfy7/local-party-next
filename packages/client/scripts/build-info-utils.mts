import { execFileSync } from 'node:child_process'

const UTC_PLUS_8_MS = 8 * 60 * 60 * 1000

export function getBuildInfo() {
  const buildTime = new Date(Date.now() + UTC_PLUS_8_MS)
    .toISOString()
    .replace(/Z$/, '+08:00')
  if (process.env.GIT_COMMIT_HASH) {
    return {
      commitHash: process.env.GIT_COMMIT_HASH,
      buildTime,
      dirty: process.env.GIT_HAS_CHANGES === 'true',
    }
  }
  try {
    const git = (...args: string[]) =>
      execFileSync('git', args, { encoding: 'utf8' }).trim()
    return {
      commitHash: git('rev-parse', 'HEAD'),
      buildTime,
      dirty: Boolean(git('status', '--porcelain')),
    }
  } catch {
    return { commitHash: 'unknown', buildTime, dirty: true }
  }
}
