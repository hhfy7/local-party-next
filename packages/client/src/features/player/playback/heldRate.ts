// The UI and playback controller share the same video. Keep the original
// speed available synchronously, including for heartbeats between rate events.
const holds = new WeakMap<HTMLVideoElement, { base: number; rate: number }>()

export function heldBaseRate(video: HTMLVideoElement) {
  const hold = holds.get(video)
  return hold?.rate === video.playbackRate ? hold.base : undefined
}

export function holdRate(video: HTMLVideoElement, rate: number) {
  const base = video.playbackRate
  if (base === rate) return
  holds.set(video, { base, rate })
  video.playbackRate = rate
}

export function releaseRate(video: HTMLVideoElement) {
  const base = heldBaseRate(video)
  holds.delete(video)
  // A newer menu choice or the next source takes precedence.
  if (base !== undefined) video.playbackRate = base
}
