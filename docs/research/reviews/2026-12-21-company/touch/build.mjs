// This local study bundles the client's stills and canvas brushes without changing the app.
import { readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { originalClient } from '../original-client.mjs'

const file = path => readFileSync(new URL(path, import.meta.url))
const stills = ['first-light', 'afterglow', 'dune', 'night'].map(
  key =>
    'data:image/webp;base64,' +
    originalClient('assets/stills/' + key + '.webp').toString('base64'),
)
function embed(module, members) {
  const code = stripTypeScriptTypes(
    originalClient('features/room/' + module + '.ts').toString(),
  )
    .replace(/^import [^'"]*from ['"][^'"]+['"];?/gm, '')
    .replace(/^export /gm, '')
  return (
    'const {' + members + '}=(()=>{' + code + '\nreturn {' + members + '}})()'
  )
}
const player = [
  'const stills=' + JSON.stringify(stills),
  embed('landscape', 'createLandscape'),
  embed('companyMotion', 'companyMotion'),
  embed('company/brushes', 'brushes,ease,lerp,sat,seed'),
  embed('company/windows', 'windows'),
  embed('company/stars', 'stars'),
  embed('company/sails', 'sails'),
  embed('company/walkers', 'walkers'),
  embed('company/paint', 'companyPaint'),
  embed('landscapeInput', 'landscapeInput,bell,limit,wavefront,foreshortening'),
  embed('interactiveLandscape', 'interactiveLandscape'),
  file('weather.js'),
  file('player.js'),
].join('\n;\n')
writeFileSync(
  process.argv[2] || 'touch.html',
  file('stage.html')
    .toString()
    .replace('/* STUDY */', () => player),
)
