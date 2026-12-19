import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/stores/useAppStore'
import { ClientUpdateNotice } from './ClientUpdateNotice'

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('立即刷新前提醒中断与暂存风险，留下或先保存都不会刷新', () => {
  useAppStore.setState({ connected: true, clientUpdate: 'available' })
  const save = vi.fn()
  render(<ClientUpdateNotice hasActive={() => true} save={save} />)
  fireEvent.click(screen.getByText('立即刷新'))
  expect(screen.getByRole('dialog')).toHaveTextContent(
    '有效暂存可继续使用，其余需从头接收',
  )
  fireEvent.click(screen.getByText('留在本页'))
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('立即刷新'))
  fireEvent.click(screen.getByText('先保存视频'))
  expect(save).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).toBeNull()
})
