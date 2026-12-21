import { useRef, useState, useLayoutEffect, useContext } from 'react'
import { ArrivalContext } from './sceneMotion'

export function Gull() {
  return (
    <svg viewBox="-40 -20 80 40" fill="currentColor">
      <path d="M-3 2Q-13-12-22-10Q-29-10-40-3Q-25-8-20-5Q-9-1-2 6Z" />
      <path d="M3 2Q13-12 22-10Q29-10 40-3Q25-8 20-5Q9-1 2 6Z" />
      <path d="M-3 1Q0-6 3 1L2 6L6 10H-6L-2 6Z" />
    </svg>
  )
}

// The near companion stays in the lead bird's coordinate system. Later
// visitors glide in independently, even when one greeting covers a group.
const near = [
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
]
const far = [
  { transform: 'translate(18cqw,-5cqh) scale(.42) rotate(-14deg)', opacity: 0 },
  {
    transform: 'translate(7cqw,-4cqh) scale(.77) rotate(-5deg)',
    opacity: 0.87,
    offset: 0.46,
  },
  { transform: 'none', opacity: 1 },
]
export function GullSeat({
  seat,
  moving,
  wake,
}: {
  seat: number
  moving: boolean
  wake: () => void
}) {
  const { count, arrivals } = useContext(ArrivalContext)
  const active = count >= seat
  const [shown, setShown] = useState(active)
  if (shown !== active && (active || !moving || !Element.prototype.animate))
    setShown(active)
  const bird = useRef<HTMLDivElement>(null)
  const previous = useRef({ count, arrivals })
  const flight = useRef<Animation | null>(null)
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { count, arrivals }
    const node = bird.current
    if (!moving || !node?.animate) {
      flight.current?.cancel()
      flight.current = null
      return
    }
    const wasActive = before.count >= seat
    if (active === wasActive) return

    // A quick departure or return should continue from the visible pose.
    // Only a reversal needs a style read. The normal landing pose is fixed.
    const pose = flight.current ? getComputedStyle(node) : null
    const start = pose
      ? { transform: pose.transform, opacity: pose.opacity }
      : { transform: 'none', opacity: 1 }
    flight.current?.cancel()
    flight.current = null
    if (active && (!arrivals.length || before.arrivals === arrivals)) return

    const entry = seat === 1 ? near : far
    const animation = active
      ? node.animate(
          pose ? [start, { transform: 'none', opacity: 1 }] : entry,
          {
            id: seat === 1 ? 'companion-arrival' : 'distant-arrival',
            duration: seat === 1 ? 930 : 2050 + seat * 125,
            delay: pose ? 0 : Math.max(0, seat - 1 - before.count) * 410,
            fill: 'backwards',
            easing: 'cubic-bezier(.25,.52,.32,1)',
          },
        )
      : node.animate(
          [
            start,
            {
              transform: 'translate(-12cqw,-8cqh) scale(.4) rotate(9deg)',
              opacity: 0,
            },
          ],
          {
            id: 'gull-depart',
            duration: 1250,
            fill: 'forwards',
            easing: 'ease-in',
          },
        )
    wake()
    flight.current = animation
    animation.onfinish = () => {
      if (flight.current !== animation) return
      flight.current = null
      if (!active) setShown(false)
    }
  }, [moving, active, count, arrivals, seat, wake])
  useLayoutEffect(() => () => flight.current?.cancel(), [])
  if (!shown) return null
  return (
    <div
      ref={bird}
      className={seat === 1 ? 'sky-companion' : 'distant-gull'}
      data-seat={seat}
    >
      {seat === 1 ? (
        <div className="sky-sprite">
          <Gull />
        </div>
      ) : (
        <Gull />
      )}
    </div>
  )
}
