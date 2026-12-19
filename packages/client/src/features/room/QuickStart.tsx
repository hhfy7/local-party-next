import { useEffect, useRef, useState } from 'react'
import { formatDuration, type VideoSummary } from '@local-party/shared'
import { VideoCover } from '@/features/player/VideoCover'
import { useAppStore } from '@/stores/useAppStore'
import { pickerLink } from '@local-party/shared/videoLinks'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { Button, fieldClass } from '@/components/ui/CinemaUI'
import { useScene } from './screeningScenes'
import type { useQuickStart } from './useQuickStart'

type Picker = ReturnType<typeof useQuickStart>

export function EntryArt({ picker }: { picker: Picker }) {
  const scene = useScene(s => s.scene)
  const [dragging, setDragging] = useState(false)
  return (
    <section
      className="entry-art"
      aria-label={picker.creating ? '拖入本地影片' : undefined}
      data-dragging={dragging || undefined}
      onDragOver={event => {
        event.preventDefault()
        if (picker.enabled && event.dataTransfer.types.includes('Files'))
          setDragging(true)
      }}
      onDragLeave={event => {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return
        setDragging(false)
      }}
      onDrop={event => {
        event.preventDefault()
        setDragging(false)
        if (picker.enabled) picker.drop(event.dataTransfer.files)
      }}
    >
      <img src={scene.image} alt="" className="lobby-still" />
      <div>
        <h1>
          和朋友一起看<span>。</span>
        </h1>
        {picker.creating ? (
          <div className="entry-paste">
            <p>
              {dragging ? '松开放入本地影片' : '拖入本地影片，或粘贴视频链接'}
            </p>
            <button
              ref={picker.desktop}
              type="button"
              className="min-h-11 font-semibold underline underline-offset-4"
              disabled={picker.pending}
              onClick={picker.paste}
            >
              {picker.pasteLabel}
            </button>
            <kbd className="ml-3 font-sans text-sm">⌘ / Ctrl + V</kbd>
          </div>
        ) : (
          <p>粘贴视频链接或打开本地视频，同步观看。</p>
        )}
      </div>
    </section>
  )
}

function OnlinePreview({
  url,
  provider,
  link,
}: {
  url: string
  provider: string
  link: string
}) {
  const socket = useAppStore(s => (s.connected ? s.socket : null))
  const [summary, setSummary] = useState<VideoSummary | null>()
  useEffect(() => {
    if (!socket) return
    let active = true
    // A valid link may still be changing while the user types the part number.
    const timer = setTimeout(async () => {
      if (!socket.connected) return
      try {
        const reply = await socket
          .timeout(15000)
          .emitWithAck('preview_video', url)
        if (active) setSummary(reply.success ? reply.summary : null)
      } catch {
        if (active) setSummary(null)
      }
    }, 300)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [socket, url])

  const part = summary?.multiPart ? summary.part.label : ''
  const detail = summary ? [provider, part].filter(Boolean).join(' · ') : link
  return (
    <>
      <VideoCover
        key={summary?.coverUrl}
        src={summary?.coverUrl}
        duration={
          summary && summary.part.durationSeconds > 0
            ? formatDuration(summary.part.durationSeconds)
            : ''
        }
      />
      <div className="min-w-0 flex-1">
        <strong
          className="line-clamp-2 text-sm leading-5 wrap-anywhere"
          title={summary?.title ?? link}
        >
          {summary?.title ?? provider}
        </strong>
        <p className="text-muted mt-1 truncate text-xs" title={detail}>
          {detail}
        </p>
      </div>
    </>
  )
}

export function QuickStartFields({ picker }: { picker: Picker }) {
  const { info, pending, draft, typed, warning, choose } = picker
  const mobile = useRef<HTMLButtonElement>(null)

  function dismiss(clear: boolean) {
    if (clear) choose()
    else picker.cancel()
    // Let CSS restore the mobile trigger before returning keyboard focus.
    requestAnimationFrame(() => {
      if (mobile.current?.offsetWidth) mobile.current.focus()
      else picker.desktop.current?.focus()
    })
  }
  return (
    <>
      {((!info && draft === null) || picker.reading) && (
        <Button
          ref={mobile}
          type="button"
          className="entry-mobile-paste"
          disabled={pending}
          onClick={picker.paste}
        >
          <ControlIcon name="link" />
          {picker.pasteLabel}
        </Button>
      )}
      {draft !== null && (
        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="home-video">粘贴视频链接</label>
            <button
              type="button"
              disabled={pending}
              className="text-action text-muted min-h-11 min-w-11"
              onClick={() => dismiss(false)}
            >
              取消
            </button>
          </div>
          <input
            autoFocus
            id="home-video"
            className={fieldClass}
            placeholder="哔哩哔哩或 YouTube"
            autoComplete="off"
            spellCheck={false}
            value={draft}
            readOnly={pending}
            onChange={e => picker.edit(e.target.value)}
            onPaste={e => {
              if (pending) return
              const link = pickerLink(e.clipboardData.getData('text/plain'))
              if (link.success) {
                e.preventDefault()
                choose(link)
              }
            }}
            onKeyDown={e => {
              if (pending || e.nativeEvent.isComposing) return
              if (e.key === 'Enter' && !typed?.success) e.preventDefault()
              if (e.key === 'Escape') dismiss(false)
            }}
          />
        </div>
      )}
      {info && picker.candidate?.kind === 'online' ? (
        <div
          role="group"
          aria-label="影片预览"
          aria-live="polite"
          className="border-line bg-panel flex items-center gap-2.5 rounded-xl border py-2.5 pr-1 pl-2.5"
        >
          <OnlinePreview
            key={picker.candidate.url}
            url={picker.candidate.url}
            provider={info.title}
            link={info.detail}
          />
          <button
            type="button"
            aria-label="移除"
            title="移除"
            disabled={pending}
            onClick={() => dismiss(true)}
            className="text-muted hover:bg-raised hover:text-body grid size-11 shrink-0 place-items-center rounded-full"
          >
            <ControlIcon name="close" />
          </button>
        </div>
      ) : (
        info && (
          <div
            className="border-line bg-panel rounded-xl border px-3 pb-3 wrap-anywhere"
            aria-live="polite"
          >
            <div className="flex items-center justify-between gap-2">
              <strong className="py-2">{info.title}</strong>
              <button
                type="button"
                className="text-action text-muted min-h-11 min-w-11 shrink-0"
                disabled={pending}
                onClick={() => dismiss(true)}
              >
                移除
              </button>
            </div>
            <p className="text-muted text-[13px]">{info.detail}</p>
            {info.warning && (
              <p className="text-attention text-[13px]">{info.warning}</p>
            )}
          </div>
        )
      )}
      {warning && (
        <p role="alert" className="text-danger">
          {warning}
        </p>
      )}
    </>
  )
}
