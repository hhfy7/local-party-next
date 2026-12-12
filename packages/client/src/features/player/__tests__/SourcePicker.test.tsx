import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SourcePicker } from '../SourcePicker'

const { emitWithAck } = vi.hoisted(() => ({ emitWithAck: vi.fn() }))
vi.mock('@/stores/useAppStore', () => {
  const state = {
    connected: true,
    currentUser: { id: 'host' },
    media: { source: null },
    socket: { connected: true, id: 'host', timeout: () => ({ emitWithAck }) },
  }
  return {
    useAppStore: (select: (store: typeof state) => unknown) => select(state),
  }
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  emitWithAck.mockReset()
})

it('输入仅发出最后一条识别请求，迟到的 YouTube 错误不会覆盖哔哩哔哩预览', async () => {
  vi.useFakeTimers()
  let finishFirst!: (value: unknown) => void
  const first = new Promise(resolve => {
    finishFirst = resolve
  })
  emitWithAck.mockReturnValueOnce(first).mockResolvedValueOnce({
    success: true,
    candidate: {
      provider: { name: '哔哩哔哩' },
      title: '新影片',
      selectedPartId: 'p2',
      parts: [{ id: 'p2', durationSeconds: 20, label: '第二集' }],
    },
  })
  render(
    <SourcePicker
      initialLink=""
      revision={1}
      onPick={vi.fn()}
      onClose={vi.fn()}
    />,
  )
  const field = screen.getByLabelText('视频链接')
  const link = 'https://www.bilibili.com/video/BV1PnnK61E6r'
  const edit = (value: string) => fireEvent.change(field, { target: { value } })
  const settle = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(350)
    })
  edit('https://youtu.be/M7lc1UVf-VE')
  await settle()
  edit(link + '?p=3')
  edit(link + '?p=2')
  await settle()
  expect(emitWithAck).toHaveBeenCalledTimes(2)
  expect(emitWithAck).toHaveBeenLastCalledWith('identify_video', link + '?p=2')
  expect(screen.getByText('新影片')).toBeVisible()
  await act(async () =>
    finishFirst({ success: false, error: '暂不支持 YouTube 播放' }),
  )
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.getByText('新影片')).toBeVisible()
})
