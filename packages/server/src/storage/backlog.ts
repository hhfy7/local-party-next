import { transferSteps } from '@local-party/shared'
import type { Change } from '../sessions/records'

export const capacity = 1024
export interface Batch {
  order: number
  changes: Change[]
}

function priority({ changes }: Batch) {
  if (changes.some(c => c.operation || c.session.reason)) return 2
  if (
    changes.some(
      ({ task }) => task && !transferSteps.some(step => step === task.status),
    )
  )
    return 1
  return 0
}

// Submission order is authoritative. Failed Worker replies can arrive after
// newer saves have already been diverted to this queue.
export class Backlog {
  private batches: Batch[] = []
  private sending = 0
  get length() {
    return this.batches.length
  }
  append(batch: Batch) {
    for (const change of batch.changes) change.session.gap = 1
    const full = this.length >= capacity
    if (full) {
      let victim = -1
      let lowest = priority(batch)
      for (let i = this.sending; i < this.length; i++) {
        const rank = priority(this.batches[i])
        if (rank < lowest) {
          victim = i
          lowest = rank
        }
        if (lowest === 0) break
      }
      if (victim < 0) return false
      this.batches.splice(victim, 1)
    }
    this.batches.push(batch)
    return !full
  }
  orderForReplay() {
    this.batches.sort((a, b) => a.order - b.order)
  }
  async commitNext(write: (changes: Change[]) => Promise<void>) {
    const group = this.batches.slice(0, 32)
    // Keep in-flight batches in the queue and out of eviction candidates.
    this.sending = group.length
    try {
      await write(group.flatMap(batch => batch.changes))
      this.batches.splice(0, group.length)
      return group.length
    } finally {
      this.sending = 0
    }
  }
}
