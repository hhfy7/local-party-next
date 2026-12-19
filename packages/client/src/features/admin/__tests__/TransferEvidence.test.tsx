import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { LiveTask, TransferDiagnosis } from '@local-party/shared/admin'
import { TransferEvidence } from '../TransferEvidence'
afterEach(cleanup)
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
})
