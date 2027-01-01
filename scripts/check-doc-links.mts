import { access, glob, readFile } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import {
  checkEvents,
  hasAnchor,
  checkProposals,
  unreachableDocs,
} from './contracts.mts'

const problems = []
const links = new Map<string, string[]>()
const proposals = []
for await (const file of glob(['*.md', 'docs/**/*.md', 'research/**/*.md'])) {
  const markdown = await readFile(file, 'utf8')
  const outgoing: string[] = []
  links.set(file, outgoing)
  if (file.startsWith('docs/proposals/') && file !== 'docs/proposals/README.md')
    proposals.push(file.slice('docs/proposals/'.length))
  for (const [, link] of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (!link || /^[a-z]+:/i.test(link)) continue
    try {
      const [path, fragment] = link.split('#')
      const target = path
        ? resolve(dirname(file), decodeURIComponent(path))
        : file
      await access(target)
      if (target.endsWith('.md')) outgoing.push(relative(process.cwd(), target))
      if (
        fragment &&
        target.endsWith('.md') &&
        !hasAnchor(await readFile(target, 'utf8'), decodeURIComponent(fragment))
      )
        problems.push(`${file} → ${link} 缺少标题`)
    } catch (error) {
      problems.push(
        `${file} → ${link} (${error instanceof Error ? error.message : error})`,
      )
    }
  }
}

problems.push(
  ...checkProposals(
    proposals,
    await readFile('docs/proposals/README.md', 'utf8'),
  ),
)
for (const file of unreachableDocs(links))
  problems.push(
    `${file} 从 docs/README.md 无法到达，请在相关主题或目录补上链接`,
  )

async function sources(project: 'client' | 'server') {
  const files = []
  for await (const path of glob(`packages/${project}/src/**/*.{ts,tsx}`)) {
    if (!path.includes('__tests__/') && !path.includes('.test.'))
      files.push({ path, source: await readFile(path, 'utf8') })
  }
  return files
}

problems.push(
  ...checkEvents({
    singleFileClientEvents: [
      'send_transfer_offer',
      'publish_file',
      'select_video',
    ],
    shared: await readFile('packages/shared/src/types.ts', 'utf8'),
    server: await sources('server'),
    client: await sources('client'),
    protocol: await readFile('docs/COMMUNICATION_PROTOCOL.md', 'utf8'),
  }),
)
if (problems.length) {
  console.error(problems.join('\n'))
  process.exitCode = 1
}
