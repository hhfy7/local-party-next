import type { MediaSource } from '@local-party/shared'
import type { VideoLink } from '@local-party/shared/videoLinks'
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
    document.hidden
  )
    return
  const stage = document.querySelector('.video-stage-active, .youtube-stage')
  const to = stage && visibleRect(stage)
  if (!to) return

  // Mask the whole player (including YouTube) at all times. For a native
  // opening only, the loading curtain above the controls can receive the
  // cover until the first frame. No animation is attached to the player.
  const layer = document.createElement('div')
  layer.className = 'cover-transition'
  layer.setAttribute('aria-hidden', 'true')
  // Also keep the toolbar below the picture clear on stacked phones.
  const safe = stage.closest('.cinema-main')?.getBoundingClientRect() ?? to
  if (!safe.width || !safe.height) return
  const { left, top, right, bottom } = safe
  const mask = (y: number) =>
    `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left}px ${y}px, ${right}px ${y}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${y}px)`
  if (!CSS.supports('clip-path', mask(top))) return
  layer.style.setProperty('--player-mask', mask(top))
  const controls = stage.querySelector('.player-controls')
  if (controls && safe.width === to.width)
    layer.style.setProperty(
      '--controls-mask',
      mask(controls.getBoundingClientRect().top),
    )
  Object.assign(canvas.style, {
    left: to.left + 'px',
    top: to.top + 'px',
    width: to.width + 'px',
    height: to.height + 'px',
  })
  layer.append(canvas)
  document.body.append(layer)
  const animation = canvas.animate(
    [
      {
        transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`,
        opacity: 0.9,
      },
      { transform: 'none', opacity: 0 },
    ],
    {
      id: 'cover-to-stage',
      duration: 410,
      easing: 'cubic-bezier(.2,.8,.25,1)',
    },
  )
  const controller = new AbortController()
  function stop() {
    animation.onfinish = animation.oncancel = null
    animation.cancel()
    layer.remove()
    controller.abort()
    unsubscribe()
  }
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
    'resize',
    'visibilitychange',
    'fullscreenchange',
    'play',
  ]) {
    window.addEventListener(event, stop, {
      capture: true,
      passive: true,
      signal: controller.signal,
    })
  }
  window.visualViewport?.addEventListener('resize', stop, {
    signal: controller.signal,
  })
  animation.onfinish = animation.oncancel = stop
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
      (source.series && source.series.startRevision !== media.revision) ||
      document.hidden ||
      document.fullscreenElement ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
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
    // No recommendation ID is broadcast. Never guess which of two identical
    // recommendations to fly. Both can still reflect the actual episode.
    const matches = state.messages.filter(
      m =>
        m.type === 'recommendation' &&
        m.state.status === 'ready' &&
        m.provider.id === source.provider.id &&
        m.state.video.videoId === source.videoId &&
        m.state.video.part.id === source.part.id,
    )
    if (matches.length !== 1) return
    const row = Array.from(
      document.querySelectorAll<HTMLElement>('.chat-message'),
    ).find(el => el.dataset.messageId === matches[0]?.id)
    if (row) project(row, state)
  })
}
