import { useCallback } from 'react'

// Rotation changes the available space. Replacing the text can also change
// what fits without resizing the box. Keep short labels out of the tab order.
export function useScrollableText(text: string | null | undefined) {
  return useCallback(
    (line: HTMLElement | null) => {
      if (!line || !text || typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(() => {
        const { overflowX, overflowY } = getComputedStyle(line)
        if (
          (overflowX === 'auto' && line.scrollWidth > line.clientWidth) ||
          (overflowY === 'auto' && line.scrollHeight > line.clientHeight)
        )
          line.tabIndex = 0
        else line.removeAttribute('tabindex')
      })
      observer.observe(line)
      return () => {
        observer.disconnect()
        line.removeAttribute('tabindex')
      }
    },
    [text],
  )
}
