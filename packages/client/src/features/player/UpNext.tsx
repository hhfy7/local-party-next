import { useEffect, useState } from 'react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/CinemaUI'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'
import { canPublish, publicationIntent } from './localMedia'
import { identifyVideo, selectVideo } from './onlineSelection'
import { describeMovie, movieLink, type useUpNext } from './useUpNext'
import type { useFileHandler } from './useFileHandler'

interface Props {
  queue: ReturnType<typeof useUpNext>
  openFile: ReturnType<typeof useFileHandler>['openQueuedFile']
  disabled: boolean
}

export function UpNext({ queue, openFile, disabled }: Props) {
  const [mode, setMode] = useState<'manual' | 'ended' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const next = queue.items[0]

  useEffect(
    () =>
      useAppStore.subscribe((state, prev) => {
        if (
          state.media.revision !== prev.media.revision ||
          state.hostId !== prev.hostId ||
          !state.connected
        ) {
          setMode(null)
          return
        }
        const ended = state.media.playback?.state === 'ended'
        if (ended === (prev.media.playback?.state === 'ended')) return
        if (!ended) setMode(old => (old === 'ended' ? null : old))
        else if (
          !(
            state.media.source?.kind === 'online' &&
            state.media.source.series?.nextTitle
          ) &&
          !disabled &&
          !document.querySelector('dialog[open],:popover-open')
        ) {
          setError('')
          setMode('ended')
        }
      }),
    [disabled],
  )

  async function play() {
    const state = useAppStore.getState()
    const intent = publicationIntent(state)
    const { socket } = state
    if (!next || busy || !intent || !socket) return
    setBusy(true)
    setError('')
    try {
      if (next.kind === 'file') {
        // A file selected some time ago may have moved or changed. Check
        // accessibility before withdrawing the current room video.
        await next.file.slice(0, 1).arrayBuffer()
        if (!canPublish(intent, useAppStore.getState())) return
        setMode(null)
        void openFile(next.file, next.handle, intent)
        return
      }
      const result = await identifyVideo(socket, movieLink(next))
      if (!canPublish(intent, useAppStore.getState())) return
      if (!result.success) return setError(result.error)
      const { candidate } = result
      if (!candidate.parts.some(p => p.id === next.part.id))
        return setError('这个分集已不可用，请重新选片')
      const selected = await selectVideo(
        socket,
        candidate.candidateId,
        next.part.id,
        intent.revision,
      )
      if (!selected.success) return setError(selected.error)
      queue.remove(next)
      setMode(null)
    } catch {
      setError(
        next.kind === 'file'
          ? '无法读取原文件，请重新选片'
          : '无法确认选片，请检查房间连接',
      )
    } finally {
      setBusy(false)
    }
  }

  if (!next) return null
  return (
    <>
      <button
        className="media-tool queue-tool"
        aria-haspopup="dialog"
        disabled={disabled || busy}
        onClick={() => {
          setMode('manual')
          setError('')
        }}
      >
        待播 {queue.items.length}
      </button>
      {mode && (
        <Dialog
          sheet
          title={mode === 'ended' ? '这部看完了，接着看？' : '待播列表'}
          onCancel={() => {
            if (!busy) setMode(null)
          }}
        >
          <ol className="divide-line max-h-[42dvh] divide-y overflow-y-auto">
            {queue.items.map((item, index) => {
              const { title, detail } = describeMovie(item)
              return (
                <li key={index} className="flex items-center gap-2 py-3">
                  <ControlIcon
                    name={item.kind === 'file' ? 'folder' : 'link'}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium break-all">{title}</p>
                    <p className="text-muted mt-1 text-xs break-all">
                      {index === 0 && (
                        <strong className="text-ready">下一部 · </strong>
                      )}
                      {detail}
                    </p>
                  </div>
                  {index > 0 && (
                    <button
                      className="text-action text-ready min-h-11 min-w-11 text-sm"
                      disabled={busy}
                      aria-label={'置顶 ' + title}
                      onClick={() => {
                        setError('')
                        queue.first(item)
                      }}
                    >
                      置顶
                    </button>
                  )}
                  <button
                    className="icon-action grid size-11 shrink-0 place-items-center"
                    aria-label={'移除 ' + title}
                    disabled={busy}
                    onClick={() => {
                      setError('')
                      queue.remove(item)
                    }}
                  >
                    <ControlIcon name="close" />
                  </button>
                </li>
              )
            })}
          </ol>
          <p className="text-muted mt-2 text-sm">
            换片后全房从头暂停，清除原字幕并结束当前分享。
            {next.kind === 'file' && '验证后成员可见文件信息，传片需另行分享。'}
          </p>
          {error && (
            <p role="alert" className="text-danger mt-2 text-sm">
              {error}
            </p>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button disabled={busy} onClick={() => setMode(null)}>
              {mode === 'ended' ? '稍后再说' : '关闭'}
            </Button>
            <Button
              variant="primary"
              disabled={!connected || busy}
              onClick={play}
            >
              {busy ? '正在确认…' : '确认换片'}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  )
}
