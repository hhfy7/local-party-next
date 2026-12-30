import { execFileSync } from 'node:child_process'

// The five-scene studies embed the artwork and renderer from before the
// day/night redesign. Keep both on the same revision when rebuilding them.
export function originalClient(path) {
  return execFileSync('git', ['show', 'c4c01b1:packages/client/src/' + path], {
    cwd: new URL('.', import.meta.url),
  })
}
