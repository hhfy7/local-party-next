import { access, glob, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

// The project uses inline relative links for its question and decision indexes.
for await (const file of glob(['*.md', 'docs/**/*.md'])) {
  const markdown = await readFile(file, 'utf8')
  for (const [, link] of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(?:[a-z]+:|#)/i.test(link)) continue
    const path = link.split('#')[0]
    try {
      await access(resolve(dirname(file), decodeURIComponent(path)))
    } catch {
      console.error(`${file} → ${link}`)
      process.exitCode = 1
    }
  }
}
