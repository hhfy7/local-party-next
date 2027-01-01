import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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

it('旧采样未见应答时以实际选中与确认通道为准，复制的诊断与当前提示一致', async () => {
  const writeText = vi.fn(async (_text: string) => {})
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const signals = { ...diagnosis.signals!, answeredRound: 1 }
  const sample = {
    ...diagnosis.senderIce!,
    round: 1,
    checks: { tested: 3, responded: 0, succeeded: 0, incoming: 0 },
  }
  const observed = {
    ...diagnosis,
    signals,
    senderIce: sample,
    receiverIce: sample,
    noResponse: true,
    overlap: true,
    retryAt: [4000],
  }
  const evidence = (marks: TransferDiagnosis) => (
    <TransferEvidence
      task={{ ...task, diagnosis: { ...observed, ...marks } }}
      now={20000}
    />
  )
  const { rerender } = render(evidence({}))
  expect(screen.getByText(/双方本轮均发出了探测/)).toBeInTheDocument()
  rerender(evidence({ selectedAt: 17000 }))
  expect(screen.getByText(/已选择通道，等待接收端确认/)).toBeInTheDocument()
  rerender(evidence({ selectedAt: 17000, readyAt: 18000 }))
  expect(screen.getByText(/通道已确认，等待接收反馈/)).toBeInTheDocument()
  expect(screen.queryByText(/暂未收到应答/)).toBeNull()
  await act(async () => {
    fireEvent.click(screen.getByText('复制诊断'))
  })
  const report = writeText.mock.lastCall![0]
  expect(report).toContain('通道已确认，等待接收反馈')
  expect(report).not.toContain('暂未收到应答')
  expect(report).toContain('本轮转发 · offer 是 / answer 是')
  expect(report).toContain('收到对端请求 0 组')
  expect(report).toContain('末轮重叠')
  expect(report).toMatch(
    /已分配槽位.*第 1 次重试.*发送端已选择通道.*发送端收到通道确认/s,
  )
})

it('首片到达不等于写入，缺报、断线、保存和房间确认按阶段切换提示', () => {
  const view = (
    status: LiveTask['status'],
    marks: TransferDiagnosis,
    stale = false,
  ) => (
    <TransferEvidence
      task={{ ...task, status, diagnosis: { ...diagnosis, ...marks }, stale }}
      now={30000}
    />
  )
  const { rerender } = render(view('transferring', {}))
  expect(screen.getByText(/等待接收端报告首片/)).toBeInTheDocument()
  rerender(view('transferring', { arrivedAt: 18000 }))
  expect(screen.getByText(/首片已到，等待首次写入/)).toBeInTheDocument()
  rerender(
    view('transferring', {
      arrivedAt: 18000,
      writtenAt: 20000,
      interrupted: true,
    }),
  )
  expect(screen.getByText(/等待原页面恢复/)).toBeInTheDocument()
  rerender(view('transferring', { writtenAt: 20000 }, true))
  expect(screen.getByText(/上次写入进度已过期/)).toBeInTheDocument()
  rerender(view('confirming', { writtenAt: 20000 }))
  expect(screen.getByText('正在校验或保存文件。')).toBeInTheDocument()
  rerender(view('confirming', { committedAt: 25000 }))
  expect(screen.getByText(/校验与保存成功，等待房间确认/)).toBeInTheDocument()
  rerender(view('completed', { committedAt: 25000 }))
  expect(screen.getByText(/房间已确认传输完成/)).toBeInTheDocument()
  expect(screen.queryByText(/等待房间确认/)).toBeNull()
})

it('新一轮协商按本轮的请求和应答判断阶段，旧轮映射不能算入本轮', () => {
  const evidence = (offerForwarded: boolean, answeredRound: number) => (
    <TransferEvidence
      now={16000}
      task={{
        ...task,
        diagnosis: {
          ...diagnosis,
          signals: {
            ...diagnosis.signals!,
            senderMappedRound: 0,
            receiverMappedRound: 1,
            offerForwarded,
            answeredRound,
          },
        },
      }}
      matched
    />
  )
  const { container, rerender } = render(evidence(false, 0))
  expect(container).toHaveTextContent('等待发送端发起协商')
  expect(container).toHaveTextContent('本轮转发 · offer 否 / answer 否')
  expect(container).toHaveTextContent('本轮观察到映射 否 / 是')
  rerender(evidence(true, 0))
  expect(container).toHaveTextContent('已转发连接请求，等待应答')
  expect(container).toHaveTextContent('本轮转发 · offer 是 / answer 否')
  rerender(evidence(true, 1))
  expect(container).toHaveTextContent('双方描述已转发，等待文件通道确认')
  expect(container).not.toHaveTextContent('等待应答')
})

it('手动复制保留所选的旧报告，恢复剪贴板后重新复制使用最新进展', async () => {
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValueOnce(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const view = (checkpoint: 'write' | 'next_chunk') => (
    <TransferEvidence
      now={20000}
      task={{
        ...task,
        status: 'transferring',
        step: 'transferring',
        diagnosis: { checkpoint },
      }}
      matched
    />
  )
  const { rerender } = render(view('write'))
  const copy = screen.getByRole('button', { name: '复制诊断' })
  fireEvent.click(copy)
  const report = await screen.findByRole<HTMLTextAreaElement>('textbox', {
    name: '手动复制诊断',
  })
  report.focus()
  const original = report.value
  expect(original).toContain('请检查接收设备的存储状态')
  expect(report.selectionEnd - report.selectionStart).toBe(original.length)
  rerender(view('next_chunk'))
  expect(report).toHaveValue(original)
  await act(async () => {
    fireEvent.click(copy)
  })
  expect(writeText).toHaveBeenLastCalledWith(
    expect.stringContaining('仍在等下一片'),
  )
  expect(writeText.mock.lastCall![0]).not.toContain('检查接收设备的存储状态')
  expect(screen.queryByRole('textbox')).toBeNull()
})
