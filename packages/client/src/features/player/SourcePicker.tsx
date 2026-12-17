import {
  useEffectEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { formatDuration, type VideoCandidate } from '@local-party/shared'
import { pickerLink, videoSiteNames } from '@local-party/shared/videoLinks'
import { fieldClass } from '@/components/ui/CinemaUI'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'
import { EpisodePicker } from './EpisodePicker'
import { SourceChoices } from './SourceChoices'
import { useVideoPaste } from './useSourcePicker'
import { identifyVideo, selectVideo } from './onlineSelection'
import {
  movieLink,
  queuedEntry,
  selectedMovie,
  queuedPreview,
  type useUpNext,
  type VideoPreview,
} from './useUpNext'
import { canPublish, publicationIntent } from './localMedia'
import { WatchActions, type WatchMode } from './WatchActions'

type Props = {
  revision: number
  onClose: () => void
  queue?: ReturnType<typeof useUpNext>
} & (
  | {
      initialLink?: string | undefined
      onPick: () => void
      chatSummary?: never
    }
  | {
      initialLink: string
      onPick?: never
      chatSummary: (movie?: ReturnType<typeof selectedMovie>) => ReactNode
    }
)

function compactParts(video: VideoPreview) {
  return video.parts.length <= 3 && video.parts.every(p => p.label.length <= 14)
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

export function SourcePicker({
  initialLink,
  revision,
  onPick,
  chatSummary,
  onClose,
  queue,
}: Props) {
  const socket = useAppStore(s => s.socket)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const source = useAppStore(s => s.media.source)
  const replacing = !!source
  const [input, setInput] = useState(initialLink)
  const [preview, setPreview] = useState<{
    candidate: VideoPreview
    candidateId: string | undefined
  }>()
  const items = queue?.items
  const candidate = preview?.candidate
  const [expanded, setExpanded] = useState<'collection' | 'parts'>()
  const [episodeIndex, setEpisodeIndex] = useState<number>()
  const [partId, setPartId] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [action, setAction] = useState<WatchMode | null>(null)
  const confirming = action !== null
  const [query, setQuery] = useState<{ text: string; fresh?: boolean } | null>(
    () => (initialLink ? { text: initialLink } : null),
  )
  const field = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLElement>(null)
  const collection = candidate?.collection
  const index = collection
    ? (episodeIndex ?? collection.index)
    : (candidate?.parts.findIndex(p => p.id === partId) ?? 0)
  const episode =
    collection && index !== collection.index
      ? collection.episodes[index]
      : undefined
  const title = episode?.title ?? candidate?.title
  const cover = episode ? episode.coverUrl : candidate?.coverUrl
  const part = episode?.part ?? candidate?.parts.find(p => p.id === partId)
  const movie = candidate && part && selectedMovie(candidate, part, index)
  const queued = items && movie && queuedEntry(items, movieLink(movie))
  const inRoom =
    source?.kind === 'online' &&
    movie &&
    source.provider.id === movie.video.provider.id &&
    source.videoId === movie.video.videoId &&
    source.part.id === part?.id
  const count = collection?.episodes.length ?? candidate?.parts.length ?? 0
  const multiple = candidate?.provider.id === 'bilibili' && count > 1
  const number = (n: number) =>
    collection ? '第 ' + (n + 1) + ' 集' : 'P' + (n + 1)
  const shortParts = candidate && compactParts(candidate)
  const choosePart = (id: string) => {
    setPartId(id)
    setError('')
  }
  const choosing = input === undefined
  useVideoPaste(!chatSummary && !confirming, edit)

  // resetMedia invalidates server candidates even when our local preview
  // just finished publishing. Keep the input, re-identify before confirming.
  const [candidateRevision, setCandidateRevision] = useState(revision)
  if (candidateRevision !== revision) {
    setCandidateRevision(revision)
    setPreview(undefined)
    setExpanded(undefined)
    setChecking(false)
    setAction(null)
    setError('')
  }

  const inChat = !!chatSummary
  useLayoutEffect(() => {
    if (!inChat) return
    const node = panel.current
    if (!node) return
    const log = node.closest('[role="log"]')
    if (!log) return
    const reveal = () => {
      if (!log.clientHeight || node.querySelector('dialog[open]')) return
      const target =
        node.querySelector('[role="alert"]') ??
        node.querySelector('.source-result > .episode-panel,.source-confirm') ??
        node
      const card = node.closest('article') ?? node
      const area = (
        card.clientHeight + 12 <= log.clientHeight ? card : target
      ).getBoundingClientRect()
      const box = log.getBoundingClientRect()
      if (area.bottom > box.bottom)
        log.scrollTop += area.bottom - box.bottom + 6
      else if (area.top < box.top) log.scrollTop += area.top - box.top - 6
      const room = node.closest('.room-body')
      if (room && room.scrollHeight > room.clientHeight)
        target.scrollIntoView({ block: 'nearest' })
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(log)
    return () => observer.disconnect()
  }, [inChat, expanded, candidate, index, error])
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
    if (inChat) {
      if (!candidate) panel.current?.focus({ preventScroll: true })
      return
    }
    if (
      candidate &&
      document.activeElement !== document.body &&
      !panel.current?.contains(document.activeElement)
    )
      return
    const target = candidate
      ? panel.current?.querySelector('.source-confirm')
      : panel.current
    target?.scrollIntoView?.({ block: 'nearest' })
    if (!candidate && !choosing) field.current?.focus({ preventScroll: true })
    else panel.current?.focus({ preventScroll: true })
  }, [candidate, choosing, inChat])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.isComposing &&
        !event.defaultPrevented &&
        !document.querySelector('dialog[open],:popover-open') &&
        !document.fullscreenElement &&
        !confirming
      ) {
        if (expanded) setExpanded(undefined)
        else onClose()
      }
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [confirming, expanded, onClose])
  const findSaved = useEffectEvent(
    (link: Parameters<typeof queuedPreview>[1]) =>
      items && queuedPreview(items, link),
  )
  useEffect(() => {
    if (!query || !connected || !socket) return
    let current = true
    const timer = setTimeout(
      async () => {
        const link = pickerLink(query.text)
        if (!link.success) {
          setError(link.error)
          return
        }
        const saved = !query.fresh && 'videoId' in link && findSaved(link)
        if (saved) {
          showPreview(saved, link.partId, inChat)
          return
        }
        setChecking(true)
        try {
          const result = await identifyVideo(socket, link)
          if (!current) return
          if (!result.success) return setError(result.error)
          showCandidate(result.candidate, inChat)
        } catch {
          if (current) setError('识别超时，请重试')
        } finally {
          if (current) setChecking(false)
        }
      },
      inChat ? 0 : 300,
    )
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [query, connected, socket, revision, inChat])

  function showPreview(
    video: VideoPreview,
    selected: string,
    expand: boolean,
    candidateId?: string,
  ) {
    setError('')
    setPreview({ candidate: video, candidateId })
    if (expand) {
      if (video.collection) setExpanded('collection')
      else if (!compactParts(video)) setExpanded('parts')
    }
    setEpisodeIndex(undefined)
    setPartId(previous =>
      video.parts.some(item => item.id === previous) ? previous : selected,
    )
  }

  function showCandidate(
    { candidateId, selectedPartId, ...video }: VideoCandidate,
    expand: boolean,
  ) {
    showPreview(video, selectedPartId, expand, candidateId)
  }

  function edit(value: string, auto = true) {
    setInput(value)
    setPartId('')
    setError('')
    setChecking(false)
    setPreview(undefined)
    setExpanded(undefined)
    setQuery(auto && value.trim() ? { text: value } : null)
  }
  function recheck() {
    if (!input || !connected || checking) return
    // Re-identify the source, preserving the selected part only if it is
    // still in the fresh list. Never replay the failed confirmation.
    setError('')
    setQuery({ text: input, fresh: true })
  }
  async function confirm(mode: WatchMode) {
    if (!socket?.connected || !candidate || !part || confirming) return
    const connection = socket.id
    const current = () => {
      const state = useAppStore.getState()
      return (
        panel.current &&
        socket.connected &&
        socket.id === connection &&
        state.currentUser?.id === connection &&
        state.hostId === connection &&
        state.media.revision === revision
      )
    }
    setExpanded(undefined)
    setAction(mode)
    setError('')
    try {
      const start = mode === 'start' ? 0 : index
      const first = collection?.episodes[start]?.part ?? candidate.parts[start]
      let id = preview.candidateId
      if (!id) {
        // The queued preview has no server token. Recheck the active room
        // and the selected collection position before committing anything.
        const intent = publicationIntent(useAppStore.getState())
        if (!intent || intent.revision !== revision) return
        const fresh = await identifyVideo(socket, {
          provider: candidate.provider,
          videoId: candidate.videoId,
          partId,
        })
        if (!current() || !canPublish(intent, useAppStore.getState())) return
        if (!fresh.success) {
          setPreview(undefined)
          return setError(fresh.error)
        }
        const target = collection?.episodes[start]
        const latest = fresh.candidate.collection?.episodes[start]
        if (
          (target &&
            (target.videoId !== latest?.videoId ||
              target.cid !== latest.cid ||
              fresh.candidate.collection?.index !== collection?.index)) ||
          (!collection && mode !== 'single' && fresh.candidate.collection)
        ) {
          showCandidate(fresh.candidate, inChat)
          return setError('合集已更新，请重新选片')
        }
        id = fresh.candidate.candidateId
      }
      const result = await selectVideo(
        socket,
        id,
        mode === 'start' && first ? first.id : part.id,
        revision,
        {
          ...(collection && { episodeIndex: start }),
          ...(mode !== 'single' && { continuous: true }),
        },
      )
      if (result.success && mode === 'single' && queued) queue?.remove(queued)
      // The media broadcast can retire this panel before its acknowledgement.
      if (!current()) return
      if (result.success) onClose()
      else {
        if (replacing || result.code === 'invalid_media') setPreview(undefined)
        setError(result.error)
      }
    } catch {
      if (current()) {
        if (replacing) setPreview(undefined)
        setError('无法确认选片，请检查房间连接')
      }
    } finally {
      if (current()) setAction(null)
    }
  }
  return (
    <section
      ref={panel}
      tabIndex={-1}
      data-source-picker=""
      className={inChat ? 'chat-picker' : 'source-picker'}
      aria-label="选片"
    >
      <div className={inChat ? 'chat-picker-head' : 'source-head'}>
        {inChat ? (
          <strong aria-live="polite">
            {candidate
              ? (collection?.title ?? '选择分 P')
              : error
                ? '选集失败'
                : connected
                  ? '正在加载选集…'
                  : '正在连接…'}
          </strong>
        ) : (
          <h2 className="flex flex-wrap items-center gap-2" aria-live="polite">
            {choosing
              ? '选择新影片'
              : candidate
                ? '确认影片'
                : checking
                  ? '正在识别链接…'
                  : '粘贴选片'}
            <small className="text-muted text-xs font-normal">仅房主可见</small>
          </h2>
        )}
        <button
          type="button"
          aria-label="取消选片"
          className="icon-action grid size-11 place-items-center"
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
            onPick?.()
          }}
        />
      ) : candidate && part && title && movie ? (
        <div className="source-result">
          {chatSummary ? (
            chatSummary(movie)
          ) : (
            <div className="source-summary">
              <Cover key={cover} src={cover} />
              <div className="min-w-0">
                <h3 title={title}>{title}</h3>
                <p className="text-muted mt-1 text-xs">
                  {candidate.provider.name}
                  {part.durationSeconds > 0 &&
                    ' · ' + formatDuration(part.durationSeconds)}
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
          )}
          {collection && (
            <>
              {!inChat && (
                <span className="source-collection">{collection.title}</span>
              )}
              <EpisodePicker
                heading={collection.title}
                label="选择合集分集"
                disabled={confirming}
                expanded={expanded === 'collection'}
                onExpand={open => setExpanded(open ? 'collection' : undefined)}
                value={String(index)}
                options={collection.episodes.map((item, i) => ({
                  value: String(i),
                  number: number(i),
                  label: item.title,
                }))}
                onChange={id => {
                  setEpisodeIndex(Number(id))
                  setError('')
                }}
              />
            </>
          )}
          {!episode &&
            candidate.parts.length > 1 &&
            (shortParts ? (
              <div
                className="source-parts"
                role="group"
                aria-label={'选择' + candidate.partLabel}
              >
                {candidate.parts.map(p => (
                  <button
                    type="button"
                    key={p.id}
                    aria-pressed={p.id === partId}
                    disabled={confirming}
                    onClick={() => choosePart(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            ) : (
              <EpisodePicker
                parts
                label={'选择' + candidate.partLabel}
                disabled={confirming}
                expanded={expanded === 'parts'}
                onExpand={open => setExpanded(open ? 'parts' : undefined)}
                value={partId}
                options={candidate.parts.map(p => ({
                  value: p.id,
                  number: p.id.toUpperCase(),
                  label: p.label.replace(/^P\d+ · /, ''),
                }))}
                onChange={choosePart}
              />
            ))}
          <WatchActions
            key={index + '/' + part.id}
            inChat={inChat}
            replacing={replacing}
            inRoom={!!inRoom}
            provider={candidate.provider.id}
            label={multiple ? number(index) : ''}
            middle={index > 0 && index < count - 1}
            end={collection ? '末集' : 'P' + count}
            action={action}
            connected={connected}
            queued={!!queued}
            onQueue={
              queue &&
              (() => {
                queue.add(movie)
                onClose()
              })
            }
            onConfirm={confirm}
          />
        </div>
      ) : chatSummary ? (
        <>
          {chatSummary()}
          {error && connected && (
            <button
              type="button"
              className="text-action text-ready min-h-11"
              onClick={recheck}
            >
              {replacing ? '重新解析' : '重新识别'}
            </button>
          )}
        </>
      ) : (
        <form
          noValidate
          onSubmit={e => {
            e.preventDefault()
            if (error) recheck()
            else if (!checking) edit(input)
          }}
        >
          <input
            className={fieldClass}
            ref={field}
            type="text"
            inputMode="url"
            aria-label="视频链接"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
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
            {error && connected && (
              <button type="submit" className="text-action text-ready min-h-11">
                {replacing ? '重新解析' : '重新识别'}
              </button>
            )}
          </div>
        </form>
      )}
      {error && connected && (
        <div role="alert" className="text-danger mt-2 text-sm">
          {replacing && '新片暂时无法打开，原片已保留。'}
          {error}
        </div>
      )}
    </section>
  )
}
