import type {
  ChatMessage,
  MediaSource,
  RecommendationMessage,
} from '@local-party/shared'
import { isExternalSite, type VideoLink } from '@local-party/shared/videoLinks'
import { motionAllowed, observeMotion } from '@/components/ui/motion'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import './coverTransition.css'

export function sameEpisode(source: MediaSource | null, link: VideoLink) {
  return (
    source?.kind === 'online' &&
    source.provider.id === link.provider.id &&
    source.videoId === link.videoId &&
    source.part.id === link.partId
  )
}

// Members receive the episode but no recommendation ID. Neither the flight
// nor the adoption cue should pick one of two identical recommendations.
export function uniqueRecommendation(
  messages: readonly ChatMessage[],
  link: VideoLink,
): RecommendationMessage | undefined {
  let match: RecommendationMessage | undefined
  for (const m of messages) {
    if (
      m.type !== 'recommendation' ||
      m.state.status !== 'ready' ||
      m.provider.id !== link.provider.id ||
      m.state.video.videoId !== link.videoId ||
      m.state.video.part.id !== link.partId
    )
      continue
    if (match) return
    match = m
  }
  return match
}

// One room and one publication at a time. Keep the clicked surface only while
// that request is in flight. A delayed reply cannot clear a newer selection.
let origin: { root: Element | null; link: VideoLink } | null = null

export function prepareCoverTransition(root: Element | null, link: VideoLink) {
  const pending = { root, link }
  origin = pending
  return () => {
    if (origin === pending) origin = null
  }
}

function visibleRect(element: Element) {
  const rect = element.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const hit = document.elementFromPoint(
    rect.left + rect.width / 2,
    rect.top + rect.height / 2,
  )
  return element.contains(hit) ? rect : undefined
}

function animateCover(
  canvas: HTMLCanvasElement,
  from: DOMRect,
  state: AppState,
) {
  const latest = useAppStore.getState()
  if (
    latest.requestId !== state.requestId ||
    latest.media.revision !== state.media.revision ||
    !latest.connected ||
    !motionAllowed()
  )
    return
  const stage = document.querySelector('.video-stage-active, .youtube-stage')
  const to = stage && visibleRect(stage)
  if (!to) return

  // Keep the floating layer outside the player and its toolbar, including
  // embedded players. The native curtain receives its own matching crop so
  // controls and notices stay on top, even on very short phone screens.
  const safe = stage.closest('.cinema-main')?.getBoundingClientRect() ?? to
  if (!safe.width || !safe.height) return
  const { left, top, right, bottom } = safe
  const mask = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px)`
  if (!CSS.supports('clip-path', mask)) return
  const layer = document.createElement('div')
  layer.className = 'cover-transition'
  layer.setAttribute('aria-hidden', 'true')
  layer.style.clipPath = mask
  Object.assign(canvas.style, {
    left: to.left + 'px',
    top: to.top + 'px',
    width: to.width + 'px',
    height: to.height + 'px',
  })
  layer.append(canvas)
  document.body.append(layer)
  // Keep the cover legible until it reaches the stage. Easing the fade over
  // the whole trip makes it almost invisible before it leaves the chat.
  const frames: Keyframe[] = [
    {
      transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`,
      opacity: 0.94,
      easing: 'cubic-bezier(.32,.65,.32,1)',
    },
    { transform: 'none', opacity: 0.86, offset: 0.64, easing: 'ease-out' },
    { transform: 'none' },
  ]
  const duration = 410
  const curtain = stage.querySelector(
    '.cinema-player[data-reveal="opening"][data-frame-ready="false"] .curtain-art',
  )
  const projection = curtain && document.createElement('canvas')
  let projected: Animation | undefined
  if (curtain && projection) {
    projection.className = 'cover-projection'
    projection.width = canvas.width
    projection.height = canvas.height
    projection.getContext('2d')?.drawImage(canvas, 0, 0)
    curtain.append(projection)
    projected = projection.animate(frames, duration)
  }
  const animation = canvas.animate(frames, { id: 'cover-to-stage', duration })
  const controller = new AbortController()
  function stop() {
    animation.onfinish = animation.oncancel = null
    animation.cancel()
    projected?.cancel()
    layer.remove()
    controller.abort()
    projection?.remove()
    curtain?.removeEventListener('transitionend', stop)
    curtain?.removeEventListener('transitioncancel', stop)
    unobserve()
    unsubscribe()
  }
  const unobserve = observeMotion(stop)
  const unsubscribe = useAppStore.subscribe(s => {
    if (
      !s.connected ||
      s.requestId !== state.requestId ||
      s.media.revision !== state.media.revision
    )
      stop()
  })
  for (const event of [
    'pointerdown',
    'keydown',
    'wheel',
    'fullscreenchange',
    'play',
  ]) {
    window.addEventListener(event, stop, {
      capture: true,
      passive: true,
      signal: controller.signal,
    })
  }
  // Do not capture non-bubbling resize events from the video decoder.
  window.addEventListener('resize', stop, { signal: controller.signal })
  window.visualViewport?.addEventListener('resize', stop, {
    signal: controller.signal,
  })
  animation.onfinish = () => {
    if (
      !projection ||
      !curtain?.isConnected ||
      !motionAllowed() ||
      (!curtain.closest('[data-frame-ready="false"]') &&
        !curtain.getAnimations().length)
    )
      return stop()
    // While waiting for the first frame, unrelated input should no longer
    // erase the dim poster. Keep watching the media and motion preference:
    // hiding the curtain can prevent the transition events entirely.
    controller.abort()
    layer.remove()
    curtain.addEventListener('transitionend', stop)
    curtain.addEventListener('transitioncancel', stop)
  }
  animation.oncancel = stop
}

// The socket broadcasts the published media before acknowledging the request.
// Capture the already loaded image before React replaces the picker, then
// measure the new stage after commit. Never reload or read back a remote image.
function project(root: Element | null, state: AppState) {
  const image = root?.querySelector('img')
  if (!image?.complete || !image.naturalWidth || !image.animate) return
  const from = visibleRect(image)
  if (!from) return
  const canvas = document.createElement('canvas')
  const scale = Math.min(
    1,
    800 / Math.max(image.naturalWidth, image.naturalHeight),
  )
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) return
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  requestAnimationFrame(() => animateCover(canvas, from, state))
}

export function watchCoverTransitions() {
  return useAppStore.subscribe((state, prev) => {
    const { currentUser, hostId, media, requestId } = state
    if (
      !state.connected ||
      requestId !== prev.requestId ||
      hostId !== prev.hostId
    ) {
      origin = null
      return
    }
    if (media.revision === prev.media.revision) return
    const pending = origin
    origin = null
    const source = media.source
    if (
      source?.kind !== 'online' ||
      isExternalSite(source.provider.id) ||
      (source.series && source.series.startRevision !== media.revision) ||
      document.fullscreenElement ||
      !motionAllowed()
    )
      return
    const link = {
      provider: source.provider,
      videoId: source.videoId,
      partId: source.part.id,
    }
    if (sameEpisode(prev.media.source, link)) return
    if (currentUser?.id === hostId) {
      if (pending && sameEpisode(source, pending.link))
        project(pending.root, state)
      return
    }
    const match = uniqueRecommendation(state.messages, link)
    if (!match) return
    const row = Array.from(
      document.querySelectorAll<HTMLElement>('.chat-message'),
    ).find(el => el.dataset.messageId === match.id)
    if (row) project(row, state)
  })
}
