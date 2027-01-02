import { randomBytes } from 'node:crypto'
import { createLogin } from './login'
import { log } from '../logger'
import { clientAddress } from '../utils/clientAddress'
import express from 'express'
import { sendRemovalLimits } from '../state/roomMembership'
import { roomStore } from '../state/roomStore'
import {
  validSettings,
  adminSearchLimit,
  closeReasons,
  problems,
  type Problem,
} from '@local-party/shared/admin'
import { closeRoom, dashboard } from './rooms'
import type { Journal } from '../storage/journal'

const lifetime = 8 * 3600000
const isProblem = (v: unknown): v is Problem =>
  problems.some(problem => problem === v)
const isId = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{20}$/.test(v)

export function adminRouter(
  io: Parameters<typeof closeRoom>[0],
  journal: Journal,
  hash = process.env.LP_ADMIN_HASH,
) {
  const router = express.Router()
  const sessions = new Map<string, number>()
  const login = createLogin(hash)
  const address = clientAddress()
  if (!address) log('admin.disabled', { code: 'invalid_trusted_proxy' })
  const cookie = 'lp_admin'
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!login || !address)
      return res.status(503).json({ error: '管理服务未启用' })
    if (req.method !== 'GET') {
      const origin = req.get('origin')
      const host = req.get('host')
      if (
        !host ||
        !origin ||
        !(
          origin === 'https://' + host ||
          (origin === 'http://' + host &&
            /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host))
        ) ||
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
    return next()
  })
  router.use(express.json({ limit: '2kb' }))
  router.post('/login', async (req, res) => {
    const ip = address?.(req.socket.remoteAddress, req.get('x-forwarded-for'))
    if (!ip) return res.sendStatus(403)
    const password = req.body?.password
    if (
      !login ||
      typeof password !== 'string' ||
      !password ||
      password.length > 256
    )
      return res.sendStatus(400)
    const result = await login(ip, password)
    if (result === 'invalid') return res.sendStatus(401)
    if (result !== 'ok')
      return res.set('Retry-After', String(result.retryAfter)).sendStatus(429)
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
    return res.json({ ok: true })
  })
  router.post('/logout', (_req, res) => {
    sessions.delete(res.locals.token)
    res.clearCookie(cookie, { path: '/api/admin' })
    return res.json({ ok: true })
  })
  router.get('/settings', (_req, res) => res.json(journal.configuration))
  router.post('/settings', async (req, res) => {
    const { revision, values } = req.body ?? {}
    if (
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      !validSettings(values)
    )
      return res.sendStatus(400)
    const saved = await journal.configure({ revision, values })
    if (!saved) return res.sendStatus(409)
    for (const room of Object.values(roomStore.getAllRooms())) {
      if (room.writer === journal) sendRemovalLimits(io, room)
    }
    return res.json(saved)
  })
  router.get('/live', async (req, res) => {
    const { number } = req.query
    if (
      number !== undefined &&
      (typeof number !== 'string' ||
        !/^(?:[a-f0-9]{12}|[a-f0-9]{20})$/.test(number))
    )
      return res.sendStatus(400)
    const board = dashboard(journal)
    if (
      number &&
      !board.rooms.some(
        r =>
          r.sessionId === number ||
          r.roomLogRef === number ||
          [...r.tasks, ...(r.recentTasks ?? [])].some(
            t => t.taskId === number || t.transferLogRef === number,
          ),
      )
    ) {
      const found = await journal.liveTask(number)
      const room =
        found && board.rooms.find(r => r.sessionId === found.sessionId)
      if (room && found)
        room.recentTasks = [...(room.recentTasks ?? []), found.task]
    }
    return res.json(board)
  })
  router.get('/history', async (req, res) => {
    const { sessionId, problem, selected, query } = req.query
    const from = Number(req.query.from ?? 0),
      to = Number(req.query.to ?? 8640000000000000),
      offset = Number(req.query.offset ?? 0),
      eventOffset = Number(req.query.eventOffset ?? 0),
      taskOffset = Number(req.query.taskOffset ?? 0)
    const { summaryOnly } = req.query
    if (
      (query !== undefined &&
        (typeof query !== 'string' || query.length > adminSearchLimit)) ||
      (sessionId !== undefined && !isId(sessionId)) ||
      (selected !== undefined && !isId(selected)) ||
      (problem !== undefined && !isProblem(problem)) ||
      (summaryOnly !== undefined && summaryOnly !== '1') ||
      ![from, to].every(Number.isSafeInteger) ||
      ![offset, eventOffset, taskOffset].every(
        value => Number.isSafeInteger(value) && value >= 0,
      ) ||
      from >= to
    )
      return res.sendStatus(400)
    return res.json(
      await journal.history({
        ...(query && { query }),
        ...(sessionId !== undefined && { sessionId }),
        ...(selected !== undefined && { selected }),
        from,
        to,
        offset,
        eventOffset,
        taskOffset,
        summaryOnly: summaryOnly === '1',
        ...(problem !== undefined && { problem }),
      }),
    )
  })
  router.get('/operations/:operation', async (req, res) => {
    if (!/^[a-f0-9]{32}$/.test(req.params.operation)) return res.sendStatus(400)
    const result = await journal.lookup(req.params.operation)
    if (!result) return res.sendStatus(404)
    return res.json(result)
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
    const result = await closeRoom(io, journal, {
      sessionId,
      operation,
      reason,
      impact,
    })
    if (!result || result.result === 'changed') return res.sendStatus(409)
    return res.json(result)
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
