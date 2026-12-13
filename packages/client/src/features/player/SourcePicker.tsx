import { useEffect, useRef, useState } from 'react'
import { formatDuration, type VideoCandidate } from '@local-party/shared'
import {
  MAX_VIDEO_LINK_LENGTH,
  parseVideoLink,
  videoSiteNames,
} from '@local-party/shared/videoLinks'
import { Button, fieldClass } from '@/components/ui/CinemaUI'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'
import { SourceChoices } from './SourceChoices'
import { useVideoPaste } from './useSourcePicker'
import { identifyVideo, selectVideo } from './onlineSelection'
import type { QueuedLink } from './useUpNext'

interface Props {
  initialLink?: string | undefined
  revision: number
  onPick: () => void
  onClose: () => void
  onQueue?: (entry: QueuedLink) => void
}

function Cover({ src }: { src: string | undefined }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className="source-cover">
      {src && !failed ? (
        <img
          alt=""
          src={src}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <ControlIcon name="film" />
      )}
    </div>
  )
}

function PartPicker({
  candidate,
  value,
  disabled,
  onChange,
}: {
  candidate: VideoCandidate
  value: string
  disabled: boolean
  onChange: (id: string) => void
}) {
  const { parts, partLabel } = candidate
  if (parts.length <= 1) return null
  const label = '选择' + partLabel
  return parts.length <= 3 && parts.every(p => p.label.length <= 14) ? (
    <div className="source-parts" role="group" aria-label={label}>
      {parts.map(p => (
        <button
          type="button"
          key={p.id}
          aria-pressed={p.id === value}
          disabled={disabled}
          onClick={() => onChange(p.id)}
        >
          {p.label}
        </button>
      ))}
    </div>
  ) : (
    <select
      className={fieldClass}
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={e => onChange(e.target.value)}
    >
      {parts.map(p => (
        <option key={p.id} value={p.id}>
          {p.label}
        </option>
      ))}
    </select>
  )
}

export function SourcePicker({
  initialLink,
  revision,
  onPick,
  onClose,
  onQueue,
}: Props) {
  const socket = useAppStore(s => s.socket)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const replacing = useAppStore(s => !!s.media.source)
  const [input, setInput] = useState(initialLink)
  const [preview, setPreview] = useState<{
    candidate: VideoCandidate
    link: string
  }>()
  const candidate = preview?.candidate
  const [partId, setPartId] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [query, setQuery] = useState(() =>
    initialLink ? { text: initialLink } : null,
  )
  const field = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLElement>(null)
  const part = candidate?.parts.find(p => p.id === partId)
  const choosing = input === undefined
  useVideoPaste(!confirming, edit)

  // resetMedia invalidates server candidates even when our local preview
  // just finished publishing. Keep the input, re-identify before confirming.
  const [candidateRevision, setCandidateRevision] = useState(revision)
  if (candidateRevision !== revision) {
    setCandidateRevision(revision)
    setPreview(undefined)
    setChecking(false)
    setConfirming(false)
    setError('')
  }

  const [previous] = useState(() => document.activeElement)
  useEffect(() => {
    return () => {
      if (
        previous instanceof HTMLElement &&
        document.activeElement === document.body
      )
        previous.focus({ preventScroll: true })
    }
  }, [previous])
  useEffect(() => {
    if (
      candidate &&
      document.activeElement !== document.body &&
      !panel.current?.contains(document.activeElement)
    )
      return
    if (!candidate && !choosing) field.current?.focus({ preventScroll: true })
    else panel.current?.focus({ preventScroll: true })
  }, [candidate, choosing])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.isComposing &&
        !document.querySelector('dialog[open],:popover-open') &&
        !document.fullscreenElement &&
        !confirming
      )
        onClose()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [confirming, onClose])
  useEffect(() => {
    if (!query || !connected || !socket) return
    let current = true
    const timer = setTimeout(async () => {
      const link = parseVideoLink(query.text)
      if (!link.success) {
        setError(link.error)
        return
      }
      setChecking(true)
      try {
        const result = await identifyVideo(socket, link.url.href)
        if (!current) return
        if (!result.success) return setError(result.error)
        setError('')
        setPreview({
          candidate: result.candidate,
          link: link.url.href,
        })
        setPartId(previous =>
          result.candidate.parts.some(item => item.id === previous)
            ? previous
            : result.candidate.selectedPartId,
        )
      } catch {
        if (current) setError('识别超时，请重试')
      } finally {
        if (current) setChecking(false)
      }
    }, 300)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [query, connected, socket, revision])

  function edit(value: string, auto = true) {
    setInput(value)
    setPartId('')
    setError('')
    setChecking(false)
    setPreview(undefined)
    setQuery(auto && value.trim() ? { text: value } : null)
  }
  async function confirm() {
    if (!socket?.connected || !candidate || !part || confirming) return
    const current = () =>
      panel.current && useAppStore.getState().media.revision === revision
    setConfirming(true)
    setError('')
    try {
      const result = await selectVideo(
        socket,
        candidate.candidateId,
        part.id,
        revision,
      )
      // The media broadcast can retire this panel before its acknowledgement.
      if (!current()) return
      if (result.success) onClose()
      else {
        if (result.code === 'invalid_media') setPreview(undefined)
        setError(result.error)
      }
    } catch {
      if (current()) setError('无法确认选片，请检查房间连接')
    } finally {
      if (current()) setConfirming(false)
    }
  }
  return (
    <section
      ref={panel}
      tabIndex={-1}
      className="source-picker"
      aria-label="选片"
    >
      <div className="source-head">
        <h2 aria-live="polite">
          {choosing
            ? '选择新影片'
            : candidate
              ? '确认影片'
              : checking
                ? '正在识别链接…'
                : '粘贴视频链接'}
        </h2>
        <button
          type="button"
          aria-label="取消选片"
          className="icon-action grid size-10 place-items-center"
          onClick={onClose}
          disabled={confirming}
        >
          <ControlIcon name="close" />
        </button>
      </div>
      {choosing ? (
        <SourceChoices
          onLink={() => edit('')}
          onPick={() => {
            onClose()
            onPick()
          }}
        />
      ) : candidate && part ? (
        <article className="source-result">
          <div className="source-summary">
            <Cover src={candidate.coverUrl} />
            <div className="min-w-0">
              <h3 title={candidate.title}>{candidate.title}</h3>
              <p className="text-muted mt-1 text-xs">
                {candidate.provider.name} ·{' '}
                {formatDuration(part.durationSeconds)}
              </p>
              <button
                type="button"
                className="text-action text-ready inline-flex items-center gap-1 text-xs"
                disabled={confirming}
                onClick={() => edit(input, false)}
              >
                <ControlIcon name="link" />
                更换链接
              </button>
            </div>
          </div>
          <PartPicker
            candidate={candidate}
            value={partId}
            disabled={confirming}
            onChange={id => {
              setPartId(id)
              setError('')
            }}
          />
          {candidate.provider.id === 'youtube' && (
            <p className="text-muted text-xs">
              使用 YouTube 官方播放器和字幕，成员需能访问 YouTube 并点击跟随。
            </p>
          )}
          <div
            className={onQueue ? 'source-confirm with-queue' : 'source-confirm'}
          >
            <span>
              {replacing
                ? '确认换片后全员从头暂停，清除原字幕并结束文件分享。'
                : '确认后全员加载，等你开播'}
            </span>
            {onQueue && preview && (
              <Button
                type="button"
                disabled={confirming || !connected}
                onClick={() => {
                  onQueue({
                    kind: 'online',
                    link: preview.link,
                    title: candidate.title,
                    provider: candidate.provider,
                    part,
                  })
                  onClose()
                }}
              >
                加入待播
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              disabled={confirming || !connected}
              onClick={confirm}
            >
              {confirming ? '正在确认…' : replacing ? '确认换片' : '放入房间'}
            </Button>
          </div>
        </article>
      ) : (
        <form
          noValidate
          onSubmit={e => {
            e.preventDefault()
            if (!checking) edit(input)
          }}
        >
          <input
            className={fieldClass}
            ref={field}
            type="url"
            aria-label="视频链接"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            maxLength={MAX_VIDEO_LINK_LENGTH}
            placeholder="在这里粘贴视频链接"
            value={input}
            onFocus={e => e.currentTarget.select()}
            onChange={e => edit(e.currentTarget.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && e.nativeEvent.isComposing)
                e.preventDefault()
            }}
          />
          <div
            className="text-muted mt-2 flex items-center justify-between text-xs"
            role="status"
          >
            {!connected
              ? '正在连接…'
              : checking
                ? '正在获取影片信息…'
                : '可粘贴' + videoSiteNames + '公开视频链接'}
            {error && (
              <button
                type="submit"
                className="text-action text-ready min-h-9"
                disabled={!connected}
              >
                重新识别
              </button>
            )}
          </div>
        </form>
      )}
      {error && (
        <div role="alert" className="text-danger mt-2 text-sm">
          {error}
        </div>
      )}
    </section>
  )
}
