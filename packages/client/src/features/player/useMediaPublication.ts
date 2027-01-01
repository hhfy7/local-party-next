import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ROOM_REQUEST_TIMEOUT,
  roomFile,
  sameFile,
  type FileIdentity,
} from '@local-party/shared'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { canPublish, publicationIntent, type Publication } from './localMedia'
import { selectVideo } from './onlineSelection'
import { readVideoIdentity } from './videoIdentity'
import { verifyVideoFrame } from './verifyVideoFrame'

type Intent = NonNullable<Publication>
interface Candidate {
  file: File
  handle: FileSystemFileHandle | undefined
}
type Attempt = { intent: Intent } & (
  | { stage: 'online' }
  | { stage: 'retry'; candidate: Candidate; identity: FileIdentity }
  | { stage: 'checking'; candidate: Candidate; controller: AbortController }
  | {
      stage: 'sending' | 'unknown' | 'checkingRoom'
      candidate?: Candidate
      identity: FileIdentity
    }
)

// The first film is already mounted. A replacement stays private until the
// room confirms its identity, even if the acknowledgement never arrives.
export function useMediaPublication(
  accept: (
    candidate: Candidate,
    intent: Publication,
    identity: FileIdentity,
  ) => void,
  interruptPreview: () => void,
) {
  const active = useRef<Attempt | null>(null)
  const [verifiedBytes, setVerifiedBytes] = useState(0)
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const update = useCallback((next: Attempt | null) => {
    if (active.current?.stage === 'checking') active.current.controller.abort()
    active.current = next
    setAttempt(next)
  }, [])

  useEffect(() => {
    const stop = useAppStore.subscribe(state => {
      const current = active.current
      if (!current) return
      const { intent } = current
      if (current.stage === 'checking' || current.stage === 'online') {
        if (!canPublish(intent, state)) update(null)
        return
      }
      if (
        state.instanceId !== intent.instanceId ||
        state.currentUser?.clientId !== intent.clientId
      )
        return update(null)
      // The transport connects before the new membership snapshot arrives.
      if (
        !state.connected ||
        !state.socket?.connected ||
        state.socket.id !== state.currentUser.id
      ) {
        if (current.stage === 'sending' || current.stage === 'checkingRoom')
          update({ ...current, stage: 'unknown' })
        return
      }
      const { candidate } = current
      if (state.currentUser.awaitingReceipt) return
      const host = publicationIntent(state)
      if (sameFile(roomFile(state.media), current.identity)) {
        update(null)
        // A successor may have kept this film. Match the copy without
        // giving the returning member permission to publish it again.
        if (candidate && current.stage !== 'retry')
          accept(candidate, host ? intent : null, current.identity)
        return
      }
      if (!host || host.revision !== intent.revision) return update(null)
      if (host.requestId === intent.requestId) return
      // The mounted first preview has its own retry control after rejoin.
      if (!candidate) return update(null)
      if (current.stage !== 'retry')
        update({ ...current, stage: 'retry', candidate })
    })
    return () => {
      stop()
      if (active.current?.stage === 'checking')
        active.current.controller.abort()
      active.current = null
    }
  }, [accept, update])

  const busy = useCallback(() => !!active.current, [])

  // Link resolution and file decoding can finish in either order. Claim the
  // same slot at the actual send, even for an already-open picker.
  const selectOnline = useCallback<typeof selectVideo>(
    async (intent, choice) => {
      if (busy())
        return { success: false, code: 'busy', error: '请等房间确认上一部影片' }
      const sending: Attempt = { stage: 'online', intent }
      update(sending)
      // An explicit online selection supersedes the first preview, even if
      // decoding finishes after the server has already refused the link.
      if (!useAppStore.getState().media.source) interruptPreview()
      try {
        return await selectVideo(intent, choice)
      } finally {
        if (active.current === sending) update(null)
      }
    },
    [busy, interruptPreview, update],
  )

  const publish = useCallback(
    (intent: Intent, identity: FileIdentity, candidate?: Candidate) => {
      const state = useAppStore.getState()
      if (active.current || !state.socket || !canPublish(intent, state)) return
      const sent: Attempt = {
        stage: 'sending',
        intent,
        identity,
        ...(candidate && { candidate }),
      }
      update(sent)
      state.socket.timeout(ROOM_REQUEST_TIMEOUT).emit(
        'publish_file',
        {
          requestId: intent.requestId,
          revision: intent.revision,
          file: identity,
        },
        (error, reply) => {
          if (active.current !== sent) return
          // The server broadcasts before acknowledging. Without that snapshot
          // even a positive reply is insufficient to install a new player.
          if (error || reply.success)
            return update({ ...sent, stage: 'unknown' })
          toast.error(reply.error)
          update(
            reply.code === 'invalid_media'
              ? { ...sent, stage: 'unknown' }
              : null,
          )
        },
      )
    },
    [update],
  )

  const replace = useCallback(
    async (
      candidate: Candidate,
      intent: Intent,
      mounted: FileIdentity | null,
    ): Promise<'same' | void> => {
      if (active.current) return
      const controller = new AbortController()
      const checking: Attempt = {
        stage: 'checking',
        candidate,
        controller,
        intent,
      }
      setVerifiedBytes(0)
      update(checking)
      try {
        const identity = await readVideoIdentity(
          candidate.file,
          controller.signal,
          bytes => {
            if (active.current === checking) setVerifiedBytes(bytes)
          },
        )
        if (active.current !== checking) return
        if (sameFile(identity, roomFile(useAppStore.getState().media))) {
          update(null)
          if (!sameFile(identity, mounted)) accept(candidate, intent, identity)
          toast.success('已是房间当前影片')
          return 'same'
        }
        await verifyVideoFrame(candidate.file, controller.signal)
        if (active.current !== checking) return
        update(null)
        publish(intent, identity, candidate)
      } catch {
        if (active.current !== checking) return
        update(null)
        toast.error('新影片无法播放，已保留原片')
      }
    },
    [accept, publish, update],
  )

  const dismiss = () => {
    if (
      attempt &&
      active.current === attempt &&
      (attempt.stage === 'checking' || attempt.stage === 'retry')
    ) {
      update(null)
      return true
    }
    return false
  }
  const checkRoom = () => {
    if (attempt?.stage !== 'unknown' || active.current !== attempt) return
    const state = useAppStore.getState()
    if (!state.socket || !canPublish(attempt.intent, state)) return
    const checking = { ...attempt, stage: 'checkingRoom' } as const
    update(checking)
    state.socket
      .timeout(ROOM_REQUEST_TIMEOUT)
      .emit('request_media', attempt.intent.requestId, (error, reply) => {
        if (active.current !== checking) return
        if (
          error ||
          (reply.success &&
            reply.revision !== useAppStore.getState().media.revision)
        ) {
          toast.error('未能核对房间影片，请稍后再试')
          return update(attempt)
        }
        if (!reply.success) {
          toast.error(reply.error)
          return update(null)
        }
        // A matching broadcast already completed the attempt. Only the original
        // revision can still be pending when this acknowledgement arrives.
        if (attempt.candidate)
          return update({
            ...attempt,
            stage: 'retry',
            candidate: attempt.candidate,
          })
        update(null)
        interruptPreview()
      })
  }
  return {
    attempt: attempt?.stage === 'online' ? null : attempt,
    onlineSelection: { selectVideo: selectOnline, publishing: !!attempt },
    replace,
    publish,
    busy,
    dismiss,
    checkRoom,
    verifiedBytes,
  }
}
