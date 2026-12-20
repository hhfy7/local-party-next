import type { ResumeRequest } from './resumeSink'
import { resumeScope } from './useResume'
import { forgetResumes } from './resumeCleanup'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createStore } from 'zustand/vanilla'
import toast from 'react-hot-toast'
import {
  MAX_TRANSFER_BYTES,
  roomFile,
  sameFile,
  MAX_SHARE_RECIPIENTS,
  activeShareFor,
  isMatched,
} from '@local-party/shared'
import { cleanTemporaryTransfers, type ReceivedVideo } from './FileReceiver'
import type {
  ServerToClientEvents,
  TransferFileInfo,
  TransferResult,
  User,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { createRandomId } from '@/utils/randomId'
import { pendingOffer, type TransferOffer } from './transferInbox'
import { TransferSession, type TransferView } from './TransferSession'
import { keepTransferView } from './transferOutcome'
import { needsScreen, TransferWakeLock } from './transferWakeLock'

export const useP2PManager = (
  onFileReceived: (video: ReceivedVideo) => void,
  videoUrl: string | null,
  getGeneration: () => number,
) => {
  const socket = useAppStore(state => state.socket)
  const roomId = useAppStore(state => state.roomId)
  const revision = useAppStore(state => state.media.revision)
  const instanceId = useAppStore(state => state.instanceId)
  const member = useAppStore(state => state.currentUser?.clientId)
  useEffect(() => {
    if (instanceId && member) forgetResumes(instanceId, member, revision)
  }, [instanceId, member, revision])
  const [viewStore] = useState(() =>
    createStore<{ views: TransferView[] }>(() => ({ views: [] })),
  )
  const [screen] = useState(
    () =>
      new TransferWakeLock(wakeLock => {
        viewStore.setState(({ views }) => ({
          views: views.map(view =>
            needsScreen(view) ? { ...view, wakeLock } : view,
          ),
        }))
      }),
  )
  const setView = useCallback(
    (view: TransferView) => {
      const wakeLock = screen.update(view, viewStore.getState().views)
      const terminal = [
        'saved',
        'discarded',
        'completed',
        'cancelled',
        'rejected',
        'failed',
      ].includes(view.phase)
      if (view.phase === 'discarded')
        toast.error('本机未保留影片，可请房主重新分享')
      if (view.phase === 'saved') toast(view.reason ?? '本机已保存')
      if (terminal) {
        const card = useAppStore
          .getState()
          .messages.find(
            item => item.type === 'share' && item.transferId === view.id,
          )
        if (!card && view.direction === 'send' && view.reason)
          toast.error(view.reason)
        if (!keepTransferView(view, card)) {
          viewStore.setState(({ views }) => ({
            views: views.filter(item => item.id !== view.id),
          }))
          return
        }
      }
      viewStore.setState(({ views }) => ({
        views: [
          ...views.filter(item => item.id !== view.id),
          wakeLock ? { ...view, wakeLock } : view,
        ],
      }))
    },
    [viewStore, screen],
  )
  useEffect(() => {
    void cleanTemporaryTransfers()
    return () => screen.dispose()
  }, [screen])
  const active = useRef(new Map<string, TransferSession>())
  const receivedCallback = useRef(onFileReceived)
  const previous = useRef({ videoUrl, revision })
  useEffect(() => {
    if (
      previous.current.videoUrl !== videoUrl ||
      previous.current.revision !== revision
    ) {
      const changedRevision = previous.current.revision !== revision
      previous.current = { videoUrl, revision }
      for (const transfer of active.current.values()) {
        // A new invitation can arrive before React flushes the media change.
        if (changedRevision && transfer.view.revision === revision) continue
        transfer.requestEnd({ status: 'cancelled' })
        transfer.settle({ status: 'cancelled' })
      }
    }
  }, [videoUrl, revision])
  useEffect(() => {
    receivedCallback.current = onFileReceived
  }, [onFileReceived])

  useEffect(() => {
    if (!socket || !roomId) return
    const sessions = active.current
    let mounted = true
    let claimed: TransferOffer | null = null
    const claimOffer = () => {
      const state = useAppStore.getState()
      const pending = pendingOffer(state)
      if (
        !pending ||
        pending === claimed ||
        sessions.size ||
        state.roomId !== roomId
      )
        return
      claimed = pending
      const { id, file, revision } = pending
      const sourceGeneration = getGeneration()
      let requestId = state.requestId
      let receiverId = pending.receiverId
      const next: TransferView = {
        id,
        file,
        revision,
        direction: 'receive',
        phase: 'invited',
        bytes: 0,
      }
      const session = new TransferSession(
        socket,
        next,
        null,
        setView,
        video => {
          const latest = useAppStore.getState()
          if (
            mounted &&
            latest.instanceId === state.instanceId &&
            latest.requestId === requestId &&
            getGeneration() === sourceGeneration &&
            latest.roomId === roomId &&
            latest.currentUser?.id === receiverId &&
            socket.connected &&
            socket.id === receiverId &&
            latest.media.revision === revision &&
            sameFile(video.identity, roomFile(latest.media))
          ) {
            receivedCallback.current(video)
            return true
          }
          return false
        },
        () => {
          sessions.delete(id)
          if (mounted) claimOffer()
        },
        () => {
          const latest = useAppStore.getState()
          if (
            !mounted ||
            latest.instanceId !== state.instanceId ||
            !latest.currentUser ||
            latest.currentUser.clientId !== state.currentUser?.clientId ||
            latest.currentUser.id !== socket.id ||
            latest.media.revision !== revision ||
            getGeneration() !== sourceGeneration
          )
            return false
          requestId = latest.requestId
          receiverId = latest.currentUser.id
          return true
        },
        resumeScope(state),
      )
      sessions.set(id, session)
      setView(next)
      session.waitForAcceptance()
    }
    const queued: ServerToClientEvents['transfer_queued'] = id =>
      sessions.get(id)?.queue()
    const accepted: ServerToClientEvents['transfer_accepted'] = id => {
      const session = sessions.get(id)
      if (session?.view.direction === 'receive') session.startReceiving()
      else void session?.startSending()
    }
    const description: ServerToClientEvents['transfer_description'] = (
      id,
      value,
    ) => {
      void sessions.get(id)?.applyDescription(value)
    }
    const candidate: ServerToClientEvents['ice_candidate'] = (id, value) => {
      void sessions.get(id)?.addCandidate(value)
    }
    const ended: ServerToClientEvents['transfer_ended'] = (
      id,
      result,
      receipt,
    ) => sessions.get(id)?.settle(result, receipt)
    const restart: ServerToClientEvents['ice_restart_requested'] = (
      id,
      round,
    ) => sessions.get(id)?.restartIce(round)
    const interrupted: ServerToClientEvents['transfer_interrupted'] = id =>
      sessions.get(id)?.interruptRoom(false)
    const rejoined: ServerToClientEvents['transfer_rejoined'] = (
      id,
      peerId,
    ) => {
      const session = sessions.get(id)
      if (session && !session.awaitingLocalCommit)
        return session.rejoinRoom(peerId)
      // The file channel may have closed while signaling was offline. Keep
      // an explicit cancellation distinct from losing the original stream.
      const view = viewStore.getState().views.find(item => item.id === id)
      socket.emit(
        'end_transfer',
        id,
        view?.phase === 'cancelled'
          ? { status: 'cancelled' }
          : {
              status: 'failed',
              failure: 'disconnected',
              reason: '原传输已中断，请重新分享',
              ...(session?.awaitingLocalCommit
                ? { step: 'confirming' as const }
                : view?.bytes && { step: 'transferring' as const }),
            },
      )
    }
    const disconnected = () => {
      for (const session of sessions.values()) session.interruptRoom(true)
    }
    // Initial claim waits for React's mount cleanup, e.g. Strict Mode replay.
    queueMicrotask(() => {
      if (mounted) claimOffer()
    })
    const unsubscribe = useAppStore.subscribe((state, previous) => {
      if (
        state.transferOffer !== previous.transferOffer ||
        state.messages !== previous.messages
      )
        claimOffer()
      if (state.messages === previous.messages) return
      const { views } = viewStore.getState()
      const keep = views.filter(
        view =>
          sessions.has(view.id) ||
          keepTransferView(
            view,
            state.messages.find(
              item => item.type === 'share' && item.transferId === view.id,
            ),
          ),
      )
      if (keep.length !== views.length) viewStore.setState({ views: keep })
    })
    socket.on('transfer_queued', queued)
    socket.on('transfer_accepted', accepted)
    socket.on('transfer_description', description)
    socket.on('ice_candidate', candidate)
    socket.on('ice_restart_requested', restart)
    socket.on('transfer_interrupted', interrupted)
    socket.on('transfer_rejoined', rejoined)
    socket.on('transfer_ended', ended)
    socket.on('disconnect', disconnected)
    return () => {
      mounted = false
      unsubscribe()
      socket.off('transfer_queued', queued)
      socket.off('transfer_accepted', accepted)
      socket.off('transfer_description', description)
      socket.off('ice_candidate', candidate)
      socket.off('ice_restart_requested', restart)
      socket.off('transfer_interrupted', interrupted)
      socket.off('transfer_rejoined', rejoined)
      socket.off('transfer_ended', ended)
      socket.off('disconnect', disconnected)
      // Explicit exit resets the room first. On browser Back the room page
      // unmounts before LandingPage performs its recoverable departure.
      const result: TransferResult =
        useAppStore.getState().roomId === roomId
          ? {
              status: 'failed',
              failure: 'disconnected',
              reason: '原传输已中断，请重新分享',
            }
          : { status: 'cancelled' }
      for (const session of sessions.values()) {
        session.requestEnd(result)
        session.settle(result)
      }
    }
  }, [socket, roomId, setView, getGeneration, viewStore])

  const shareFile = useCallback(
    (share: File | null, recipients: string[] | User) => {
      if (!share?.size || share.size > MAX_TRANSFER_BYTES)
        return void toast.error('请选择不超过 8 GiB 的非空视频文件')
      const { currentUser, hostId, users, media, messages } =
        useAppStore.getState()
      if (!socket?.connected || currentUser?.id !== socket.id || !currentUser)
        return void toast.error('房间尚未连接')
      if (currentUser.id !== hostId)
        return void toast.error('只有房主可以分享视频')
      const published = roomFile(media)
      if (
        media.revision !== revision ||
        !published ||
        published.fileSize !== share.size
      )
        return void toast.error('请先完成视频验证')
      const quick = Array.isArray(recipients) ? null : recipients
      const targets = Array.isArray(recipients) ? recipients : [recipients.id]
      if (!targets.length || targets.length > MAX_SHARE_RECIPIENTS)
        return void toast.error('每次请选择一至两位接收成员')
      const file: TransferFileInfo = {
        name: published.fileName,
        size: share.size,
        type: share.type,
        sha256: published.fileHash,
      }
      const peers = users.filter(
        user =>
          user.id !== hostId &&
          targets.includes(user.id) &&
          !user.awaitingReceipt &&
          !isMatched(user, media) &&
          !activeShareFor(messages, user.clientId) &&
          (!quick ||
            (users.length === 2 &&
              user.clientId === quick.clientId &&
              user.username === quick.username)) &&
          ![...active.current.values()].some(
            session => session.view.peerId === user.id,
          ),
      )
      if (peers.length !== targets.length)
        return void toast.error('可分享成员已变化，请重新选择')
      const batch = peers.map(peer => {
        const next: TransferView = {
          id: createRandomId(),
          file,
          peerId: peer.id,
          revision: media.revision,
          direction: 'send',
          phase: 'waiting',
          bytes: 0,
        }
        const transfer = new TransferSession(
          socket,
          next,
          share,
          setView,
          () => false,
          () => active.current.delete(next.id),
        )
        active.current.set(next.id, transfer)
        setView(next)
        transfer.waitForAcceptance()
        return {
          id: next.id,
          receiverId: peer.id,
          ...(quick && {
            quick: { clientId: quick.clientId, username: quick.username },
          }),
        }
      })
      socket.emit('send_transfer_offer', file, media.revision, batch, reply => {
        if (reply.success || !batch.some(({ id }) => active.current.has(id)))
          return
        for (const { id } of batch)
          active.current.get(id)?.settle({ status: 'cancelled' })
        toast.error(reply.error)
      })
    },
    [socket, setView, revision],
  )
  return useMemo(
    () => ({
      viewStore,
      actions: {
        shareFile,
        acceptTransfer: (
          id: string,
          chooseDestination = false,
          decision?: ResumeRequest['decision'],
        ) => active.current.get(id)?.accept(chooseDestination, decision),
        rejectTransfer: (id: string) =>
          active.current.get(id)?.requestEnd({ status: 'rejected' }),
        cancelTransfer: (id: string) =>
          active.current.get(id)?.requestEnd({ status: 'cancelled' }),
        hasActive: () => active.current.size > 0,
      },
    }),
    [viewStore, shareFile],
  )
}
