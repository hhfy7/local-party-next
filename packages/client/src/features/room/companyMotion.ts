// Seconds to reach the resting composition, in order of arrival. Slot zero
// belongs to the viewer. The others describe depth, never a person's identity.
const times = [4.25, 2.7, 2.96, 2.53, 2.43, 2.94]
export interface Seat {
  progress: number
  retreat: number
  wait: number
}

export function companyMotion(initial: number) {
  const seats: Seat[] = Array.from({ length: times.length + 1 }, (_, i) => ({
    progress: Number(i <= initial),
    retreat: 0,
    wait: 0,
  }))
  let count = initial
  return {
    seats,
    change(next: number, animate: boolean) {
      for (let i = Math.min(count, next) + 1; i <= Math.max(count, next); i++) {
        const s = seats[i]!
        const leaving = i > next
        if (!animate) {
          s.progress = Number(!leaving)
          s.retreat = s.wait = 0
          continue
        }
        // Never restart a partially completed flight. Only stagger untouched seats.
        s.wait =
          s.retreat || (s.progress > 0 && s.progress < 1)
            ? 0
            : leaving
              ? (count - i) * 0.25
              : (i - count - 1) * 0.55
      }
      count = next
    },
    settle() {
      let changed = false
      for (const [i, seat] of seats.entries()) {
        const end = Number(i <= count)
        if (seat.progress !== end || seat.retreat) changed = true
        seat.progress = end
        seat.retreat = seat.wait = 0
      }
      return changed
    },
    advance(dt: number) {
      for (let i = 1; i < seats.length; i++) {
        const s = seats[i]!
        const elapsed = dt - s.wait
        s.wait = Math.max(0, -elapsed)
        if (elapsed <= 0) continue
        const seconds = times[i - 1]!
        if (i <= count) {
          s.retreat = Math.max(0, s.retreat - elapsed / 1.45)
          s.progress = Math.min(1, s.progress + elapsed / seconds)
        } else if (s.progress > 0) {
          // Fade at the current position, even during an arrival.
          s.retreat = Math.min(1, s.retreat + elapsed / 2.48)
          if (s.retreat === 1) s.progress = s.retreat = 0
        }
      }
    },
  }
}
