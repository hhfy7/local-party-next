import { rm } from 'node:fs/promises'
import { build } from 'esbuild'

await rm('dist', { recursive: true, force: true })
await build({
  entryPoints: ['src/app.ts'],
  bundle: true,
  platform: 'node',
  external: ['tsx/cjs'], // Only the TypeScript development worker uses tsx.
  target: 'node24',
  format: 'cjs',
  outfile: 'dist/app.cjs',
  logLevel: 'info',
})
