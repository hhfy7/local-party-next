const { chromium } = require('@playwright/test')
const { readFileSync } = require('node:fs')
const { stripTypeScriptTypes } = require('node:module')
// Run at repository root against c8ef7f6. Only the in-memory receive path is exercised.
const root = 'packages/client/src/features/transfer/'
// Inject the original classes into a test-only page. Keep the sender and receiver limit identical.
const load = name =>
  stripTypeScriptTypes(
    readFileSync(root + name + '.ts', 'utf8')
      .replace(/^import .*$/gm, '')
      .replace(/^export /gm, ''),
    { mode: 'transform' },
  )
const classes =
  'const createSHA256 = hashwasm.createSHA256;\n' +
  load('FileReceiver') +
  '\n' +
  load('FileSender') +
  '\nglobalThis.probe = { FileSender, FileReceiver, RECEIVE_WINDOW }'
async function main() {
  const browser = await chromium.launch({
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
    channel: 'chromium',
    headless: true,
  })
  console.log(browser.version())
  try {
    for (const [ack, write, size, order] of [
      [0, 0, 32, [4, 8, 8, 4, 4, 8]],
      [400, 0, 32, [8, 4, 4, 8, 8, 4]],
      [0, 250, 12, [4, 8, 8, 4]],
    ]) {
      for (const windowMiB of order) {
        const page = await browser.newPage()
        page.setDefaultTimeout(8000)
        await page.route('http://localhost:7998/', r =>
          r.fulfill({ contentType: 'text/html', body: '<main>test</main>' }),
        )
        await page.goto('http://localhost:7998/')
        page.on('pageerror', e => console.error(e))
        page.on('console', e => console.error(e.text()))
        await page.addScriptTag({
          path: 'packages/client/node_modules/hash-wasm/dist/sha256.umd.min.js',
        })
        await page.addScriptTag({
          content: classes.replace(
            /const RECEIVE_WINDOW = 4 /,
            'const RECEIVE_WINDOW = ' + windowMiB + ' ',
          ),
        })
        const out = await page.evaluate(
          async ({ ack, write, size, windowMiB }) => {
            const { RTCPeerConnection, hashwasm, probe } = globalThis
            const { FileSender, FileReceiver, RECEIVE_WINDOW } = probe
            if (RECEIVE_WINDOW !== windowMiB * 1024 ** 2)
              throw Error('mismatch')
            const a = new RTCPeerConnection({ iceServers: [] }),
              b = new RTCPeerConnection({ iceServers: [] })
            const sleep = ms => new Promise(r => setTimeout(r, ms))
            async function gather(pc, d) {
              await pc.setLocalDescription(d)
              if (pc.iceGatheringState !== 'complete')
                await new Promise(
                  r =>
                    (pc.onicegatheringstatechange = () => {
                      if (pc.iceGatheringState === 'complete') r()
                    }),
                )
              console.log(
                'candidates',
                pc.localDescription.sdp.split('a=candidate:').length - 1,
              )
              return pc.localDescription
            }
            a.oniceconnectionstatechange = () =>
              console.log(a.iceConnectionState)
            const incoming = new Promise(
              r => (b.ondatachannel = e => r(e.channel)),
            )
            const send = a.createDataChannel('file')
            const ready = new Promise(r => (send.onopen = r))
            await b.setRemoteDescription(await gather(a, await a.createOffer()))
            await a.setRemoteDescription(
              await gather(b, await b.createAnswer()),
            )
            const recv = await Promise.race([
              incoming,
              sleep(8000).then(() => {
                throw Error('connect timeout')
              }),
            ])
            recv.binaryType = 'arraybuffer'
            await ready
            console.log('connected')
            const input = new Uint8Array(size * 1024 ** 2)
            for (let i = 0; i < input.length; i += 1024)
              input[i] = (i / 1024) % 251
            const file = new File([input], 'sample')
            const sha256 = await hashwasm.sha256(input)
            const receiver = await FileReceiver.open(
              { size: file.size, name: file.name, type: 'video/mp4', sha256 },
              'test',
            )
            if (write) {
              const append = receiver.sink.append
              receiver.sink.append = async bytes => {
                await sleep(write)
                return append(bytes)
              }
            }
            return new Promise((resolve, reject) => {
              const start = performance.now()
              const sender = new FileSender(
                file,
                send,
                a.sctp.maxMessageSize,
                reject,
              )
              send.onmessage = e => {
                if (!sender.acknowledge(+e.data)) reject('bad ack')
              }
              let ticks = 0,
                blocked = 0,
                queue = 0,
                peak = 0
              // Do not double-count samples where both limits are reached.
              const sample = setInterval(() => {
                if (sender.allQueued) return
                ticks++
                if (send.bufferedAmount >= 524288) queue++
                else if (
                  sender.bytesQueued - sender.acknowledged >=
                  RECEIVE_WINDOW
                )
                  blocked++
              }, 10)
              recv.onmessage = e => {
                receiver.enqueue(
                  e.data,
                  () => {},
                  video => {
                    if (video) {
                      const elapsed = performance.now() - start
                      clearInterval(sample)
                      resolve({
                        ack,
                        write,
                        size,
                        windowMiB,
                        chunk: sender.firstChunk,
                        mibps: +((1000 * size) / elapsed).toFixed(2),
                        pctFull: Math.round((100 * blocked) / ticks),
                        pctQueue: Math.round((100 * queue) / ticks),
                        peakMiB: peak / 2 ** 20,
                        bytes: video.file.size,
                      })
                    } else
                      receiver.acknowledge(n => {
                        const reply = () => {
                          if (recv.readyState === 'open') recv.send(String(n))
                        }
                        if (ack) setTimeout(reply, ack)
                        else reply()
                      })
                  },
                  reject,
                )
                peak = Math.max(
                  peak,
                  receiver.bytesQueued - receiver.bytesReceived,
                )
              }
              sender.start()
            })
          },
          { ack, write, size, windowMiB },
        )
        console.log(JSON.stringify(out))
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
}
const timer = setTimeout(() => process.exit(2), 240000)
main()
  .catch(e => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => clearTimeout(timer))
