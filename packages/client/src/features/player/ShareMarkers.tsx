import { memo, useContext, useLayoutEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { formatDuration, type ShareMessage } from '@local-party/shared'
import { ShareContext } from '@/features/transfer/shareContext'
import { useAppStore } from '@/stores/useAppStore'

export const ShareMarkers = memo(function ShareMarkers({
  duration,
}: {
  duration: number
}) {
  const context = useContext(ShareContext)
  const shares = useAppStore(
    useShallow(s =>
      s.messages.filter(
        (item): item is ShareMessage =>
          item.type === 'share' && item.revision === s.media.revision,
      ),
    ),
  )
  const member = useAppStore(s => s.currentUser?.clientId)
  const rail = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const visible = Boolean(
    context?.matchesVideo && duration > 0 && shares.length,
  )
  useLayoutEffect(() => {
    const el = rail.current
    if (!el) return
    const resize = () => setWidth(el.clientWidth)
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [visible])
  if (!visible || !context) return null
  // Invitations sent together occupy a single target. Prefer the viewer's own card.
  const groups: { x: number; cards: ShareMessage[] }[] = []
  for (const card of [...shares].sort((a, b) => a.position - b.position)) {
    const x = Math.max(
      12,
      Math.min(width - 12, (width * card.position) / duration),
    )
    const previous = groups[groups.length - 1]
    if (previous && x - previous.x < 24) previous.cards.push(card)
    else groups.push({ x, cards: [card] })
  }
  return (
    <div className="share-markers" ref={rail}>
      {width > 0 &&
        groups.map(({ x, cards }) => {
          const card =
            cards.find(item => item.recipientClientId === member) ?? cards[0]
          const label =
            formatDuration(card.position) +
            ' · 查看分享：' +
            card.content +
            (cards.length > 1 ? '（' + cards.length + '笔）' : '')
          return (
            <button
              type="button"
              key={cards[0].id}
              style={{ left: x }}
              title={label}
              aria-label={label}
              onClick={() => context.showMessage(card.id)}
            >
              <span aria-hidden="true" />
            </button>
          )
        })}
    </div>
  )
})
