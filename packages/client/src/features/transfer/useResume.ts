import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  activeShareFor,
  roomFile,
  type ShareMessage,
} from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { MEMORY_TRANSFER_LIMIT } from './FileReceiver'
import {
  canResume,
  findResume,
  hasResumeData,
  matchesResume,
  onResumeChange,
  supportsResume,
  type ResumeRecord,
  type ResumeScope,
} from './resumeStore'

export function resumeScope(state: AppState): ResumeScope | undefined {
  const { instanceId, media, users, hostId, currentUser } = state
  const sender = users.find(user => user.id === hostId)?.clientId
  const receiver = currentUser?.clientId
  if (!instanceId || !receiver || !sender || sender === receiver) return
  return { instanceId, sender, receiver, revision: media.revision }
}

// A previous card can show local information. Only an active, privately
// received offer can authorize accepting the bytes on another connection.
export function useResume(message: ShareMessage, phase: string) {
  const query = useAppStore(
    useShallow(state => {
      if (
        (phase !== 'invited' && phase !== 'failed') ||
        message.size <= MEMORY_TRANSFER_LIMIT ||
        !state.connected ||
        state.currentUser?.clientId !== message.recipientClientId ||
        state.media.revision !== message.revision ||
        (phase === 'failed' &&
          activeShareFor(state.messages, message.recipientClientId))
      )
        return
      const file = roomFile(state.media)
      const scope = resumeScope(state)
      if (scope && file && file.fileSize === message.size)
        return { ...scope, sha256: file.fileHash, size: file.fileSize }
      return undefined
    }),
  )
  const [record, setRecord] = useState<
    (ResumeRecord & { missing: boolean }) | null
  >()
  useEffect(() => {
    if (!query) return
    let generation = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = async () => {
      const turn = ++generation
      clearTimeout(timer)
      try {
        const current = supportsResume() && (await findResume(query))
        if (turn !== generation) return
        if (
          current &&
          (phase === 'invited' || current.transferId === message.transferId) &&
          matchesResume(current, query, query) &&
          canResume(current)
        ) {
          // A transient read error is not evidence that the bytes are gone.
          const present = await hasResumeData(current).catch(() => true)
          if (turn !== generation) return
          setRecord({ ...current, missing: !present })
          timer = setTimeout(refresh, current.expiresAt - Date.now())
        } else setRecord(null)
      } catch {
        if (turn === generation) setRecord(null)
      }
    }
    const refresh = () => {
      void check()
    }
    const unsubscribe = onResumeChange(refresh)
    document.addEventListener('visibilitychange', refresh)
    refresh()
    return () => {
      generation++
      unsubscribe()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [query, phase, message.transferId])
  if (!query) return null
  if (
    record &&
    (!matchesResume(record, query, query) ||
      !canResume(record) ||
      (phase !== 'invited' && record.transferId !== message.transferId))
  )
    return null
  return record
}
