import { useCallback, useEffect, useRef } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import { srtToVtt, validateSubtitle } from '@/features/subtitle/subtitle'
import { matchesRoomVideo } from '@/features/player/videoIdentity'
import type { FileIdentity } from '@local-party/shared'
import toast from 'react-hot-toast'

export function useSubtitle(identity: FileIdentity | null) {
  const roomFile = useAppStore(s => s.media.file)
  const subtitle = useAppStore(s => s.media.subtitle)
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current++
    },
    [identity],
  )

  const handleUploadSubtitle = useCallback(
    async (file: File) => {
      const { socket, media, currentUser, hostId, roomId } =
        useAppStore.getState()
      if (
        !socket?.connected ||
        currentUser?.id !== hostId ||
        !matchesRoomVideo(identity, media.file)
      ) {
        toast.error('请先完成当前视频的验证')
        return
      }
      const type = file.name.toLowerCase().match(/\.(srt|vtt)$/)?.[1]
      if (!type || file.size > 500_000) {
        toast.error('请选择不超过 500 KB 的 SRT 或 VTT 字幕')
        return
      }
      const generation = ++request.current
      try {
        const text = new TextDecoder('utf-8', { fatal: true })
          .decode(await file.arrayBuffer())
          .replace(/^\uFEFF/, '')
          .replace(/\r\n/g, '\n')
        const content = type === 'srt' ? srtToVtt(text) : text
        await validateSubtitle(content)
        const latest = useAppStore.getState()
        if (
          generation !== request.current ||
          latest.roomId !== roomId ||
          latest.media.revision !== media.revision ||
          latest.currentUser?.id !== latest.hostId
        )
          return
        if (
          !content.startsWith('WEBVTT') ||
          !/\d{2}:\d{2}[.:]\d{3}\s+-->\s+/.test(content)
        )
          throw new Error('Invalid subtitle')
        const reply = await socket.timeout(5000).emitWithAck('sync_subtitle', {
          revision: media.revision,
          subtitle: { name: file.name, content },
        })
        if (generation === request.current) {
          if (reply.success) toast.success('字幕已同步')
          else toast.error(reply.error || '字幕同步失败')
        }
      } catch {
        if (generation === request.current)
          toast.error('无法同步字幕，请检查文件和连接')
      }
    },
    [identity],
  )
  const removeSubtitle = useCallback(async () => {
    const { socket, media } = useAppStore.getState()
    if (!socket?.connected) return
    request.current++
    try {
      const reply = await socket.timeout(5000).emitWithAck('sync_subtitle', {
        revision: media.revision,
        subtitle: null,
      })
      if (!reply.success) throw new Error(reply.error)
      toast.success('已移除字幕')
    } catch {
      toast.error('无法移除字幕')
    }
  }, [])
  return {
    removeSubtitle,
    subtitle: matchesRoomVideo(identity, roomFile) ? subtitle : null,
    handleUploadSubtitle,
  }
}
