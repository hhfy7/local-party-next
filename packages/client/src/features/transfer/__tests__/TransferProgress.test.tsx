import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { TransferProgress } from '../TransferProgress'
import type { TransferView } from '@/features/transfer/TransferSession'
const view: TransferView = {
  id: '1',
  phase: 'transferring',
  file: { name: 'a.mp4', type: 'video/mp4', size: 100, sha256: 'a'.repeat(64) },
  direction: 'receive',
  revision: 1,
  peer: '房主',
  bytes: 45,
}
describe('传输面板', () => {
  it('收起或展开保持传输，只有「取消传输」结束当前任务', () => {
    const cancel = vi.fn()
    render(
      <TransferProgress view={view} onCancel={cancel} onDismiss={vi.fn()} />,
    )
    expect(screen.getByText(/45%/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '收起' }))
    fireEvent.click(screen.getByRole('button', { name: /展开传输进度/ }))
    expect(cancel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '取消传输' }))
    expect(cancel).toHaveBeenCalledOnce()
  })
  it('发送失败后房主可以从同一面板重新分享', () => {
    const retry = vi.fn()
    render(
      <TransferProgress
        view={{ ...view, phase: 'failed', direction: 'send' }}
        onCancel={vi.fn()}
        onDismiss={vi.fn()}
        onRetry={retry}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '重新分享当前视频' }))
    expect(retry).toHaveBeenCalledOnce()
  })
  it('结束后关闭面板不会再次取消传输', () => {
    const cancel = vi.fn(),
      dismiss = vi.fn()
    render(
      <TransferProgress
        view={{ ...view, phase: 'rejected' }}
        onCancel={cancel}
        onDismiss={dismiss}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(dismiss).toHaveBeenCalledOnce()
    expect(cancel).not.toHaveBeenCalled()
  })
})
