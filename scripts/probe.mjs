import { spawnSync } from 'node:child_process'

const [group, name, ...args] = process.argv.slice(2)
const commands = {
  perf: {
    sync: [process.execPath, 'e2e/benchmarks/sync.mjs'],
    opening: [process.execPath, 'e2e/benchmarks/opening.mjs'],
    room: [process.execPath, 'e2e/benchmarks/room-performance.mjs'],
    screening: [process.execPath, 'e2e/benchmarks/screening.mjs'],
    combined: [process.execPath, 'e2e/benchmarks/combined-load.mjs'],
  },
  smoke: {
    production: [process.execPath, 'e2e/smoke/production.mjs'],
    container: ['bash', 'e2e/smoke/container.sh'],
  },
}

if (!Object.hasOwn(commands, group)) {
  console.error('请选择 pnpm perf 或 pnpm smoke')
  process.exitCode = 1
} else if (!name || ['--list', '--help', '-h'].includes(name)) {
  for (const task of Object.keys(commands[group])) {
    const suffix = task === 'container' ? ' [镜像标签，默认 local]' : ''
    console.log(`pnpm ${group} ${task}${suffix}`)
  }
} else if (!Object.hasOwn(commands[group], name)) {
  console.error(`未知任务 ${name}，请用 pnpm ${group} --list 查看可选项`)
  process.exitCode = 1
} else {
  const [executable, file] = commands[group][name]
  const result = spawnSync(executable, [file, ...args], { stdio: 'inherit' })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
