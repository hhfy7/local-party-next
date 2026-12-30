// Build a portable review copy from the actual client renderer and stills.
// Only this study is written to the supplied destination.
import { readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { originalClient } from './original-client.mjs'

const read = file => readFileSync(new URL(file, import.meta.url))
const seven = process.argv.includes('--seven')
const files = ['first-light', 'afterglow', 'dune', 'night']
if (seven) files.unshift('day')
const images = files.map(
  file =>
    'data:image/webp;base64,' +
    originalClient('assets/stills/' + file + '.webp').toString('base64'),
)
const atmosphere = stripTypeScriptTypes(
  originalClient('features/room/landscape.ts').toString(),
).replace('export function createLandscape', 'function createLandscape')
const js = [
  'const stills = ' + JSON.stringify(images),
  'const landscape = (()=>{' + atmosphere + ';return createLandscape})()',
  read('scenery.js'),
  ...(seven
    ? ['seven/day.js', 'seven/ensemble.js', 'seven/viewer.js']
    : ['player.js']
  ).map(read),
].join('\n;\n')
writeFileSync(
  process.argv.slice(2).find(a => a !== '--seven') ||
    (seven ? 'seven.html' : 'company.html'),
  read(seven ? 'seven/stage.html' : 'stage.html')
    .toString()
    .replace('/* PLAYER */', () => js),
)
