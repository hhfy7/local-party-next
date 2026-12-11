import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createStore } from 'zustand/vanilla'
import toast from 'react-hot-toast'
import {
  MAX_TRANSFER_BYTES,
  MAX_SHARE_RECIPIENTS,
  isActiveShare,
} from '@local-party/shared'
import { cleanTemporaryTransfers, type ReceivedVideo } from './FileReceiver'
import type {
  ServerToClientEvents,
  TransferFileInfo,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { createRandomId } from '@/utils/randomId'
import { TransferSession, type TransferView } from './TransferSession'

export const useP2PManager = (
  onFileReceived: (video: ReceivedVideo) => void,
  videoUrl: string | null,
  getGeneration: () => number,
) => {
  const socket = useAppStore(state => state.socket)
  const roomId = useAppStore(state => state.roomId)
  const revision = useAppStore(state => state.media.revision)
  const [viewStore] = useState(() =>
    createStore<{ views: TransferView[] }>(() => ({ views: [] })),
  )
  const setView = useCallback(
    (view: TransferView) => {
      // The room history owns confirmed results. Only peers keep byte counters.
      const terminal = [
        'completed',
        'cancelled',
        'rejected',
        'failed',
      ].includes(view.phase)
      if (terminal) {
        const card = useAppStore
          .getState()
          .messages.find(
            item => item.type === 'share' && item.transferId === view.id,
          )
        if (!card && view.direction === 'send' && view.reason)
          toast.error(view.reason)
        if (!card || !isActiveShare(card)) {
          viewStore.setState(({ views }) => ({
            views: views.filter(item => item.id !== view.id),
          }))
          return
        }
      }
      viewStore.setState(({ views }) => ({
        views: [...views.filter(item => item.id !== view.id), view],
      }))
    },
    [viewStore],
  )
  useEffect(() => {
    void cleanTemporaryTransfers()
  }, [])
  const active = useRef(new Map<string, TransferSession>())
  const receivedCallback = useRef(onFileReceived)
  const previous = useRef({ videoUrl, revision })
  useEffect(() => {
    if (
      previous.current.videoUrl !== videoUrl ||
      previous.current.revision !== revision
    ) {
      previous.current = { videoUrl, revision }
      for (const transfer of active.current.values()) {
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
    const offer: ServerToClientEvents['receive_transfer_offer'] = (
      id,
      file,
      revision,
    ) => {
      if (sessions.size || revision !== useAppStore.getState().media.revision) {
        socket.emit('end_transfer', id, { status: 'rejected' })
        return
      }
      const sourceGeneration = getGeneration()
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
          const state = useAppStore.getState()
          if (
            getGeneration() === sourceGeneration &&
            state.roomId === roomId &&
            state.media.revision === revision &&
            state.media.file?.fileHash === video.identity.fileHash &&
            state.media.file.fileSize === video.identity.fileSize
          )
            receivedCallback.current(video)
          else void video.release()
        },
        () => sessions.delete(id),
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
    const ended: ServerToClientEvents['transfer_ended'] = (id, result) =>
      sessions.get(id)?.settle(result)
    const disconnected = () => {
      for (const session of sessions.values())
        session.settle({
          status: 'failed',
          reason: '房间连接已断开，请重新分享',
        })
    }
    const unsubscribe = useAppStore.subscribe((state, previous) => {
      if (state.messages === previous.messages) return
      const { views } = viewStore.getState()
      const keep = views.filter(
        view =>
          sessions.has(view.id) ||
          state.messages.some(
            item =>
              item.type === 'share' &&
              item.transferId === view.id &&
              isActiveShare(item),
          ),
      )
      if (keep.length !== views.length) viewStore.setState({ views: keep })
    })
    socket.on('receive_transfer_offer', offer)
    socket.on('transfer_queued', queued)
    socket.on('transfer_accepted', accepted)
    socket.on('transfer_description', description)
    socket.on('ice_candidate', candidate)
    socket.on('transfer_ended', ended)
    socket.on('disconnect', disconnected)
    return () => {
      unsubscribe()
      socket.off('receive_transfer_offer', offer)
      socket.off('transfer_queued', queued)
      socket.off('transfer_accepted', accepted)
      socket.off('transfer_description', description)
      socket.off('ice_candidate', candidate)
      socket.off('transfer_ended', ended)
      socket.off('disconnect', disconnected)
      for (const session of sessions.values()) {
        session.requestEnd({ status: 'cancelled' })
        session.settle({ status: 'cancelled' })
      }
    }
  }, [socket, roomId, setView, getGeneration, viewStore])

  const shareFile = useCallback(
    (share: File | null, targets: string[]) => {
      if (!share?.size || share.size > MAX_TRANSFER_BYTES)
        return toast.error('请选择不超过 8 GiB 的非空视频文件')
      const { currentUser, hostId, users, media } = useAppStore.getState()
      if (!socket?.connected || !currentUser) return toast.error('房间尚未连接')
      if (currentUser.id !== hostId) return toast.error('只有房主可以分享视频')
      if (!media.file || media.file.fileSize !== share.size)
        return toast.error('请先完成视频验证')
      if (!targets.length || targets.length > MAX_SHARE_RECIPIENTS)
        return toast.error('每次请选择一至两位接收成员')
      const file: TransferFileInfo = {
        name: share.name,
        size: share.size,
        type: share.type,
        sha256: media.file.fileHash,
      }
      const peers = users.filter(
        user =>
          user.id !== hostId &&
          targets.includes(user.id) &&
          (user.fileHash !== file.sha256 || user.fileSize !== file.size) &&
          ![...active.current.values()].some(
            session => session.view.peerId === user.id,
          ),
      )
      if (peers.length !== targets.length)
        return toast.error('可分享成员已变化，请重新选择')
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
          video => receivedCallback.current(video),
          () => active.current.delete(next.id),
        )
        active.current.set(next.id, transfer)
        setView(next)
        transfer.waitForAcceptance()
        return { id: next.id, receiverId: peer.id }
      })
      socket.emit('send_transfer_offer', file, media.revision, batch, reply => {
        if (reply.success) return
        for (const { id } of batch)
          active.current.get(id)?.settle({ status: 'cancelled' })
        toast.error(reply.error)
      })
    },
    [socket, setView],
  )
  return useMemo(
    () => ({
      viewStore,
      actions: {
        shareFile,
        acceptTransfer: (id: string, chooseDestination = false) =>
          active.current.get(id)?.accept(chooseDestination),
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
