import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { downloadSubtitle, uploadSubtitle } from './subtitleTransfer'
import { MAX_SUBTITLE_BYTES, type Subtitle } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { readSubtitle, subtitleFormat } from './subtitle'
import { SubtitleError } from '@local-party/shared/subtitle'
import {
  matchesRoomVideo,
  type PlaybackIdentity,
} from '@/features/player/videoIdentity'

export function useSubtitle(identity: PlaybackIdentity | null) {
  const matches = useAppStore(s => matchesRoomVideo(identity, s.media))
  const info = useAppStore(s => s.media.subtitle)
  const revision = useAppStore(s => s.media.revision)
  const connection = useAppStore(s =>
    s.connected && s.currentUser?.id === s.socket?.id ? s.socket : null,
  )
  const [loaded, setLoaded] = useState<{
    version: string
    track: Subtitle
  } | null>(null)
  // The room snapshot and upload acknowledgement can render in either order.
  // Bind the local text to its acknowledged version before considering a read.
  const upload = useRef<{
    revision: number
    version: ReturnType<typeof uploadSubtitle>
    track: Subtitle
  } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const subtitle =
    matches && info && loaded?.version === info.version ? loaded.track : null
  useEffect(() => {
    if (!matches || !info || !connection || subtitle || failed === info.version)
      return
    const controller = new AbortController()
    const { signal } = controller
    const load = async () => {
      try {
        const local = upload.current
        const track =
          local?.revision === revision &&
          (await local.version.catch(() => null)) === info.version
            ? local.track
            : await downloadSubtitle(connection, revision, info, signal)
        if (!signal.aborted) setLoaded({ version: info.version, track })
      } catch {
        if (!signal.aborted && connection.connected) setFailed(info.version)
      }
    }
    void load()
    return () => controller.abort()
  }, [matches, info, revision, connection, subtitle, failed])
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current++
      upload.current = null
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
          latest.socket === socket &&
          socket.connected &&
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
        const pending = uploadSubtitle(socket, media.revision, track, current)
        upload.current = track
          ? { revision: media.revision, track, version: pending }
          : null
        const version = await pending
        if (!current() || version === undefined) return
        toast.success(
          !file
            ? '已移除字幕'
            : type === 'ass'
              ? 'ASS 对白已发布'
              : '字幕已发布',
          navigator.maxTouchPoints > 0
            ? {
                position: 'top-center',
                style: {
                  marginTop: 'env(safe-area-inset-top)',
                  pointerEvents: 'none',
                },
              }
            : undefined,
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
    subtitle,
    subtitleName: matches ? (info?.name ?? null) : null,
    downloading: matches && !!info && !!connection && !subtitle,
    retrySubtitle: info?.version === failed ? () => setFailed(null) : null,
    handleUploadSubtitle: submit,
  }
}
