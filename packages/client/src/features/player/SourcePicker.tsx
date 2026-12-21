import {
  useContext,
  useEffectEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  formatDuration,
  type CollectionEpisode,
  type VideoCandidate,
} from '@local-party/shared'
import {
  inputUrl,
  pickerLink,
  videoLinkHint,
  versionFailure,
  isExternalSite,
} from '@local-party/shared/videoLinks'
import { fieldClass } from '@/components/ui/CinemaUI'
import { ControlIcon } from '@/components/icons/ControlIcon'
import {
  prepareCoverTransition,
  sameEpisode,
} from '@/features/chat/coverTransition'
import { useAppStore } from '@/stores/useAppStore'
import './source-picker.css'
import { VideoCaption, VideoCover } from './VideoCover'
import { EpisodePicker } from './EpisodePicker'
import { matchEpisode, queuedStart } from './episodeSelection'
import { SourceChoices } from './SourceChoices'
import {
  pasteManually,
  readVideoClipboard,
  useVideoPaste,
  type VideoClipboard,
} from './useSourcePicker'
import { identifyVideo, OnlineSelection } from './onlineSelection'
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
      clipboard?: VideoClipboard | undefined
      onPick: () => void
      chatSummary?: never
    }
  | {
      initialLink: string
      clipboard?: never
      onPick?: never
      chatSummary: (movie?: ReturnType<typeof selectedMovie>) => ReactNode
    }
)

function compactParts(video: VideoPreview) {
  return video.parts.length <= 3 && video.parts.every(p => p.label.length <= 14)
}

export function SourcePicker({
  initialLink,
  clipboard,
  revision,
  onPick,
  chatSummary,
  onClose,
  queue,
}: Props) {
  const { selectVideo, publishing } = useContext(OnlineSelection)
  const socket = useAppStore(s => s.socket)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const source = useAppStore(s => s.media.source)
  const replacing = !!source
  const [input, setInput] = useState(initialLink)
  const [reading, setReading] = useState(clipboard)
  const [hint, setHint] = useState(
    initialLink === '' && !clipboard ? pasteManually : '',
  )
  const [preview, setPreview] = useState<{
    candidate: VideoPreview
    candidateId: string | undefined
    probes?: VideoCandidate['probes']
  }>()
  const items = queue?.items
  const candidate = preview?.candidate
  const [expanded, setExpanded] = useState<'collection' | 'parts'>()
  const [chosenEpisode, setChosenEpisode] = useState<CollectionEpisode>()
  const [partId, setPartId] = useState('')
  const [failure, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [action, setAction] = useState<WatchMode | null>(null)
  const confirming = action !== null
  const [query, setQuery] = useState(() =>
    initialLink ? { text: initialLink, immediate: true } : null,
  )
  const field = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const panel = useRef<HTMLElement>(null)
  const collection = candidate?.collection
  const { index, episode, part, missing } = matchEpisode(
    candidate,
    chosenEpisode,
    partId,
  )
  const error = missing ? '合集已更新，请重新选片' : failure
  const title = episode?.title ?? candidate?.title
  const cover = episode ? episode.coverUrl : candidate?.coverUrl
  const movie = candidate && part && selectedMovie(candidate, part, index)
  const queued = items && movie && queuedEntry(items, movieLink(movie))
  const playbackFailed = useAppStore(s =>
    s.users.some(user => user.playbackStatus === 'failed'),
  )
  const needsReselection =
    source?.kind === 'online' &&
    source.player === 'native' &&
    isExternalSite(source.provider.id) &&
    (!source.stream.url || playbackFailed)
  const inRoom =
    !needsReselection && movie && sameEpisode(source, movieLink(movie))
  const count = collection?.episodes.length ?? candidate?.parts.length ?? 0
  const multiple = candidate?.provider.id === 'bilibili' && count > 1
  const number = (n: number) =>
    collection ? '第 ' + (n + 1) + ' 集' : 'P' + (n + 1)
  const shortParts = candidate && compactParts(candidate)
  const choosePart = (id: string) => {
    setChosenEpisode(undefined)
    setPartId(id)
    setError('')
  }
  const choosing = input === undefined
  const pendingInput = query && pickerLink(query.text)
  const externalPending =
    pendingInput?.success && isExternalSite(pendingInput.provider.id)
  const loading = !chatSummary && !candidate && !error && query?.immediate
  const manual = !choosing && !chatSummary && !reading && !candidate && !loading
  useVideoPaste(!chatSummary && !confirming, link =>
    edit(inputUrl(link), 'paste'),
  )
  const resolve = useEffectEvent((result: Awaited<VideoClipboard>) => {
    if ('link' in result) edit(inputUrl(result.link), 'paste')
    else {
      setReading(undefined)
      setHint(result.error)
    }
  })
  useEffect(() => {
    if (!reading) return
    let active = true
    void reading.then(result => {
      if (active) resolve(result)
    })
    return () => {
      active = false
    }
  }, [reading])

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
      document.activeElement !== document.body &&
      document.activeElement !== previous &&
      !panel.current?.contains(document.activeElement)
    )
      return
    const node = panel.current
    const target = candidate
      ? node?.querySelector('.source-confirm')
      : manual
        ? field.current
        : node
    target?.scrollIntoView?.({ block: 'nearest' })
    if (manual) field.current?.focus({ preventScroll: true })
    else node?.focus({ preventScroll: true })

    // Opening the keyboard or rotating can move the next action outside
    // the stage. Keep the active task in view without reclaiming chat focus.
    const stage = node?.closest('.stage-frame')
    if (!stage || !node || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const focus = document.activeElement
      if (!node.contains(focus) || node.querySelector('dialog[open]')) return
      const action = focus === node ? target : focus
      action?.scrollIntoView({ block: 'nearest' })
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [candidate, manual, inChat, previous])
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
        const saved = 'videoId' in link && findSaved(link)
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
      query.immediate ? 0 : 300,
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
    probes?: VideoCandidate['probes'],
  ) {
    setError('')
    setPreview({ candidate: video, candidateId, ...(probes && { probes }) })
    if (expand) {
      if (video.collection) setExpanded('collection')
      else if (!compactParts(video)) setExpanded('parts')
    }
    setPartId(previous =>
      video.parts.some(item => item.id === previous) ? previous : selected,
    )
  }

  function showCandidate(
    { candidateId, selectedPartId, probes, ...video }: VideoCandidate,
    expand: boolean,
  ) {
    showPreview(video, selectedPartId, expand, candidateId, probes)
  }

  function edit(value: string, mode: 'type' | 'paste' | 'manual' = 'type') {
    setReading(undefined)
    setHint('')
    setInput(value)
    if (value !== input) {
      setChosenEpisode(undefined)
      setPartId('')
    }
    setError('')
    setChecking(false)
    setPreview(undefined)
    setExpanded(undefined)
    setQuery(
      mode !== 'manual' && value.trim()
        ? { text: value, immediate: mode === 'paste' }
        : null,
    )
  }
  async function confirm(mode: WatchMode) {
    if (
      publishing ||
      !socket?.connected ||
      !candidate ||
      !part ||
      confirming ||
      missing
    )
      return
    const intent = publicationIntent(useAppStore.getState())
    if (!intent || intent.revision !== revision) return
    const current = () =>
      !!panel.current && useAppStore.getState().media.revision === revision
    setExpanded(undefined)
    setAction(mode)
    setError('')
    let release: (() => void) | undefined
    try {
      let start = mode === 'start' ? 0 : index
      const first = collection?.episodes[start]?.part ?? candidate.parts[start]
      let id = preview.candidateId
      let probes = preview.probes
      if (!id) {
        // The queued preview has no server token. Recheck the active room
        // and the selected collection position before committing anything.
        const fresh = await identifyVideo(socket, {
          provider: candidate.provider,
          videoId: candidate.videoId,
          partId,
        })
        if (!current() || !canPublish(intent, useAppStore.getState())) return
        if (!fresh.success) return setError(fresh.error)
        if (
          isExternalSite(candidate.provider.id) &&
          !fresh.candidate.parts.some(p => p.id === part.id)
        )
          return setError(versionFailure)
        start = queuedStart(
          candidate,
          fresh.candidate,
          start,
          mode !== 'single',
        )
        if (start < 0) {
          showCandidate(fresh.candidate, inChat)
          return setError('合集已更新，请重新选片')
        }
        id = fresh.candidate.candidateId
        probes = fresh.candidate.probes
      }
      if (movie)
        release = prepareCoverTransition(panel.current, movieLink(movie))
      const result = await selectVideo(intent, {
        candidateId: id,
        partId: mode === 'start' && first ? first.id : part.id,
        ...(collection && { episodeIndex: start }),
        ...(mode !== 'single' && { continuous: true }),
        ...(probes && { probe: { options: probes, current } }),
      })
      if (result.success && mode === 'single' && queued) queue?.remove(queued)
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
      release?.()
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
                : reading
                  ? '正在读取剪贴板…'
                  : checking || loading
                    ? '正在识别链接…'
                    : '粘贴选片'}
            <small className="text-muted text-xs font-normal">仅房主可见</small>
          </h2>
        )}
        {!inChat && candidate && input !== undefined && (
          <button
            type="button"
            className="source-change"
            disabled={confirming}
            onClick={() => edit(input, 'manual')}
          >
            <ControlIcon name="link" />
            更换链接
          </button>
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
      {choosing && <p className="text-muted mb-2 text-xs">{videoLinkHint}</p>}
      {choosing ? (
        <SourceChoices
          onLink={() => {
            edit('')
            const request = readVideoClipboard()
            if (request) setReading(request)
            else setHint(pasteManually)
          }}
          onPick={() => {
            onClose()
            onPick?.()
          }}
        />
      ) : reading || loading ? (
        <div className="source-summary">
          <VideoCover src={undefined} hideMissing={!!externalPending} />
          <p className="text-muted flex-1 text-sm" role="status">
            {!connected
              ? '正在连接…'
              : reading
                ? '也可以直接粘贴链接'
                : '正在获取影片信息…'}
          </p>
          <button
            type="button"
            className="source-change"
            onClick={() => edit(input, 'manual')}
          >
            手动输入
          </button>
        </div>
      ) : candidate && part && title && movie ? (
        <div className="source-result">
          {chatSummary ? (
            chatSummary(movie)
          ) : (
            <div className="source-summary">
              <VideoCover
                key={cover}
                src={cover}
                hideMissing={isExternalSite(candidate.provider.id)}
              />
              <VideoCaption
                key={title}
                title={title}
                detail={
                  candidate.provider.name +
                  (part.durationSeconds > 0
                    ? ' · ' + formatDuration(part.durationSeconds)
                    : '')
                }
              />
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
                  setChosenEpisode(collection.episodes[Number(id)])
                  setError('')
                }}
              />
            </>
          )}
          {!episode &&
            !missing &&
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
          {missing ? (
            !collection && (
              <button
                type="button"
                className="text-action text-accent min-h-11"
                onClick={() => choosePart(partId)}
              >
                改选链接中的影片
              </button>
            )
          ) : (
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
              connected={connected && !publishing}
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
          )}
        </div>
      ) : chatSummary ? (
        <>
          {chatSummary()}
          {error && (
            <button
              type="button"
              className="text-action text-accent min-h-11"
              disabled={!connected}
              onClick={() => edit(initialLink, 'paste')}
            >
              重新识别
            </button>
          )}
        </>
      ) : (
        <form
          noValidate
          onSubmit={e => {
            e.preventDefault()
            if (!checking && !composing.current) edit(input, 'paste')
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
            placeholder="粘贴视频链接"
            value={input}
            onFocus={e => e.currentTarget.select()}
            onCompositionStart={() => {
              composing.current = true
              edit(input, 'manual')
            }}
            onCompositionEnd={e => {
              composing.current = false
              edit(e.currentTarget.value)
            }}
            onChange={e =>
              edit(e.currentTarget.value, composing.current ? 'manual' : 'type')
            }
            onPaste={event => {
              const link = pickerLink(event.clipboardData.getData('text/plain'))
              if (!link.success) return
              event.preventDefault()
              edit(inputUrl(link), 'paste')
            }}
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
                : hint || videoLinkHint}
            {error && (
              <button
                type="submit"
                className="text-action text-accent min-h-11"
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
