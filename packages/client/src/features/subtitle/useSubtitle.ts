import { useCallback, useEffect, useRef } from 'react'
import toast from 'react-hot-toast'
import { MAX_SUBTITLE_BYTES } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { readSubtitle, subtitleFormat } from './subtitle'
import { SubtitleError } from './SubtitleError'
import {
  matchesRoomVideo,
  type PlaybackIdentity,
} from '@/features/player/videoIdentity'

export function useSubtitle(identity: PlaybackIdentity | null) {
  const matches = useAppStore(s => matchesRoomVideo(identity, s.media))
  const subtitle = useAppStore(s => s.media.subtitle)
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current++
    },
    [identity],
  )

  // Validation, network submission and its feedback all belong to one host
  // connection, one media revision and the latest user action.
  const submit = useCallback(
    async (file: File | null) => {
      const { socket, media, currentUser, hostId, instanceId } =
        useAppStore.getState()
      if (
        !socket?.connected ||
        !currentUser ||
        currentUser.id !== socket.id ||
        currentUser.id !== hostId ||
        !matchesRoomVideo(identity, media)
      ) {
        toast.error('请先完成当前视频的验证')
        return
      }
      const generation = ++request.current
      const current = () => {
        const latest = useAppStore.getState()
        return (
          generation === request.current &&
          latest.instanceId === instanceId &&
          latest.media.revision === media.revision &&
          latest.hostId === hostId &&
          latest.currentUser?.id === hostId &&
          socket.id === hostId
        )
      }
      const type = file && subtitleFormat(file.name)
      if (file && (!type || file.size > MAX_SUBTITLE_BYTES)) {
        toast.error('请选择不超过 500 KB 的 SRT、VTT 或 ASS 字幕')
        return
      }
      try {
        const track =
          file && type
            ? { name: file.name, content: await readSubtitle(file, type) }
            : null
        if (!current()) return
        const reply = await socket.timeout(5000).emitWithAck('sync_subtitle', {
          revision: media.revision,
          subtitle: track,
        })
        if (!current()) return
        if (!reply.success) toast.error(reply.error)
        else
          toast.success(
            !file
              ? '已移除字幕'
              : type === 'ass'
                ? 'ASS 对白已同步'
                : '字幕已同步',
          )
      } catch (error) {
        if (current())
          toast.error(
            error instanceof SubtitleError
              ? error.message
              : file
                ? '无法同步字幕，请检查文件和连接'
                : '无法移除字幕',
          )
      }
    },
    [identity],
  )
  const removeSubtitle = useCallback(() => submit(null), [submit])
  return {
    removeSubtitle,
    subtitle: matches ? subtitle : null,
    handleUploadSubtitle: submit,
  }
}
