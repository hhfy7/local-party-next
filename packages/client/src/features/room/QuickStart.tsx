import { useRef } from 'react'
import { formatDuration } from '@local-party/shared'
import { VideoCaption, VideoCover } from '@/features/player/VideoCover'
import { pickerLink } from '@local-party/shared/videoLinks'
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

export function QuickStartFields({
  picker,
  onJoin,
}: {
  picker: Picker
  onJoin: (link: string) => void
}) {
  const { info, summary, pending, draft, typed, warning, choose } = picker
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
  const invitation = picker.roomLink && (
    <div id="home-video-hint" className="text-muted text-sm" role="status">
      这是房间邀请。
      <button
        type="button"
        className="text-action text-accent min-h-11 font-semibold"
        disabled={pending || picker.reading}
        onClick={() => onJoin(picker.roomLink)}
      >
        去加入房间
      </button>
    </div>
  )
  const showInput = !invitation || !!draft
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
          {!picker.reading && <small aria-hidden="true">（可选）</small>}
        </Button>
      )}
      {draft !== null && (
        <div className="quick-manual">
          <div className="flex items-center justify-between">
            {showInput ? (
              <label htmlFor="home-video">粘贴视频链接</label>
            ) : (
              invitation
            )}
            <button
              type="button"
              disabled={pending}
              className="text-action text-muted min-h-11 min-w-11"
              onClick={() => dismiss(false)}
            >
              取消
            </button>
          </div>
          {showInput && (
            <input
              ref={focusManual}
              id="home-video"
              aria-describedby={
                picker.hint || picker.roomLink ? 'home-video-hint' : undefined
              }
              className={fieldClass}
              placeholder="哔哩哔哩或 YouTube"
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
                const value = e.clipboardData.getData('text/plain')
                if (picker.offerInvitation(value)) {
                  e.preventDefault()
                  return
                }
                const link = pickerLink(value)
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
          )}
          {showInput && invitation}
          {!invitation && picker.hint && (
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
      {info && picker.candidate?.kind === 'online' ? (
        <div
          role="group"
          aria-label="影片预览"
          aria-live="polite"
          className="quick-preview"
        >
          <VideoCover
            key={summary?.coverUrl}
            src={summary?.coverUrl}
            duration={
              summary && summary.part.durationSeconds > 0
                ? formatDuration(summary.part.durationSeconds)
                : ''
            }
          />
          <VideoCaption
            heading="h2"
            key={picker.candidate.url}
            title={summary?.title ?? info.title}
            detail={
              summary
                ? [info.title, summary.multiPart && summary.part.label]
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
