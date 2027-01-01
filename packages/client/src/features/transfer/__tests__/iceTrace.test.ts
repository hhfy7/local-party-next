// @vitest-environment node
import { expect, it } from 'vitest'
import { IceTraceRecorder } from '../iceTrace'
import { iceReport } from '../iceReport'
import { MAX_ICE_PROBES } from '@local-party/shared'

function sample(pairs: Record<string, object>) {
  const stats = new Map<string, object>([
    [
      'a',
      {
        type: 'local-candidate',
        address: '10.0.0.8',
        port: 51234,
        candidateType: 'host',
        protocol: 'udp',
      },
    ],
    [
      'b',
      {
        type: 'remote-candidate',
        ip: '10.0.0.9',
        port: 5000,
        candidateType: 'host',
      },
    ],
    [
      'v6',
      {
        type: 'remote-candidate',
        address: '2001:db8::8',
        port: 4567,
        candidateType: 'srflx',
      },
    ],
    [
      'unused',
      {
        type: 'remote-candidate',
        address: 'unused.local',
        port: 4000,
        candidateType: 'host',
      },
    ],
  ])
  for (const [id, pair] of Object.entries(pairs))
    stats.set(id, {
      type: 'candidate-pair',
      localCandidateId: 'a',
      remoteCandidateId: 'b',
      requestsSent: 0,
      requestsReceived: 0,
      responsesReceived: 0,
      ...pair,
    })
  return stats as unknown as RTCStatsReport
}

it('已选定并收到首片时，成功状态未采到也不显示连通 0，不伪造成功计数', () => {
  const trace = new IceTraceRecorder()
  trace.ready(0)
  trace.sample(
    0,
    sample({
      p: { state: 'in-progress', requestsSent: 1, responsesReceived: 1 },
      t: { type: 'transport', selectedCandidatePairId: 'p' },
    }),
  )
  trace.firstChunk()
  const report = iceReport(trace.data, false, false)
  expect(trace.data.attempts[0]?.peaks?.succeeded).toBe(0)
  expect(report).toContain('接收端首片')
  expect(report).toContain('文件通道已就绪')
  expect(report).not.toContain('连通 0')
  expect(report).toContain('10.0.0.8:51234')
  expect(report).toContain('10.0.0.9:5000')
})

it('实际路径按轮次和候选对去重，保留消失的路径，不把未收发的地址计为探测', () => {
  const trace = new IceTraceRecorder()
  trace.sample(
    0,
    sample({
      p: { requestsSent: 2 },
      q: { remoteCandidateId: 'v6', requestsReceived: 3, responsesSent: 2 },
      dormant: { remoteCandidateId: 'unused', nominated: true },
    }),
  )
  trace.sample(0, sample({ p: { requestsSent: 4, responsesReceived: 1 } }))
  trace.sample(0, sample({}))
  trace.sample(
    1,
    sample({
      p: {
        requestsSent: 1,
        requestsReceived: undefined,
        remoteCandidateId: 'missing',
      },
    }),
  )
  const [a, b] = trace.data.attempts
  expect(a?.probes).toHaveLength(2)
  expect(a?.probes?.[0]).toMatchObject({
    requestsSent: 4,
    responsesReceived: 1,
    remote: { address: '10.0.0.9', kind: 'host', port: 5000 },
  })
  expect(a?.probes?.[1]).toMatchObject({
    requestsSent: 0,
    requestsReceived: 3,
    responsesSent: 2,
    remote: { family: 'IPv6', kind: 'srflx' },
  })
  expect(b?.probes).toHaveLength(1)
  expect(b?.probes?.[0]?.requestsSent).toBe(1)
  expect(b?.probes?.[0]?.remote).toEqual({})
  const report = iceReport(trace.data, true, false)
  expect(report).toContain('host 1/0/1')
  expect(report).toContain('srflx 0/1/0')
  expect(report).toContain('IPv4 1/0/1')
  expect(report).toContain('IPv6 0/1/0')
  expect(report).toContain('[2001:db8::8]:4567')
  expect(report).toContain('入站 未知')
  expect(report).not.toContain('unused.local')
})

it('计数不全时保留已有的收发证据，未报告的计数显示未知', () => {
  const trace = new IceTraceRecorder()
  trace.sample(
    0,
    sample({
      inbound: {
        requestsSent: undefined,
        requestsReceived: 2,
        responsesReceived: undefined,
      },
    }),
  )
  const report = iceReport(trace.data, true, false)
  expect(report).toContain('host 未知/1/未知')
  expect(report).toContain('入站 2')
  expect(report).toContain('收应答 未知')
  expect(report).toContain('峰值统计不全')
  trace.sample(0, sample({ other: { requestsSent: 2, responsesReceived: 1 } }))
  expect(iceReport(trace.data, true, false)).toContain('host ≥1/1/≥1')
})

it('路径明细有界，达到上限后仍能更新已有路径并保留总峰值', () => {
  const trace = new IceTraceRecorder()
  trace.sample(
    0,
    sample(
      Object.fromEntries(
        Array.from({ length: MAX_ICE_PROBES + 1 }, (_, i) => [
          'p' + i,
          { requestsSent: 1 },
        ]),
      ),
    ),
  )
  trace.sample(0, sample({ p0: { requestsSent: 8 } }))
  const attempt = trace.data.attempts[0]!
  expect(attempt.probes).toHaveLength(MAX_ICE_PROBES)
  expect(attempt.probes?.[0]?.requestsSent).toBe(8)
  expect(attempt.peaks?.tested).toBe(MAX_ICE_PROBES + 1)
  expect(iceReport(trace.data, true, false)).toContain('仅列前')
})
