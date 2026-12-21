import { isExternalSite } from '@local-party/shared/videoLinks'
import { OverlayPresence } from '@/components/ui/OverlayPresence'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/CinemaUI'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { prepareCoverTransition } from '@/features/chat/coverTransition'
import { useAppStore } from '@/stores/useAppStore'
import { allowChatCovers } from '@/utils/storage'
import { canPublish, publicationIntent } from './localMedia'
import { OnlineSelection, selectFromLink } from './onlineSelection'
import {
  describeMovie,
  movieLink,
  type QueueEntry,
  type useUpNext,
} from './useUpNext'
import type { useFileHandler } from './useFileHandler'
import { VideoCover } from './VideoCover'
import './up-next.css'

interface Props {
  queue: ReturnType<typeof useUpNext>
  openFile: ReturnType<typeof useFileHandler>['openQueuedFile']
  disabled: boolean
}

function otherTaskOpen() {
  return (
    document.activeElement?.matches(
      'input:not([type="range"]),textarea,[contenteditable="true"]',
    ) ||
    document.querySelector(
      'dialog[open],:popover-open,[data-source-picker],.recommendation[data-selecting],.member-card form,.transfer-confirm',
    )
  )
}

export function UpNext({ queue, openFile, disabled }: Props) {
  const [mode, setMode] = useState<'manual' | 'ended' | null>(null)
  const next = queue.items[0]

  useEffect(
    () =>
      useAppStore.subscribe((state, prev) => {
        if (
          state.media.revision !== prev.media.revision ||
          state.hostId !== prev.hostId ||
          state.requestId !== prev.requestId ||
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
          !otherTaskOpen()
        )
          setMode('ended')
      }),
    [disabled],
  )

  if (mode && disabled) setMode(null)
  if (!next) return null
  const count = queue.items.length
  const { title, detail } = describeMovie(next)
  return (
    <>
      <button
        ref={queue.trigger}
        className="media-tool queue-tool"
        aria-haspopup="dialog"
        aria-expanded={!!mode}
        aria-label={'待播 ' + count}
        aria-live="polite"
        aria-atomic="true"
        aria-description={'下一部 · ' + title + ' · ' + detail}
        title={'下一部 · ' + title}
        disabled={disabled}
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true })
          setMode('manual')
        }}
      >
        <ControlIcon name="playlist" />
        待播 <b>{count}</b>
      </button>
      <OverlayPresence>
        {mode && !disabled && (
          <QueuePanel
            queue={queue}
            openFile={openFile}
            next={next}
            ended={mode === 'ended'}
            close={() => setMode(null)}
          />
        )}
      </OverlayPresence>
    </>
  )
}

// Keep focus and motion tied to the same row when a previous move is interrupted.
function useQueueEdits(queue: Props['queue'], onEdit: () => void) {
  const [notice, setNotice] = useState('')
  const list = useRef<HTMLOListElement>(null)
  const change = useRef<{
    focus: HTMLElement
    from: Map<Element, number>
  } | null>(null)
  const fallback = useRef<HTMLElement | null>(null)

  // The toolbar button itself disappears when the last item is removed.
  useEffect(
    () => () => {
      if (document.activeElement === document.body) fallback.current?.focus()
    },
    [],
  )

  useLayoutEffect(() => {
    const edit = change.current
    const node = list.current
    if (!edit || !node) return
    change.current = null
    const { focus, from } = edit
    focus.focus({ preventScroll: true })
    const top = focus.offsetTop
    const bottom = top + focus.offsetHeight
    if (top < node.scrollTop || focus.offsetHeight >= node.clientHeight)
      node.scrollTop = top
    else if (bottom > node.scrollTop + node.clientHeight)
      node.scrollTop = bottom - node.clientHeight

    const height = node.clientHeight
    const positions = Array.from(from, ([row, before]) => ({
      row,
      dy: before - row.getBoundingClientRect().top,
    }))
    for (const { row, dy } of positions) {
      if (row.isConnected && Math.abs(dy) >= 1 && Math.abs(dy) < height)
        row.animate(
          [{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }],
          {
            id: 'queue-reorder',
            duration: 235,
            easing: 'cubic-bezier(.2,.8,.2,1)',
          },
        )
    }
  }, [queue.items])

  function edit(item: QueueEntry, index: number, action: 'pin' | 'remove') {
    const node = list.current
    if (!node) return
    const pin = action === 'pin'
    onEdit()
    const rows = node.children
    const target = pin ? rows[index] : (rows[index + 1] ?? rows[index - 1])
    if (target instanceof HTMLElement) {
      const from = new Map<Element, number>()
      if (
        window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
      ) {
        // Read the positions as currently drawn, even if a previous move
        // hasn't settled. Cancel before measuring the new layout.
        const bounds = node.getBoundingClientRect()
        for (const row of rows) {
          const { top, bottom } = row.getBoundingClientRect()
          if (bottom > bounds.top && top < bounds.bottom) from.set(row, top)
        }
        for (const animation of node.getAnimations({ subtree: true })) {
          if (animation.id === 'queue-reorder') animation.cancel()
        }
      }
      change.current = { focus: target, from }
      setNotice(describeMovie(item).title + (pin ? '已置顶' : '已移除'))
    } else {
      fallback.current =
        node
          .closest('.cinema-main')
          ?.querySelector<HTMLElement>(
            '.replace-tool,.lobby-actions button:not(:disabled)',
          ) ?? null
    }
    if (pin) queue.first(item)
    else queue.remove(item)
  }

  return { list, notice, edit }
}

function QueuePanel({
  queue,
  openFile,
  next,
  ended,
  close,
}: Pick<Props, 'queue' | 'openFile'> & {
  next: QueueEntry
  ended: boolean
  close: () => void
}) {
  const { selectVideo } = useContext(OnlineSelection)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const replacing = useAppStore(s => !!s.media.source)
  const [covers] = useState(allowChatCovers)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { list, notice, edit } = useQueueEdits(queue, () => setError(''))
  const { title, detail } = describeMovie(next)
  const dismiss = useRef<HTMLButtonElement>(null)

  // showModal runs after React's autoFocus. Enter must never remove a film
  // immediately after opening the list, including when it has only one row.
  useLayoutEffect(() => {
    if (!busy) dismiss.current?.focus({ preventScroll: true })
  }, [busy])

  async function play() {
    const intent = publicationIntent(useAppStore.getState())
    if (busy || !intent) return
    setBusy(true)
    setError('')
    try {
      if (next.kind === 'file') {
        // Keep the queue open if the file is no longer readable.
        await next.file.slice(0, 1).arrayBuffer()
        if (!list.current || !canPublish(intent, useAppStore.getState())) return
        close()
        const result = await openFile(next.file, next.handle, intent)
        if (result === 'same') queue.remove(next)
        return
      }
      const link = movieLink(next)
      const clearCover = prepareCoverTransition(
        list.current?.firstElementChild ?? null,
        link,
      )
      const selected = await selectFromLink(selectVideo, link).finally(
        clearCover,
      )
      if (!selected) return
      if (!selected.success) return setError(selected.error)
      queue.remove(next)
      if (list.current) close()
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

  return (
    <Dialog
      anchored
      sheet
      title={ended ? '这部看完了，接着看？' : '待播列表'}
      onCancel={() => {
        if (!busy) close()
      }}
    >
      <p className="up-next-count">仅房主可见 · 共 {queue.items.length} 部</p>
      <ol ref={list} className="up-next-list" aria-label="待播影片">
        {queue.items.map((item, index) => {
          const { title, detail } = describeMovie(item)
          const label = 'queued-' + item.queueId
          return (
            <li key={item.queueId} tabIndex={-1}>
              {item.kind === 'file' ? (
                <div className="up-next-file" aria-hidden="true">
                  <ControlIcon name="folder" />
                </div>
              ) : (
                <VideoCover
                  hideMissing={isExternalSite(item.video.provider.id)}
                  src={covers ? item.video.coverUrl : undefined}
                />
              )}
              <div>
                <p className="up-next-position">
                  {index ? '第 ' + (index + 1) + ' 部' : '下一部'}
                </p>
                <strong>{title}</strong>
                <p id={label}>{detail}</p>
              </div>
              {index > 0 && (
                <button
                  className="text-action"
                  disabled={busy}
                  aria-label={'置顶 ' + title}
                  aria-describedby={label}
                  onClick={() => edit(item, index, 'pin')}
                >
                  置顶
                </button>
              )}
              <button
                className="icon-action"
                aria-label={'移除 ' + title}
                aria-describedby={label}
                title="移除"
                disabled={busy}
                onClick={() => edit(item, index, 'remove')}
              >
                <ControlIcon name="close" />
              </button>
            </li>
          )
        })}
      </ol>
      <p id="up-next-effect" className="up-next-effect">
        {replacing
          ? '换片后全房从头暂停，清除原字幕并结束当前分享。'
          : '放入后从头暂停，等你开播。'}
        {next.kind === 'file' && '验证后成员可见文件信息，传片需另行分享。'}
      </p>
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      <span className="sr-only" role="status">
        {notice && notice + '，下一部是' + title + '，' + detail}
      </span>
      <div className="up-next-actions">
        <Button ref={dismiss} disabled={busy} onClick={close}>
          {ended ? '稍后再说' : '关闭'}
        </Button>
        <Button
          variant="primary"
          disabled={!connected || busy}
          title={title}
          aria-describedby="up-next-effect"
          onClick={play}
        >
          {busy ? '正在确认…' : replacing ? '确认换片' : '放入房间'}
        </Button>
      </div>
    </Dialog>
  )
}
