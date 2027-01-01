import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/stores/useAppStore'
import { AppErrorBoundary } from '../ErrorBoundary'
import { ClientUpdateNotice } from '../ClientUpdateNotice'

afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function preloadFailure() {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const error = new Error('NetworkError')
  window.dispatchEvent(
    Object.assign(new Event('vite:preloadError'), { payload: error }),
  )
  return error
}

it('没有版本更新时页面资源加载失败，提示检查网络，不提供无效的局部重试', () => {
  const error = preloadFailure()
  function Page(): never {
    throw error
  }
  render(
    <AppErrorBoundary>
      <Page />
    </AppErrorBoundary>,
  )
  expect(screen.getByRole('alert')).toHaveTextContent('请检查网络连接')
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  expect(screen.getByRole('button', { name: '立即刷新' })).toBeEnabled()
})

it('已有更新且此前预加载失败，另一次同名渲染错误仍可原地重试', () => {
  useAppStore.setState({ clientUpdate: 'available' })
  const preload = preloadFailure()
  let failed = true
  function Page() {
    if (failed) throw new Error(preload.message)
    return <p>房间已恢复</p>
  }
  render(
    <AppErrorBoundary>
      <Page />
    </AppErrorBoundary>,
  )
  failed = false
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(screen.getByText('房间已恢复')).toBeInTheDocument()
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
