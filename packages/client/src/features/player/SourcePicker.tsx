import { useEffectEvent, useEffect, useRef, useState } from 'react'
import { formatDuration, type VideoCandidate } from '@local-party/shared'
import { pickerLink, videoSiteNames } from '@local-party/shared/videoLinks'
import { Button, fieldClass } from '@/components/ui/CinemaUI'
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

type WatchMode = 'single' | 'here' | 'start'

interface Props {
  initialLink?: string | undefined
  revision: number
  onPick: () => void
  onClose: () => void
  queue?: ReturnType<typeof useUpNext>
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
  const [query, setQuery] = useState(() =>
    initialLink ? { text: initialLink } : null,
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
  const shortParts =
    candidate &&
    candidate.parts.length <= 3 &&
    candidate.parts.every(p => p.label.length <= 14)
  const choosePart = (id: string) => {
    setPartId(id)
    setError('')
  }
  const choosing = input === undefined
  useVideoPaste(!confirming, edit)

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
    const target = candidate
      ? panel.current?.querySelector('.source-confirm')
      : panel.current
    target?.scrollIntoView?.({ block: 'nearest' })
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
    const timer = setTimeout(async () => {
      const link = pickerLink(query.text)
      if (!link.success) {
        setError(link.error)
        return
      }
      const saved = 'videoId' in link && findSaved(link)
      if (saved) {
        showPreview(saved, link.partId)
        return
      }
      setChecking(true)
      try {
        const result = await identifyVideo(socket, link)
        if (!current) return
        if (!result.success) return setError(result.error)
        showCandidate(result.candidate)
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

  function showPreview(
    video: VideoPreview,
    selected: string,
    candidateId?: string,
  ) {
    setError('')
    setPreview({ candidate: video, candidateId })
    setEpisodeIndex(undefined)
    setPartId(previous =>
      video.parts.some(item => item.id === previous) ? previous : selected,
    )
  }

  function showCandidate({
    candidateId,
    selectedPartId,
    ...video
  }: VideoCandidate) {
    showPreview(video, selectedPartId, candidateId)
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
  async function confirm(mode: WatchMode) {
    if (!socket?.connected || !candidate || !part || confirming) return
    const current = () =>
      panel.current && useAppStore.getState().media.revision === revision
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
        if (!fresh.success) return setError(fresh.error)
        const target = collection?.episodes[start]
        const latest = fresh.candidate.collection?.episodes[start]
        if (
          (target &&
            (target.videoId !== latest?.videoId ||
              target.cid !== latest.cid ||
              fresh.candidate.collection?.index !== collection?.index)) ||
          (!collection && mode !== 'single' && fresh.candidate.collection)
        ) {
          showCandidate(fresh.candidate)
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
        if (result.code === 'invalid_media') setPreview(undefined)
        setError(result.error)
      }
    } catch {
      if (current()) setError('无法确认选片，请检查房间连接')
    } finally {
      if (current()) setAction(null)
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
            onPick()
          }}
        />
      ) : candidate && part && title ? (
        <article className="source-result">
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
          {collection && (
            <>
              <span className="source-collection">{collection.title}</span>
              <EpisodePicker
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
          {multiple && (
            <>
              {replacing && (
                <p className="text-muted text-xs">
                  换片或连播会清除原字幕并结束当前分享。
                </p>
              )}
              <div className="source-run" role="group" aria-label="连续播放">
                <span>{collection ? '播至末集' : '播至 P' + count}</span>
                {index > 0 && index < count - 1 && (
                  <button
                    type="button"
                    disabled={!connected || confirming}
                    onClick={() => confirm('here')}
                  >
                    {action === 'here'
                      ? '正在加载…'
                      : '从' + number(index) + '连播'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={!connected || confirming}
                  onClick={() => confirm('start')}
                >
                  {action === 'start' ? '加载中…' : '从头连播'}
                </button>
              </div>
            </>
          )}
          {candidate.provider.id === 'youtube' && (
            <p className="text-muted text-xs">
              使用 YouTube 官方播放器和字幕，成员需能访问 YouTube 并点击跟随。
            </p>
          )}
          <div
            className={
              'source-confirm' +
              (queue ? ' with-queue' : '') +
              (multiple ? ' single-choice' : '')
            }
          >
            <span>
              {inRoom
                ? '已在房间'
                : multiple
                  ? '仅' + number(index)
                  : replacing
                    ? '确认换片后全员从头暂停，清除原字幕并结束文件分享。'
                    : '确认后全员加载，等你开播'}
            </span>
            {!inRoom && queue && movie && (
              <Button
                type="button"
                disabled={!!queued || confirming || !connected}
                onClick={() => {
                  queue.add(movie)
                  onClose()
                }}
              >
                {queued ? '已在待播' : '加入待播'}
              </Button>
            )}
            {!inRoom && (
              <Button
                type="button"
                variant="primary"
                disabled={confirming || !connected}
                onClick={() => confirm('single')}
              >
                {action === 'single'
                  ? '正在确认…'
                  : replacing
                    ? '确认换片'
                    : '放入房间'}
              </Button>
            )}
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
            {error && (
              <button
                type="submit"
                className="text-action text-ready min-h-11"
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
