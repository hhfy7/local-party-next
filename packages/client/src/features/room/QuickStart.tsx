import { useRef } from 'react'
import { formatDuration } from '@local-party/shared'
import { VideoCaption, VideoCover } from '@/features/player/VideoCover'
import {
  isExternalSite,
  pickerLink,
  videoLinkHint,
} from '@local-party/shared/videoLinks'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { Button, fieldClass } from '@/components/ui/CinemaUI'
import type { useQuickStart } from './useQuickStart'
import './quick-start.css'

type Picker = ReturnType<typeof useQuickStart>

function focusManual(input: HTMLInputElement | null) {
  const active = document.activeElement
  if (
    active === document.body ||
    active?.matches('.entry-paste button,.entry-mobile-paste')
  )
    input?.focus()
}

export function QuickStartFields({ picker }: { picker: Picker }) {
  const { info, summary, pending, draft, typed, warning, choose } = picker
  const parsed = picker.url && pickerLink(picker.url)
  const external =
    !!parsed && parsed.success && isExternalSite(parsed.provider.id)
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
        <div className="entry-paste-field">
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
          {!warning && !picker.reading && !picker.hint && (
            <p className="text-muted text-xs">{videoLinkHint}</p>
          )}
        </div>
      )}
      {draft !== null && (
        <div className="quick-manual">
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
            ref={focusManual}
            id="home-video"
            aria-describedby={picker.hint ? 'home-video-hint' : undefined}
            className={fieldClass}
            placeholder="粘贴视频链接"
            autoComplete="off"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            value={draft}
            readOnly={pending}
            onCompositionStart={() => picker.setComposing(true)}
            onCompositionEnd={() => picker.setComposing(false)}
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
          {picker.hint && (
            <p
              className="text-muted mt-2 text-xs"
              id="home-video-hint"
              role="status"
            >
              {picker.hint}
            </p>
          )}
        </div>
      )}
      {info && picker.url ? (
        <div
          role="group"
          aria-label="影片预览"
          aria-live="polite"
          className="quick-preview"
        >
          <VideoCover
            hideMissing={external}
            key={summary?.coverUrl}
            src={summary?.coverUrl}
            duration={
              !external && summary && summary.part.durationSeconds > 0
                ? formatDuration(summary.part.durationSeconds)
                : ''
            }
          />
          <VideoCaption
            heading="h2"
            key={picker.url}
            title={summary?.title ?? info.title}
            detail={
              summary
                ? [
                    info.title,
                    summary.multiPart && summary.part.label,
                    external &&
                      summary.part.durationSeconds > 0 &&
                      formatDuration(summary.part.durationSeconds),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : info.detail
            }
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
          <div className="quick-file" aria-live="polite">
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
