import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TemporaryStorage } from '../TemporaryStorage'
import * as files from '../temporaryFiles'

const usage = {
  total: 1024,
  reclaimable: 1024,
  incomplete: false,
  candidates: [],
}

beforeEach(() => {
  vi.spyOn(files, 'inspectTemporaryStorage').mockResolvedValue(usage)
  vi.spyOn(files, 'clearTemporaryStorage').mockResolvedValue({
    removed: 1024,
    failed: 0,
    skipped: 0,
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function show() {
  render(<TemporaryStorage />)
  expect(files.inspectTemporaryStorage).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('本机临时存储'))
  return screen.findByRole('button', { name: '清理临时文件' })
}

it('展开后才统计，取消或 Escape 返回原操作，关闭再打开不保留清理确认', async () => {
  fireEvent.click(await show())
  const cancel = screen.getByText('取消')
  expect(cancel).toHaveFocus()
  fireEvent.click(cancel)
  expect(screen.getByText('清理临时文件')).toHaveFocus()
  fireEvent.click(screen.getByText('清理临时文件'))
  fireEvent.keyDown(screen.getByText('确认清理'), { key: 'Escape' })
  expect(screen.getByText('清理临时文件')).toHaveFocus()
  fireEvent.click(screen.getByText('清理临时文件'))
  const summary = screen.getByText('本机临时存储')
  fireEvent.click(summary)
  await waitFor(() => expect(screen.queryByText('确认清理')).toBeNull())
  fireEvent.click(summary)
  expect(await screen.findByText('清理临时文件')).toBeEnabled()
  expect(files.clearTemporaryStorage).not.toHaveBeenCalled()
})

it('重新统计与清理后保留键盘位置，结果迟到不抢其他控件焦点', async () => {
  await show()
  const refresh = screen.getByText('重新统计')
  refresh.focus()
  fireEvent.click(refresh)
  expect(await screen.findByText('重新统计')).toHaveFocus()
  fireEvent.click(screen.getByText('清理临时文件'))
  vi.mocked(files.inspectTemporaryStorage).mockResolvedValueOnce({
    ...usage,
    total: 0,
    reclaimable: 0,
  })
  fireEvent.click(screen.getByText('确认清理'))
  expect(await screen.findByText('重新统计')).toHaveFocus()
  expect(screen.getByText('清理临时文件')).toBeDisabled()
  let finish!: (value: files.TemporaryUsage) => void
  const pending = new Promise<files.TemporaryUsage>(resolve => {
    finish = resolve
  })
  vi.mocked(files.inspectTemporaryStorage).mockReturnValueOnce(pending)
  fireEvent.click(screen.getByText('重新统计'))
  const summary = screen.getByText('本机临时存储')
  summary.focus()
  await act(async () => finish(usage))
  expect(summary).toHaveFocus()
})

it('切到后台撤下旧确认，回到前台不会清除文件', async () => {
  fireEvent.click(await show())
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  fireEvent(document, new Event('visibilitychange'))
  expect(screen.queryByText('确认清理')).toBeNull()
  expect(files.clearTemporaryStorage).not.toHaveBeenCalled()
})
