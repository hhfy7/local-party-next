import { execFileSync } from 'node:child_process'

export function getBuildInfo() {
  const buildTime = new Date().toISOString()
  if (process.env.GIT_COMMIT_HASH) {
    return {
      commitHash: process.env.GIT_COMMIT_HASH,
      buildTime,
      dirty: process.env.GIT_HAS_CHANGES === 'true',
    }
  }
  try {
    const git = (...args) =>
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
