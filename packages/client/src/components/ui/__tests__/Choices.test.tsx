import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ChoiceMenu } from '../Choices'

afterEach(cleanup)
const options = [
  { label: '半速', value: '0.5' },
  { label: '原速', value: '1' },
  { label: '倍速', value: '2' },
]

it('键盘移动不改变实际倍速，首尾循环，取消归还焦点，确认只发送选中的值', () => {
  const onChange = vi.fn()
  render(
    <ChoiceMenu
      label="播放速度"
      options={options}
      value="1"
      speed
      onChange={onChange}
    />,
  )
  const trigger = screen.getByRole('button', { name: '播放速度 原速' })
  fireEvent.keyDown(trigger, { key: 'ArrowUp' })
  const normal = screen.getByRole('option', { selected: true })
  expect(normal).toHaveFocus()
  for (const [key, label] of [
    ['Home', '半速'],
    ['ArrowUp', '倍速'],
    ['ArrowDown', '半速'],
    ['End', '倍速'],
  ] as const) {
    fireEvent.keyDown(document.activeElement!, { key })
    expect(screen.getByRole('option', { name: label })).toHaveFocus()
    expect(normal).toHaveAttribute('aria-selected', 'true')
  }
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(trigger).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.click(trigger)
  expect(normal).toHaveFocus()
  fireEvent.click(screen.getByRole('option', { name: '半速' }))
  expect(onChange.mock.calls).toEqual([['0.5']])
  expect(trigger).toHaveFocus()
  expect(screen.queryByRole('listbox')).toBeNull()
})

it('候选失效时可从首项重选，禁用或焦点转移到外部不会提交默认值，恢复后保持收起', () => {
  const change = vi.fn()
  const view = (disabled = false) => (
    <>
      <ChoiceMenu
        label="分集"
        value="gone"
        options={options}
        onChange={change}
        disabled={disabled}
        placeholder="重选"
      />
      <input aria-label="搜索" />
    </>
  )
  const { rerender } = render(view())
  const trigger = screen.getByRole('button', { name: '分集 重选' })
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  expect(screen.getAllByRole('option')[0]).toHaveFocus()
  expect(screen.queryByRole('option', { selected: true })).toBeNull()
  fireEvent.blur(document.activeElement!, {
    relatedTarget: screen.getByRole('textbox'),
  })
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(trigger)
  rerender(view(true))
  expect(trigger).toBeDisabled()
  rerender(view())
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(change).not.toHaveBeenCalled()
})
