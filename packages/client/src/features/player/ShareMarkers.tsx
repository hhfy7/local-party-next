import {
  memo,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ContextType,
} from 'react'
import { useStore } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import {
  formatDuration,
  isActiveShare,
  type ShareMessage,
} from '@local-party/shared'
import { ShareContext } from '@/features/transfer/shareContext'
import { useAppStore } from '@/stores/useAppStore'

export const ShareMarkers = memo(function ShareMarkers({
  duration,
}: {
  duration: number
}) {
  const context = useContext(ShareContext)
  if (!context?.matchesVideo || duration <= 0) return null
  return <ShareRail duration={duration} context={context} />
})

function ShareRail({
  duration,
  context,
}: {
  duration: number
  context: NonNullable<ContextType<typeof ShareContext>>
}) {
  const shares = useAppStore(
    useShallow(s =>
      s.messages.filter(
        (item): item is ShareMessage =>
          item.type === 'share' && item.revision === s.media.revision,
      ),
    ),
  )
  const invite = useStore(
    context.p2p.viewStore,
    s =>
      s.views.find(
        item => item.direction === 'receive' && item.phase === 'invited',
      )?.id,
  )
  const rail = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const visible = shares.length > 0
  useLayoutEffect(() => {
    const el = rail.current
    if (!el) return
    const resize = () => setWidth(el.clientWidth)
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [visible])
  if (!visible) return null
  const groups: { x: number; cards: [ShareMessage, ...ShareMessage[]] }[] = []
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
          // Timeline order groups nearby markers, but chat order breaks ties,
          // including repeats sent in the same millisecond.
          const newest = cards.sort(
            (a, b) => shares.indexOf(b) - shares.indexOf(a),
          )
          const card =
            newest.find(
              item =>
                item.transferId === invite && item.state.status === 'offered',
            ) ??
            newest.find(isActiveShare) ??
            newest[0]
          const label =
            formatDuration(card.position) +
            ' · 查看分享 · ' +
            card.recipient +
            ' · ' +
            card.content +
            (cards.length > 1 ? '（' + cards.length + '笔）' : '')
          return (
            <button
              type="button"
              key={cards[0].id}
              style={{ left: x }}
              title={label}
              aria-label={label}
              aria-controls={'share-' + card.id}
              onClick={() => context.showMessage(card.id)}
            >
              <span aria-hidden="true" />
            </button>
          )
        })}
    </div>
  )
}
