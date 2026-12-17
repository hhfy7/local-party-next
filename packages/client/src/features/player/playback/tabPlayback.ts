import type { AppState } from '@/stores/useAppStore'

const key = 'lp_tab_playback'

// A single anonymous seat in this screening. A socket id changes on every
// reload, and a room number can refer to a completely different screening.
function playbackScope({
  instanceId,
  alias,
  currentUser,
  hostId,
  media,
}: AppState) {
  if (
    !instanceId ||
    !alias ||
    !currentUser ||
    !media.source ||
    (media.source.kind === 'online' && media.source.player !== 'native')
  )
    return null
  const role = currentUser.id === hostId ? 'host' : 'member'
  return [instanceId, alias, role, media.revision].join(':')
}

export function clearTabPlayback() {
  try {
    sessionStorage.removeItem(key)
  } catch {
    // A browser may deny storage even when reading the property.
  }
}

export function reconcileTabPlayback(state: AppState) {
  const scope = playbackScope(state)
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return
    const saved = JSON.parse(raw)
    if (
      scope &&
      saved?.scope === scope &&
      typeof saved.muted === 'boolean' &&
      typeof saved.paused === 'boolean'
    )
      return { muted: saved.muted, paused: saved.paused }
  } catch {
    // Invalid or inaccessible records cannot establish a pause.
  }
  clearTabPlayback()
  return undefined
}

export function saveTabPlayback(
  state: AppState,
  muted: boolean,
  paused: boolean,
) {
  const scope = playbackScope(state)
  if (!scope) return
  if (!muted && !paused) return clearTabPlayback()
  try {
    sessionStorage.setItem(key, JSON.stringify({ scope, muted, paused }))
  } catch {
    // Keep the live player's choices even if a reload cannot recover them.
    clearTabPlayback()
  }
}
