import { spawnSync } from 'node:child_process'
import { edges, groups, plan } from './verification.mjs'

function run() {
  const { commands, list, large } = plan(process.argv.slice(2))
  for (const args of commands) {
    console.log('\n▶ pnpm ' + args.join(' '))
    if (list && !args.includes('playwright')) continue
    const child = spawnSync(
      process.execPath,
      [process.env.npm_execpath, ...args],
      {
        stdio: 'inherit',
        env: { ...process.env, P2P_LARGE: large ? '1' : '0' },
      },
    )
    if (child.error) throw child.error
    if (child.status !== 0) return child.status ?? 1
  }
  if (list) {
    console.log(
      [
        'pnpm verify                  本地静态检查和全部单测，不启动浏览器',
        'pnpm verify release          发布前检查、播放单测、@release 双端和触屏回归、构建与冒烟',
        'pnpm verify quick            静态检查、单测和 @quick 核心流程',
        'pnpm verify edge [分组]       边界单测和短流程，可选 ' +
          Object.keys(edges).join(' / '),
        'pnpm verify edge --slow      追加真实超时、恢复和完整传输',
        'pnpm verify bilibili         在线片源单测和非 YouTube 在线回归',
        'pnpm verify ci <分组>         单个 Actions 任务 ' +
          Object.keys(groups).join(' / '),
        '全量浏览器回归交给 GitHub Actions 的 Verify。必要时在 master 推送的末条提交中加 [full ci]。',
        'pnpm verify full             仅用于本地复现全量，含构建和生产冒烟',
        'full 或 edge 可加 --large 追加大文件。--list 只列出计划。',
      ].join('\n'),
    )
  }
  return 0
}

try {
  process.exitCode = run()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
