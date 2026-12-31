import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/stores/useAppStore'
import { memberPlayback } from './memberPlayback'

// 逐人等待，避免一次跳转闪出提示，也不让其他人的状态更新重置计时。
function useSustainedBuffering() {
  const pending = useAppStore(
    useShallow(room =>
      room.users
        .filter(
          user =>
            user.id !== room.currentUser?.id &&
            memberPlayback(user, room) === 'buffering',
        )
        .map(user => bufferKey(room.media.revision, user.id)),
    ),
  )
  const timers = useRef(new Map<string, number>())
  const [confirmed, setConfirmed] = useState<string[]>([])
  useEffect(() => {
    const active = timers.current
    return () => {
      active.forEach(timer => window.clearTimeout(timer))
      active.clear()
    }
  }, [])
  useEffect(() => {
    for (const [key, timer] of timers.current) {
      if (pending.includes(key)) continue
      window.clearTimeout(timer)
      timers.current.delete(key)
      setConfirmed(previous => previous.filter(entry => entry !== key))
    }
    for (const key of pending) {
      if (timers.current.has(key)) continue
      timers.current.set(
        key,
        window.setTimeout(() => {
          setConfirmed(previous => [...previous, key])
        }, 1500),
      )
    }
  }, [pending])
  return confirmed
}

function bufferKey(revision: number, id: string) {
  return revision + '/' + id
}

export function usePlaybackAttention() {
  const confirmed = useSustainedBuffering()
  const users = useAppStore(room => room.users)
  const reasons = useAppStore(
    useShallow(room =>
      room.users.map(user => {
        if (user.id === room.currentUser?.id) return null
        const status = memberPlayback(user, room)
        if (status === 'behind' && room.hostId === room.currentUser?.id)
          return '追赶中'
        if (status === 'blocked') return '待点击'
        if (status === 'failed') return '加载异常'
        if (status === 'unsupportedRate') return '倍速受限'
        if (
          status === 'buffering' &&
          confirmed.includes(bufferKey(room.media.revision, user.id))
        )
          return '缓冲中'
        return null
      }),
    ),
  )
  const affected = users.filter((_, i) => reasons[i])
  const statuses = new Set(reasons.filter(Boolean))
  const reason = statuses.size > 1 ? '需关注' : statuses.values().next().value
  const name = affected[0]?.username
  const prefix =
    users.length === 2 && name && name.length <= 3
      ? name
      : affected.length + ' 人'
  return { label: reason ? prefix + reason : '', affected }
}
