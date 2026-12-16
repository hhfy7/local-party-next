import { useLayoutEffect, useRef } from 'react'

export function AttentionButton({
  label,
  onOpen,
}: {
  label: string
  onOpen: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const button = ref.current
    return () => {
      if (!button || document.activeElement !== button) return
      // 仅在提示自身持有焦点时归还给原标签或标题，不改变正在输入的焦点。
      const target = button.parentElement?.querySelector<HTMLElement>(
        '[aria-pressed="true"], h2',
      )
      target?.focus({ preventScroll: true })
    }
  }, [])
  return (
    <button
      type="button"
      ref={ref}
      className="playback-attention"
      onClick={onOpen}
      title="查看成员状态"
    >
      {label}
    </button>
  )
}
