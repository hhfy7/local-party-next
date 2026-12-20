import { useContext, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { playFeedback } from '@/components/ui/motion'
import { useAppStore } from '@/stores/useAppStore'
import { ArrivalContext } from './sceneMotion'
import './companion.css'

// Only the first confirmed guest brings the companion into the scene.
// Later arrivals send a glint towards the pair without moving either one.
export function useCompanion(moving: boolean, wake: () => void) {
  const companion = useRef<HTMLDivElement>(null)
  const arrivals = useContext(ArrivalContext)
  const batch = arrivals[0]
  const seen = useRef(batch)
  // Read the full group once when its entrance begins. Further arrivals
  // within this batch change the count, not the flight already in progress.
  const alreadyTogether = useEffectEvent(() => {
    const { users, currentUser } = useAppStore.getState()
    return users.some(
      user =>
        !user.awaitingReceipt &&
        user.clientId !== currentUser?.clientId &&
        !arrivals.some(a => a.clientId === user.clientId),
    )
  })
  useLayoutEffect(() => {
    const friend = companion.current
    const fresh = batch && batch !== seen.current
    seen.current = batch
    if (!fresh || !moving || !friend?.getClientRects().length) return
    wake()
    if (alreadyTogether()) {
      const glint = friend.parentElement?.querySelector('.sky-visitors')
      return playFeedback(
        glint ?? null,
        [
          { transform: 'translate(38cqw, -8cqh) scale(.35)', opacity: 0 },
          {
            transform: 'translate(24cqw, -11cqh) scale(.85)',
            opacity: 1,
            offset: 0.3,
          },
          {
            transform: 'translate(6cqw, 0) scale(1)',
            opacity: 1,
            offset: 0.72,
          },
          { transform: 'translate(4cqw, 2cqh) scale(1.65)', opacity: 0 },
        ],
        {
          id: 'visitors-arrival',
          duration: 890,
          easing: 'cubic-bezier(.25,.52,.32,1)',
        },
      )
    }
    return playFeedback(
      friend,
      [
        {
          transform: 'translate(56cqw, -3cqh) rotate(-16deg) scale(.3)',
          opacity: 0,
        },
        {
          transform: 'translate(25cqw, -13cqh) rotate(-10deg) scale(.64)',
          opacity: 1,
          offset: 0.36,
        },
        {
          transform: 'translate(6cqw, -7cqh) rotate(15deg) scale(.92)',
          offset: 0.72,
        },
        { transform: 'none', opacity: 1 },
      ],
      {
        id: 'companion-arrival',
        duration: 930,
        easing: 'cubic-bezier(.25,.52,.32,1)',
      },
    )
  }, [batch, moving, wake])
  return companion
}
