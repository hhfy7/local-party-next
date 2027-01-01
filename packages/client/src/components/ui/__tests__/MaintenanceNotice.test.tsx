import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/stores/useAppStore'
import { MaintenanceNotice } from '../MaintenanceNotice'
import { GlobalConnectionAlert } from '../GlobalConnectionAlert'

beforeEach(() => {
  vi.useFakeTimers()
  useAppStore.setState({
    connected: true,
    maintenanceAt: Date.now() + 1_200_000,
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useAppStore.setState(useAppStore.getInitialState(), true)
})
function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

it('房间预告会收起，允许展开，最后五分钟重新提醒风险，最后一分钟保留倒计时', () => {
  render(<MaintenanceNotice placement="room" />)
  expect(screen.getByRole('timer')).toHaveTextContent('20 分钟内更新')
  advance(6000)
  expect(screen.queryByText(/可继续观影/)).toBeNull()
  fireEvent.click(screen.getByText('详情'))
  expect(screen.getByText(/可继续观影/)).toBeVisible()
  fireEvent.click(screen.getByText('收起'))
  advance(894_000)
  expect(screen.getByText(/聊天、字幕/)).toBeVisible()
  expect(screen.getByRole('timer')).toHaveTextContent('剩余 5 分钟')
  advance(6000)
  expect(screen.queryByText(/聊天、字幕/)).toBeNull()
  advance(234_000)
  expect(screen.getByText(/更新后将尝试重连/)).toBeVisible()
  expect(screen.getByRole('timer')).toHaveTextContent('剩余 60 秒')
  advance(50_000)
  expect(screen.getByRole('status')).toHaveTextContent('即将更新')
  expect(screen.getByRole('timer')).toHaveTextContent('剩余 10 秒')
  advance(10_000)
  expect(screen.queryByRole('timer')).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent('服务更新中')
})

it('全屏只短暂提示，后台跨过多个阶段后按实际时间校准，更新断线只保留重连提示', () => {
  render(
    <>
      <MaintenanceNotice placement="fullscreen" />
      <GlobalConnectionAlert />
    </>,
  )
  expect(screen.getByText('更新预告')).toBeVisible()
  advance(6000)
  expect(screen.queryByRole('timer')).toBeNull()
  vi.setSystemTime(Date.now() + 1_191_000)
  fireEvent(document, new Event('visibilitychange'))
  expect(screen.getByRole('timer')).toHaveTextContent('剩余 3 秒')
  act(() => useAppStore.setState({ connected: false, connectionError: true }))
  expect(screen.getByRole('status')).toHaveTextContent('正在尝试重连')
  act(() =>
    useAppStore.setState({
      connected: true,
      connectionError: false,
      maintenanceAt: null,
    }),
  )
  expect(screen.queryByRole('status')).toBeNull()
})
