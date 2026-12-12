import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import express from 'express'
import { closeReasons, problems, type Problem } from '@local-party/shared'
import { closeRoom, dashboard } from './rooms'
import { journal } from './journal'

const derive = promisify(scrypt)
const lifetime = 8 * 3600000
const isId = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{20}$/.test(v)

export function adminRouter(
  io: Parameters<typeof closeRoom>[0],
  hash = process.env.LP_ADMIN_HASH,
) {
  const router = express.Router()
  const sessions = new Map<string, number>()
  const attempts = new Map<string, { until: number; count: number }>()
  const config = hash?.match(/^([0-9a-f]{32}):([0-9a-f]{128})$/)
  const cookie = 'lp_admin'
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!config) return res.status(503).json({ error: '尚未配置管理口令' })
    if (req.method !== 'GET') {
      const origin = req.get('origin')
      const host = req.get('host')
      if (
        !host ||
        !origin ||
        !['http://' + host, 'https://' + host].includes(origin) ||
        req.get('X-Local-Party') !== 'admin' ||
        !req.is('application/json')
      )
        return res.sendStatus(403)
    }
    const token = req.headers.cookie
      ?.split(/;\s*/)
      .find(c => c.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
    const now = Date.now()
    for (const [key, until] of sessions) if (until <= now) sessions.delete(key)
    if (req.path !== '/login' && (!token || !sessions.has(token)))
      return res.sendStatus(401)
    res.locals.token = token
    next()
  })
  router.use(express.json({ limit: '2kb' }))
  router.post('/login', async (req, res) => {
    const ip = req.socket.remoteAddress ?? 'local'
    const now = Date.now()
    for (const [key, entry] of attempts)
      if (entry.until <= now) attempts.delete(key)
    const entry = attempts.get(ip) ?? { until: now + 60000, count: 0 }
    if (++entry.count > 8 || attempts.size > 1000) return res.sendStatus(429)
    attempts.set(ip, entry)
    const password = req.body?.password
    if (
      !config ||
      typeof password !== 'string' ||
      !password ||
      password.length > 256
    )
      return res.sendStatus(400)
    const key = await derive(password, Buffer.from(config[1], 'hex'), 64)
    if (!timingSafeEqual(key as Buffer, Buffer.from(config[2], 'hex')))
      return res.sendStatus(401)
    attempts.delete(ip)
    sessions.delete(res.locals.token)
    if (sessions.size >= 64) sessions.delete(sessions.keys().next().value!)
    const token = randomBytes(32).toString('hex')
    sessions.set(token, Date.now() + lifetime)
    res.cookie(cookie, token, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/api/admin',
      maxAge: lifetime,
      secure: req.secure || req.get('origin')?.startsWith('https://'),
    })
    res.json({ ok: true })
  })
  router.post('/logout', (_req, res) => {
    sessions.delete(res.locals.token)
    res.clearCookie(cookie, { path: '/api/admin' })
    res.json({ ok: true })
  })
  router.get('/live', (_req, res) => res.json(dashboard()))
  router.get('/history', async (req, res) => {
    const { sessionId, problem, selected } = req.query
    const from = Number(req.query.from ?? 0),
      to = Number(req.query.to ?? 8640000000000000),
      offset = Number(req.query.offset ?? 0)
    if (
      (sessionId !== undefined && !isId(sessionId)) ||
      (selected !== undefined && !isId(selected)) ||
      (problem !== undefined && !problems.includes(problem as Problem)) ||
      ![from, to, offset].every(Number.isSafeInteger) ||
      offset < 0 ||
      from >= to
    )
      return res.sendStatus(400)
    if (!journal) return res.sendStatus(503)
    res.json(
      await journal.history({
        sessionId: sessionId as string | undefined,
        selected: selected as string | undefined,
        from,
        to,
        offset,
        problem: problem as Problem | undefined,
      }),
    )
  })
  router.get('/operations/:operation', async (req, res) => {
    if (!/^[a-f0-9]{32}$/.test(req.params.operation)) return res.sendStatus(400)
    if (!journal) return res.sendStatus(503)
    const result = await journal.lookup(req.params.operation)
    if (!result) return res.sendStatus(404)
    res.json(result)
  })
  router.post('/close', async (req, res) => {
    const { sessionId, operation, reason, impact } = req.body ?? {}
    if (
      !isId(sessionId) ||
      typeof operation !== 'string' ||
      !/^[a-f0-9]{32}$/.test(operation) ||
      !closeReasons.includes(reason) ||
      typeof impact !== 'string' ||
      impact.length > 512
    )
      return res.sendStatus(400)
    const result = await closeRoom(io, { sessionId, operation, reason, impact })
    if (!result || result.result === 'changed') return res.sendStatus(409)
    res.json(result)
  })
  const onError: express.ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error)
    res
      .status(error.status === 400 || error.status === 413 ? error.status : 503)
      .json({ error: '管理请求暂时无法完成' })
  }
  router.use(onError)
  return router
}
