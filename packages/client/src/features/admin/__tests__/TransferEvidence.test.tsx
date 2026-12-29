import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { LiveTask, TransferDiagnosis } from '@local-party/shared/admin'
import { TransferEvidence } from '../TransferEvidence'
import { diagnosticNumber } from '../historyQuery'
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const diagnosis: TransferDiagnosis = {
  connectingAt: 1000,
  signals: {
    iceRestarts: 1,
    offerForwarded: true,
    answeredRound: 0,
    senderCandidates: 3,
    receiverCandidates: 2,
  },
  senderIce: {
    round: 0,
    ice: 'checking',
    at: 7000,
    rejected: 0,
    errors: [],
    checks: { tested: 2, responded: 0, succeeded: 0 },
  },
}
const task: LiveTask = {
  taskId: 't',
  sender: 'A',
  receiver: 'B',
  transferLogRef: null,
  started: 0,
  updated: 1000,
  status: 'connecting',
  step: 'connecting',
  failure: null,
  side: null,
  diagnosis,
}
it('过期轮次、未采样、缺报与零值各自展示', () => {
  const view = render(<TransferEvidence task={task} now={10000} />)
  expect(screen.getByText(/发送端 · 旧轮次/).textContent).toContain(
    '收到对端请求 未知，应答 0 组',
  )
  expect(screen.getByText(/接收端 · 未到首次定时采样/)).toBeTruthy()
  view.rerender(<TransferEvidence task={task} now={30000} />)
  expect(screen.getByText(/接收端 · 未收到诊断/)).toBeTruthy()
  expect(screen.queryByText(/双方本轮均/)).toBeNull()
})
it('直连超时仅在同轮双端映射无应答时建议同网对照', () => {
  render(
    <TransferEvidence
      task={{
        ...task,
        status: 'failed',
        failure: 'timeout',
        diagnosis: { checkpoint: 'ice', noResponse: true, bothMapped: true },
      }}
      now={45000}
    />,
  )
  expect(screen.getByText(/先在同一非访客/)).toBeTruthy()
  expect(screen.getByText(/VPN 的局域网访问权限/)).toBeTruthy()
})
it('复制受限时手动复制仍包含可查询的编号、双端昵称、地址和错误原文', async () => {
  vi.stubGlobal('navigator', {})
  const taskId = 'abcdef012345678910ab'
  const sessionId = '0'.repeat(20)
  render(
    <TransferEvidence
      task={{
        ...task,
        taskId,
        senderName: '小明',
        receiverName: '小王',
        status: 'failed',
        failure: 'timeout',
        diagnosis: {
          ...diagnosis,
          failureReason: '建立直连超时',
          failureDetails: '本机 host / 对端 srflx',
          senderIce: {
            ...diagnosis.senderIce!,
            errors: [
              {
                server: 0,
                code: 701,
                text: 'STUN host lookup received error.',
              },
            ],
          },
          receiverTrace: {
            attempts: [
              {
                round: 0,
                families: ['IPv4'],
                protocols: ['UDP'],
                probes: [
                  {
                    local: { address: '10.1.2.3', port: 35123 },
                    remote: { address: '2001:db8::10', port: 45678 },
                    requestsSent: 4,
                  },
                ],
              },
            ],
          },
        },
      }}
      sessionId={sessionId}
      now={45000}
      matched
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '复制诊断' }))
  const report = (
    await screen.findByRole<HTMLTextAreaElement>('textbox', {
      name: '手动复制诊断',
    })
  ).value
  for (const field of [
    '任务编号 ' + taskId,
    '场次编号 ' + sessionId,
    '小明 → 小王',
    '建立直连超时',
    '本机 host / 对端 srflx',
    '701 STUN host lookup received error.',
    '10.1.2.3:35123',
    '[2001:db8::10]:45678',
    '发出 4',
  ])
    expect(report).toContain(field)
  expect(diagnosticNumber(report)).toBe(taskId)
})
it('粘贴旧分享详情先取分享编号，版本号、截断编号不可误识别', () => {
  expect(
    diagnosticNumber(
      '场次编号 ' +
        '3'.repeat(20) +
        '\n发送端版本 114f32f31ebc\n分享日志编号 C0F182FAFBDC',
    ),
  ).toBe('c0f182fafbdc')
  expect(diagnosticNumber('发送端版本 114f32f31ebc')).toBeUndefined()
  expect(diagnosticNumber('任务编号 ' + 'a'.repeat(19))).toBeUndefined()
  expect(diagnosticNumber('房间日志编号 123456789012')).toBe('123456789012')
})
