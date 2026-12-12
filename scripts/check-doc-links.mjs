import { access, glob, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { checkEvents, hasAnchor } from './contracts.mjs'

const problems = []
for await (const file of glob(['*.md', 'docs/**/*.md', 'research/**/*.md'])) {
  const markdown = await readFile(file, 'utf8')
  for (const [, link] of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:/i.test(link)) continue
    try {
      const [path, fragment] = link.split('#')
      const target = path
        ? resolve(dirname(file), decodeURIComponent(path))
        : file
      await access(target)
      if (
        fragment &&
        target.endsWith('.md') &&
        !hasAnchor(await readFile(target, 'utf8'), decodeURIComponent(fragment))
      )
        problems.push(`${file} → ${link} 缺少标题`)
    } catch (error) {
      problems.push(`${file} → ${link} (${error.message})`)
    }
  }
}

async function sources(project) {
  const files = []
  for await (const path of glob(`packages/${project}/src/**/*.{ts,tsx}`)) {
    if (!path.includes('__tests__/') && !path.includes('.test.'))
      files.push({ path, source: await readFile(path, 'utf8') })
  }
  return files
}

problems.push(
  ...checkEvents({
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
