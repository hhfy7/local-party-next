import { spawnSync } from 'node:child_process'

const [group, name, ...args] = process.argv.slice(2)
const commands: Record<
  string,
  Record<string, [executable: string, file: string]>
> = {
  perf: {
    sync: [process.execPath, 'e2e/benchmarks/sync.mts'],
    opening: [process.execPath, 'e2e/benchmarks/opening.mts'],
    room: [process.execPath, 'e2e/benchmarks/room-performance.mts'],
    screening: [process.execPath, 'e2e/benchmarks/screening.mts'],
    combined: [process.execPath, 'e2e/benchmarks/combined-load.mts'],
  },
  smoke: {
    production: [process.execPath, 'e2e/smoke/production.mts'],
    container: ['bash', 'e2e/smoke/container.sh'],
  },
}

const tasks =
  group && Object.hasOwn(commands, group) ? commands[group] : undefined
if (!tasks) {
  console.error('请选择 pnpm perf 或 pnpm smoke')
  process.exitCode = 1
} else if (!name || ['--list', '--help', '-h'].includes(name)) {
  for (const task of Object.keys(tasks)) {
    const suffix = task === 'container' ? ' [镜像标签，默认 local]' : ''
    console.log(`pnpm ${group} ${task}${suffix}`)
  }
} else if (!Object.hasOwn(tasks, name) || !tasks[name]) {
  console.error(`未知任务 ${name}，请用 pnpm ${group} --list 查看可选项`)
  process.exitCode = 1
} else {
  const [executable, file] = tasks[name]
  const result = spawnSync(executable, [file, ...args], { stdio: 'inherit' })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
