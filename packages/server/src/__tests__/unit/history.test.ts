import { itemAt } from '../utils/testUtils'
import { expect, it } from 'vitest'
import type {
  HistoryPage,
  RoomEvent,
  SessionSummary,
  TaskRecord,
} from '@local-party/shared'
import { database } from '../../storage/database'
import type { Change } from '../../sessions/records'
import type { Filters } from '../../storage/messages'

it('长场次只读取当前页，分页没有重叠或遗漏，概况始终覆盖全场', () => {
  const run = database(':memory:')
  run({ kind: 'start' })
  try {
    const now = Date.now()
    const session: SessionSummary = {
      sessionId: 'a'.repeat(20),
      started: now,
      lastActive: now,
      ended: null,
      reason: null,
      roomLogRef: null,
      gap: 0,
      peak: 2,
      together: null,
    }
    const entry = (
      kind: RoomEvent['kind'],
      fields: Partial<RoomEvent> = {},
    ): Change => ({
      session,
      event: { kind, member: 'A', at: now, outcome: null, ...fields },
    })
    run({ kind: 'create', change: entry('created') })
    const changes: Change[] = [
      entry('media', { source: 'youtube' }),
      entry('sourceFailed', {
        phase: 'identify',
        source: 'youtube',
        result: 'unavailable',
      }),
      entry('sourceOk', {
        phase: 'identify',
        source: 'bilibili',
        result: 'ok',
      }),
      entry('playError', { outcome: 'started', source: 'youtube' }),
      entry('playError', { outcome: 'recovered', source: 'youtube' }),
      entry('playError', { outcome: 'started', source: 'bilibili' }),
      entry('playError', {
        outcome: 'recovered',
        source: 'bilibili',
        result: 'automatic',
        elapsed: 1200,
      }),
      entry('playError', { outcome: 'started', source: 'bilibili' }),
      entry('manualRetry', { source: 'bilibili' }),
      entry('playError', {
        outcome: 'recovered',
        source: 'bilibili',
        result: 'manual',
        elapsed: 3500,
      }),
      entry('buffering', { outcome: 'started' }),
      entry('buffering', { outcome: 'recovered', elapsed: 2017 }),
    ]
    for (let i = 0; i < 405; i++) {
      const taskId = i === 1 ? '0'.repeat(19) + '1' : String(i).padStart(4, '0')
      const task: TaskRecord = {
        taskId,
        transferLogRef: i === 1 ? 'b'.repeat(12) : null,
        ...(i === 1 && { diagnosis: { committedAt: now, percent: 100 } }),
        sender: 'A',
        receiver: 'B',
        started: now,
        updated: now,
        status: 'completed',
        step: 'confirming',
        failure: null,
        side: null,
      }
      changes.push(
        i < 103
          ? { ...entry('task', { taskId }), task }
          : entry('matched', { at: now + i }),
      )
    }
    run({ kind: 'save', changes })
    expect(run({ kind: 'liveTask', number: 'b'.repeat(12) })).toMatchObject({
      sessionId: session.sessionId,
      task: { taskId: '0'.repeat(19) + '1' },
    })
    const ending = {
      ...entry('empty'),
      session: { ...session, ended: now, reason: 'empty' as const },
    }
    changes.push(ending)
    run({ kind: 'save', changes: [ending] })
    expect(run({ kind: 'liveTask', number: 'b'.repeat(12) })).toBeUndefined()
    const history = (args: Partial<Filters> = {}) =>
      run({
        kind: 'history',
        filters: {
          from: 0,
          to: Number.MAX_SAFE_INTEGER,
          offset: 0,
          selected: session.sessionId,
          ...args,
        },
      }) as unknown as HistoryPage
    const newest = history()
    expect(newest.events).toHaveLength(200)
    expect(newest.tasks).toHaveLength(50)
    expect(newest.events.at(-1)?.kind).toBe('empty')
    expect(newest).toMatchObject({
      moreEvents: true,
      moreTasks: true,
      playback: {
        selections: 1,
        recentSources: ['youtube'],
        loadFailures: 3,
        loadRecovered: 3,
        automaticRecoveries: 1,
        manualRetries: 1,
        meanRecoveryMs: 2350,
        affected: 1,
        buffering: 1,
        bufferRecovered: 1,
        bufferMs: 2017,
        requests: [{ phase: 'identify', total: 2, failed: 1 }],
      },
    })
    for (const query of ['b'.repeat(12), '0'.repeat(19) + '1']) {
      const found = history({ query: query.toUpperCase(), taskOffset: 50 })
      expect(found.rows.map(s => s.sessionId)).toEqual([session.sessionId])
      expect(found.tasks.map(t => t.taskId)).toEqual(['0'.repeat(19) + '1'])
      expect(found.tasks[0]?.diagnosis).toEqual({
        committedAt: now,
        percent: 100,
      })
      expect(found.moreTasks).toBe(false)
    }
    expect(history({ query: session.sessionId }).rows).toHaveLength(1)
    const middle = history({ eventOffset: 200, taskOffset: 50 })
    const earliest = history({ eventOffset: 400, taskOffset: 100 })
    expect(earliest.playback).toEqual(newest.playback)
    expect(earliest).toMatchObject({ moreEvents: false, moreTasks: false })
    const pages = [earliest, middle, newest]
    expect(
      pages.flatMap(p => p.events.map(e => [e.kind, e.at, e.taskId ?? null])),
    ).toEqual([
      ['created', now, null],
      ...changes.map(c => [
        c.event!.kind,
        c.event!.at,
        c.event!.taskId ?? null,
      ]),
    ])
    const ids = pages.flatMap(p => p.tasks.map(t => t.taskId))
    expect(ids).toHaveLength(103)
    expect(new Set(ids).size).toBe(103)
    const summary = history({ summaryOnly: true })
    expect(summary.rows).toEqual(newest.rows)
    expect(summary.selected).toEqual(newest.selected)
    expect(summary.events).toEqual([])
    expect(summary.tasks).toEqual([])
    expect(summary.playback).toBeUndefined()
  } finally {
    run({ kind: 'stop' })
  }
})

it('先筛选再分页，结束时间相同仍能逐场查全，精确查询遵守日期边界', () => {
  const run = database(':memory:')
  run({ kind: 'start' })
  try {
    const now = Date.now()
    const ids = Array.from({ length: 102 }, (_, i) =>
      i.toString(16).padStart(20, '0'),
    )
    for (const [i, sessionId] of ids.entries()) {
      const session: SessionSummary = {
        sessionId,
        roomLogRef: 'a'.repeat(12),
        started: now,
        lastActive: now,
        ended: now,
        reason: 'empty',
        peak: 1,
        gap: 0,
        together: null,
      }
      run({
        kind: 'create',
        change: {
          session,
          event: {
            at: now,
            member: 'A',
            kind: i % 2 ? 'buffering' : 'matched',
            outcome: null,
          },
        },
      })
    }
    const history = (args: Partial<Filters> = {}) =>
      run({
        kind: 'history',
        filters: {
          from: now,
          to: now + 1,
          offset: 0,
          problem: 'buffering',
          ...args,
        },
      }) as unknown as HistoryPage
    const page = history()
    const last = history({ offset: 50 })
    expect(page.more).toBe(true)
    expect(page.rows).toHaveLength(50)
    expect(last.more).toBe(false)
    expect([...page.rows, ...last.rows].map(row => row.sessionId)).toEqual(
      ids.filter((_, i) => i % 2),
    )
    expect(page.rows[0]).not.toHaveProperty('roomLogRef')
    expect(history({ query: 'a'.repeat(12) }).rows).toHaveLength(50)
    const exact = itemAt(ids, 11)
    expect(history({ query: exact.toUpperCase() })).toMatchObject({
      rows: [{ sessionId: exact }],
      selected: { sessionId: exact },
      events: [{ kind: 'buffering' }],
    })
    expect(history({ sessionId: itemAt(ids, 1) }).rows).toHaveLength(1)
    expect(
      history({ sessionId: itemAt(ids, 1), from: now - 1, to: now }).rows,
    ).toHaveLength(0)
  } finally {
    run({ kind: 'stop' })
  }
})
