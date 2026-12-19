// Run from the project root. Both ends share the same window in each disposable bundle.
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { relative } from 'node:path'

const { build } = createRequire(
  new URL('../../../packages/server/package.json', import.meta.url),
)('esbuild')
const video = readFileSync('e2e/test-assets/small-video.mp4')
const scenarios = [
  { name: 'direct', size: 32 },
  { name: 'lateAck', size: 32, ack: 400 },
  { name: 'jitter', size: 32, ack: 400, jitter: true },
  { name: 'slowWrite', size: 12, write: 125 },
  { name: 'two', size: 12, write: 125, two: true },
]

async function bundle(baseline, windowMiB) {
  const result = await build({
    entryPoints: ['packages/client/src/features/transfer/TransferSession.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'probe',
    plugins: [
      {
        name: 'compare',
        setup(builder) {
          // No room store or telemetry in this isolated page.
          builder.onLoad({ filter: /room\/diagnostics\.ts$/ }, () => ({
            contents: 'export function report() {}',
          }))
          builder.onLoad(
            {
              filter:
                /transfer\/(FileSender|FileReceiver|TransferSession)\.ts$/,
            },
            ({ path }) => {
              const code = baseline
                ? execFileSync(
                    'git',
                    ['show', '168990b:' + relative('.', path)],
                    { encoding: 'utf8' },
                  )
                : readFileSync(path, 'utf8')
              if (
                path.endsWith('FileReceiver.ts') &&
                !code.includes('const RECEIVE_WINDOW = 4 ')
              )
                throw Error('Window definition changed')
              return {
                loader: 'ts',
                contents: code.replace(
                  'const RECEIVE_WINDOW = 4 ',
                  'const RECEIVE_WINDOW = ' + windowMiB + ' ',
                ),
              }
            },
          )
        },
      },
    ],
  })
  return result.outputFiles[0].text
}

async function prepare({ size, ack, write, two, jitter }) {
  const { TransferSession } = globalThis.probe
  const sample = await (await fetch('/video')).arrayBuffer()
  const input = new Uint8Array(size * 2 ** 20)
  input.set(new Uint8Array(sample))
  new DataView(input.buffer).setUint32(
    sample.byteLength,
    input.length - sample.byteLength,
  )
  input.set([102, 114, 101, 101], sample.byteLength + 4)
  const file = new File([input], 'sample.mp4', { type: 'video/mp4' })
  const sha256 = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', input)),
    n => n.toString(16).padStart(2, '0'),
  ).join('')
  const info = { size: file.size, name: file.name, type: file.type, sha256 }
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  async function gather(pc, description) {
    await pc.setLocalDescription(description)
    if (pc.iceGatheringState !== 'complete')
      await new Promise(resolve => {
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') resolve()
        }
      })
    return pc.localDescription
  }
  async function pair(id) {
    const a = new RTCPeerConnection({ iceServers: [] }),
      b = new RTCPeerConnection({ iceServers: [] })
    const incoming = new Promise(
      resolve => (b.ondatachannel = event => resolve(event.channel)),
    )
    const send = a.createDataChannel('file', { ordered: true })
    const ready = new Promise(resolve => (send.onopen = resolve))
    await b.setRemoteDescription(await gather(a, await a.createOffer()))
    await a.setRemoteDescription(await gather(b, await b.createAnswer()))
    const [recv] = await Promise.all([incoming, ready])
    recv.binaryType = 'arraybuffer'
    if (ack) {
      const original = recv.send.bind(recv)
      let pending = Promise.resolve(),
        count = 0
      recv.send = msg => {
        // Preserve cumulative acknowledgement order, even with uneven delays.
        const ready = sleep(jitter && count++ % 4 < 3 ? 25 : ack)
        pending = Promise.all([pending, ready]).then(() => {
          if (recv.readyState === 'open') original(msg)
        })
      }
    }
    const noop = () => {}
    let stalled = false
    const observe = state => {
      if (state.delay) stalled = true
    }
    const view = { id, revision: 1, bytes: 0, file: info }
    const socket = { connected: true, emit: noop }
    let delivered = false,
      peak = 0
    const sender = new TransferSession(
      socket,
      { ...view, phase: 'connecting', direction: 'send' },
      file,
      observe,
      noop,
      noop,
    )
    const receiver = new TransferSession(
      socket,
      { ...view, phase: 'invited', direction: 'receive' },
      null,
      observe,
      video => {
        delivered =
          video.file.size === file.size && video.identity.fileHash === sha256
        return true
      },
      noop,
    )
    await receiver.accept()
    const sink = receiver.receiver.sink
    if (write && id === 1) {
      const append = sink.append.bind(sink)
      sink.append = async data => {
        await sleep(write)
        return append(data)
      }
    }
    sender.connection = {
      ice: { pc: a, close: noop },
      channel: send,
      close: noop,
    }
    receiver.connection = {
      ice: { pc: b, close: noop },
      channel: recv,
      close: noop,
    }
    receiver.queue()
    receiver.view.phase = 'connecting'
    return () =>
      new Promise((resolve, reject) => {
        const start = performance.now()
        socket.emit = (type, _, result) => {
          if (type !== 'end_transfer') return
          if (result.status !== 'completed') return reject(Error(result.reason))
          receiver.settle(result)
          sender.settle(result)
          if (!delivered) return reject(Error('File mismatch'))
          if (stalled) return reject(Error('Unexpected stall'))
          const ms = Math.round(performance.now() - start)
          resolve({
            ms,
            mibps: +((size * 1000) / ms).toFixed(2),
            peak: peak / 2 ** 20,
            sender: sender.view.localDetails,
            receiver: receiver.view.localDetails,
          })
        }
        receiver.connected(recv)
        const handle = recv.onmessage
        recv.onmessage = event => {
          handle(event)
          peak = Math.max(
            peak,
            receiver.receiver.bytesQueued - receiver.receiver.bytesReceived,
          )
        }
        sender.connected(send)
      })
  }
  const paths = await Promise.all((two ? [1, 2] : [1]).map(pair))
  globalThis.run = () => Promise.all(paths.map(start => start()))
}

async function measure(browser, source, scenario) {
  const page = await browser.newPage()
  try {
    await page.route('http://localhost:7998/**', route =>
      route.fulfill(
        route.request().url().endsWith('video')
          ? { contentType: 'video/mp4', body: video }
          : { contentType: 'text/html', body: '<main>test</main>' },
      ),
    )
    await page.goto('http://localhost:7998/')
    await page.addScriptTag({ content: source })
    await page.evaluate(prepare, scenario)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const task = async () =>
      (await cdp.send('Performance.getMetrics')).metrics.find(
        m => m.name === 'TaskDuration',
      ).value
    const before = await task()
    const paths = await page.evaluate(() => globalThis.run())
    return { taskMs: Math.round(1000 * ((await task()) - before)), paths }
  } finally {
    await page.close()
  }
}

const browser = await chromium.launch({
  channel: 'chromium',
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
  ],
})
const variants = process.argv.includes('--baseline')
  ? ['baseline']
  : ['baseline', 'v3']
try {
  console.error(process.version, browser.version())
  const sources = {}
  for (const variant of variants)
    for (const limit of [4, 8])
      sources[variant + limit] = await bundle(variant === 'baseline', limit)
  for (const scenario of scenarios) {
    for (let round = 0; round < 3; round++) {
      const order = round % 2 ? variants.toReversed() : variants
      for (const limit of round % 2 ? [8, 4] : [4, 8]) {
        for (const variant of order) {
          const guard = setTimeout(() => void browser.close(), 60000)
          try {
            const result = await measure(
              browser,
              sources[variant + limit],
              scenario,
            )
            if (
              variant === 'v3' &&
              result.paths.some(path => !path.sender || !path.receiver)
            )
              throw Error('Missing local observations')
            console.log(
              JSON.stringify({
                name: scenario.name,
                variant,
                limit,
                round,
                ...result,
              }),
            )
          } finally {
            clearTimeout(guard)
          }
        }
      }
    }
  }
} finally {
  await browser.close()
}
