import { canPlay, isMatched, type User } from '@local-party/shared'
import type { AppState } from '@/stores/useAppStore'

type Room = Pick<
  AppState,
  'connected' | 'currentUser' | 'socket' | 'hostId' | 'media'
>

// Socket 重连后还要等入房回执。旧成员列表可以保留，播放状态尚不能确认。
function joined({ connected, socket, currentUser }: Room) {
  return (
    connected &&
    socket?.connected &&
    currentUser &&
    socket.id === currentUser.id
  )
}

export function playableCount(room: Room & Pick<AppState, 'users'>) {
  if (!joined(room) || !room.media.source) return null
  return room.users.filter(user => canPlay(user, room.media)).length
}

export function memberPlayback(user: User, room: Room) {
  const { media, hostId, currentUser } = room
  if (!joined(room)) return user.id === currentUser?.id ? 'offline' : 'unknown'
  if (user.awaitingReceipt) return 'joining'
  const host = user.id === hostId
  const { source, playback } = media
  if (!source) return host ? 'choosing' : 'waitingForSelection'
  if (!isMatched(user, media))
    return source.kind === 'file' ? 'unmatched' : 'unknown'
  if (user.playbackStatus === 'failed') return 'failed'
  if (
    !host &&
    (user.followState === 'offline' ||
      user.followState === 'blocked' ||
      user.followState === 'unsupportedRate')
  )
    return user.followState
  if (!canPlay(user, media))
    return source.kind === 'online' && source.player === 'youtube'
      ? 'firstPlay'
      : 'loading'
  if (playback && playback.revision !== media.revision) return 'unknown'
  if (host) {
    switch (playback?.state) {
      case 'playing':
        return 'playing'
      case 'waiting':
        return 'buffering'
      case 'ended':
        return 'ended'
      case 'paused':
      case undefined:
        // A newly loaded player can acknowledge the initial restore at zero
        // before the host has touched playback.
        if (
          !playback?.sequence ||
          (playback.sequence === 1 &&
            playback.kind === 'restore' &&
            playback.timestamp === 0 &&
            !playback.lastSeek)
        )
          return 'selected'
        return 'roomPaused'
    }
  }
  if (user.followState === 'paused') return 'paused'
  if (playback?.state === 'playing' || playback?.state === 'waiting') {
    const detail = user.followDetail
    if (detail?.kind === 'checking') return 'unknown'
    if (detail?.kind === 'waitingForHost') return 'waitingForHost'
    if (detail?.kind === 'buffering') return 'buffering'
    if (detail?.kind === 'behind' && playback.state === 'playing')
      return 'behind'
  }
  // 房主缓冲时两种播放器也会上报 waiting，不能据此认定每位成员都在缓冲。
  if (user.followState === 'waiting') {
    if (playback?.state === 'ended') return 'ended'
    return playback?.state === 'playing' ? 'buffering' : 'waitingForHost'
  }
  return user.followState === 'following' ? 'following' : 'ready'
}
