import { spawnSync } from 'node:child_process'
import { edges, groups, plan } from './verification.mts'

function run() {
  const { commands, list, large } = plan(process.argv.slice(2))
  for (const args of commands) {
    console.log('\n▶ pnpm ' + args.join(' '))
    if (list && !args.includes('--list')) continue
    const pnpm = process.env.npm_execpath
    if (!pnpm) throw new Error('请用 pnpm verify 运行验证')
    const child = spawnSync(pnpm, args, {
      stdio: 'inherit',
      env: { ...process.env, P2P_LARGE: large ? '1' : '0' },
    })
    if (child.error) throw child.error
    if (child.status !== 0) return child.status ?? 1
  }
  if (list) {
    console.log(
      [
        'pnpm verify                  本地静态检查和按 Git 改动选测，不启动浏览器',
        'pnpm verify release          静态检查、全部单测、@release 浏览器回归、构建与生产冒烟',
        'release 加 --install-browser 在单测通过后安装 Chromium 及系统依赖。',
        'pnpm verify quick            静态检查、全部单测和 @quick 核心流程',
        'pnpm verify edge [分组]       边界单测和短流程，可选 ' +
          Object.keys(edges).join(' / '),
        'pnpm verify edge --slow      追加真实超时、恢复和完整传输',
        'pnpm verify webkit           兼容性核心场景和 Chromium 双向跟随',
        'pnpm verify webkit diagnostics  单独复测直连与存储，失败保留现场',
        'pnpm verify bilibili         在线片源单测和非 YouTube 在线回归',
        'pnpm verify ci <分组>         单个 Actions 任务 ' +
          Object.keys(groups).join(' / '),
        'master 普通推送跑 release，每三次改跑完整验证。补验用 Actions → Verify（unit 单测和覆盖率，full 含浏览器）。',
        'pnpm verify full             全部单测、串行浏览器、构建和生产冒烟',
        'full 或 edge 可加 --large 追加大文件。--list 只列出计划。',
      ].join('\n'),
    )
  }
  return 0
}

try {
  process.exitCode = run()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
