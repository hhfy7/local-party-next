// One-off preload for the production bundle. Worker replies include DB queue time.
import { isMainThread, Worker } from 'node:worker_threads'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { appendFileSync, statSync } from 'node:fs'
import { get } from 'node:http'

if (isMainThread) {
  const delay = monitorEventLoopDelay({ resolution: 2 })
  delay.enable()
  const record = data =>
    appendFileSync('server', JSON.stringify({ at: Date.now(), ...data }) + '\n')
  const post = Worker.prototype.postMessage
  const waiting = new Map(),
    observed = new WeakSet()
  let db = []
  Worker.prototype.postMessage = function (msg, ...rest) {
    if (msg?.request?.kind) {
      if (!observed.has(this)) {
        observed.add(this)
        this.on('message', ({ id, error }) => {
          const item = waiting.get(id)
          if (!item) return
          db.push([
            item.kind,
            Math.round(1000 * (performance.now() - item.start)),
            error ?? '',
            item.count,
          ])
          waiting.delete(id)
        })
      }
      waiting.set(msg.id, {
        start: performance.now(),
        kind: msg.request.kind,
        count: msg.request.rooms?.length ?? msg.request.changes?.length ?? 1,
      })
    }
    return post.call(this, msg, ...rest)
  }
  let last = performance.now(),
    lags = []
  setInterval(() => {
    const t = performance.now()
    lags.push(Math.round((t - last - 5) * 1000))
    last = t
  }, 5).unref()
  setInterval(() => {
    const m = process.memoryUsage()
    record({
      cpu: process.cpuUsage(),
      rss: m.rss,
      heap: m.heapUsed,
      lags,
      p99ns: delay.percentile(99),
      maxns: delay.max,
      db,
      waiting: waiting.size,
      bytes: statSync(process.env.LP_DATABASE, { throwIfNoEntry: false })?.size,
    })
    db = []
    lags = []
    delay.reset()
    get('http://127.0.0.1:4300/health', res => {
      let body = ''
      res.on('data', d => (body += d))
      res.on('end', () => record({ health: JSON.parse(body) }))
    }).on('error', () => {})
  }, 1000).unref()
}
