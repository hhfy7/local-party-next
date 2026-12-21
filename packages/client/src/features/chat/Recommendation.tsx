import {
  isExternalSite,
  type VideoSiteId,
} from '@local-party/shared/videoLinks'
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  formatDuration,
  isActiveShare,
  type RecommendationMessage,
  type VideoSummary,
} from '@local-party/shared'
import { videoUrl } from '@local-party/shared/videoLinks'
import { playFeedback } from '@/components/ui/motion'
import { Button } from '@/components/ui/CinemaUI'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'
import { allowChatCovers, saveChatCovers } from '@/utils/storage'
import {
  queuedEntry,
  queuedPreview,
  type useUpNext,
  type selectedMovie,
} from '@/features/player/useUpNext'
import { SourcePicker } from '@/features/player/SourcePicker'
import { VideoCover } from '@/features/player/VideoCover'
import type { useSourcePicker } from '@/features/player/useSourcePicker'
import {
  canPublish,
  publicationIntent,
  type Publication,
} from '@/features/player/localMedia'
import {
  OnlineSelection,
  selectFromLink,
} from '@/features/player/onlineSelection'
import {
  prepareCoverTransition,
  sameEpisode,
  uniqueRecommendation,
  watchCoverTransitions,
} from './coverTransition'
import { inChatView, revealChoice } from './recommendationMotion'
import './recommendation.css'

interface Host {
  open: (url: string, id: string) => void
  active: ReturnType<typeof useSourcePicker>['active']
  close: () => void
  queue: ReturnType<typeof useUpNext>
  disabled: boolean
}
interface Controls {
  host: Host | null
  confirming: string | null
  confirm: (id: string | null) => void
  busy: string | null
  setBusy: (id: string | null) => void
  covers: boolean
  toggleCovers: () => void
}
const ControlsContext = createContext<Controls | null>(null)

export function Recommendations({
  host,
  children,
}: {
  host: Host | null
  children: ReactNode
}) {
  const [covers, setCovers] = useState(allowChatCovers)
  const [selection, setSelection] = useState<{
    id: string
    intent: Publication
  } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(watchCoverTransitions, [])
  const valid = useAppStore(s => !selection || canPublish(selection.intent, s))
  const confirming = selection?.id ?? null
  if (selection && (!valid || !host || host.disabled)) setSelection(null)
  const confirm = useCallback((id: string | null) => {
    setSelection(
      id ? { id, intent: publicationIntent(useAppStore.getState()) } : null,
    )
  }, [])
  function toggleCovers() {
    saveChatCovers(!covers)
    setCovers(!covers)
  }
  return (
    <ControlsContext.Provider
      value={{ host, confirming, confirm, busy, setBusy, covers, toggleCovers }}
    >
      {children}
    </ControlsContext.Provider>
  )
}

function ChatCover({
  src,
  external,
}: {
  src: string | undefined
  external: boolean
}) {
  const controls = useContext(ControlsContext)
  const ref = useRef<HTMLButtonElement>(null)
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState(false)
  const enabled = controls?.covers
  useEffect(() => {
    const button = ref.current
    if (!enabled || !button || visible) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (
          entry?.isIntersecting &&
          entry.intersectionRatio > 0 &&
          !button.closest('[inert]')
        )
          setVisible(true)
      },
      { threshold: [0.01, 1] },
    )
    observer.observe(button)
    return () => observer.disconnect()
  }, [enabled, visible])
  if (!src || (failed && enabled))
    return <VideoCover src={undefined} hideMissing={external} />
  return (
    <button
      ref={ref}
      type="button"
      className="recommend-cover"
      onClick={controls?.toggleCovers}
      aria-label={enabled ? '关闭聊天外部封面' : '显示封面'}
      title={enabled ? '关闭聊天外部封面' : '允许本机从图片站加载聊天封面'}
    >
      {enabled ? (
        <VideoCover
          src={visible ? src : undefined}
          hideMissing={external && visible}
          onFailure={() => setFailed(external)}
        />
      ) : (
        <span className="source-cover">
          <ControlIcon name="film" />
          显示封面
        </span>
      )}
    </button>
  )
}

function ScreeningStatus({ host }: { host: boolean }) {
  const playing = useAppStore(
    s =>
      s.connected &&
      !!s.hostId &&
      s.currentUser?.id === s.socket?.id &&
      s.media.playback?.state === 'playing',
  )
  return (
    <span className="recommend-current">
      <ControlIcon name="check" />
      {host && <span>已在房间</span>}
      {playing ? <span>本场正在看</span> : !host && '本场已选中'}
    </span>
  )
}

function RecommendationActions({
  message,
  video,
  controls,
  host,
  current,
}: {
  message: RecommendationMessage
  video: VideoSummary
  controls: Controls
  host: Host
  current: boolean
}) {
  const { selectVideo } = useContext(OnlineSelection)
  const { id, provider } = message
  const { videoId, part, multiple } = video
  const { queue, open } = host
  const { confirming, confirm, busy, setBusy } = controls
  const source = useAppStore(s => s.media.source)
  const revision = useAppStore(s => s.media.revision)
  const transferring = useAppStore(s => s.messages.some(isActiveShare))
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const link = { provider, videoId, partId: part.id }
  const queued = queuedEntry(queue.items, link)
  const checking = !!source && confirming === id
  const [failure, setFailure] = useState<{ text: string; revision: number }>()
  const error = failure?.revision === revision && failure.text
  const actions = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const choose = useRef<HTMLButtonElement>(null)
  const episodes = useRef<HTMLButtonElement>(null)
  const editing = host.active?.messageId === id
  const wasEditing = useRef(false)
  useLayoutEffect(() => {
    if (
      wasEditing.current &&
      !editing &&
      document.activeElement === document.body
    )
      episodes.current?.focus({ preventScroll: true })
    wasEditing.current = editing
  }, [editing])
  const disabled = !!busy || !connected || host.disabled
  useLayoutEffect(() => {
    if (!checking && !error) return
    const row = actions.current
    const log = row?.closest('[role="log"]')
    if (!row || !log) return
    const reveal = () => {
      if (!log.clientHeight) return
      const card = row.closest('article')
      const target =
        card && card.clientHeight + 12 <= log.clientHeight ? card : row
      const area = target.getBoundingClientRect()
      const bounds = log.getBoundingClientRect()
      if (area.bottom > bounds.bottom)
        log.scrollTop += area.bottom - bounds.bottom + 6
      else if (area.top < bounds.top) log.scrollTop += area.top - bounds.top - 6
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(log)
    return () => observer.disconnect()
  }, [checking, error])
  const returnFocus = useRef(false)
  useLayoutEffect(() => {
    if (checking) {
      cancel.current?.focus({ preventScroll: true })
      return revealChoice(cancel.current, true)
    }
    if (!returnFocus.current) return
    returnFocus.current = false
    choose.current?.focus({ preventScroll: true })
    return revealChoice(choose.current, false)
  }, [checking])
  const dismiss = useCallback(() => {
    returnFocus.current = true
    confirm(null)
    setFailure(undefined)
  }, [confirm])
  useEffect(() => {
    if (!checking || busy) return
    function escape(e: KeyboardEvent) {
      if (
        e.key === 'Escape' &&
        !e.isComposing &&
        !document.querySelector('dialog[open],:popover-open') &&
        !document.fullscreenElement
      )
        dismiss()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [checking, busy, dismiss])
  async function select() {
    if (disabled || current) return
    setFailure(undefined)
    if (source && !checking) {
      confirm(id)
      return
    }
    setBusy(id)
    const clear = prepareCoverTransition(
      actions.current?.closest('article') ?? null,
      link,
    )
    try {
      const result = await selectFromLink(selectVideo, link, id)
      if (!result) return
      if (!result.success) {
        setFailure({ text: result.error, revision })
        return
      }
      if (queued) queue.remove(queued)
      confirm(null)
    } catch {
      setFailure({ text: '无法确认选片，请检查房间连接', revision })
    } finally {
      clear()
      setBusy(null)
    }
  }
  function enqueue() {
    const saved = queuedPreview(queue.items, link)
    queue.add({
      kind: 'online',
      part,
      video: saved ?? {
        provider,
        videoId,
        title: video.title,
        parts: [part],
        partLabel: provider.id === 'bilibili' ? '分 P' : '视频',
        incomplete: multiple,
        ...(video.coverUrl && { coverUrl: video.coverUrl }),
      },
    })
  }
  const summary = (movie?: ReturnType<typeof selectedMovie>) => (
    <RecommendationSummary
      title={movie?.video.title ?? video.title}
      cover={movie ? movie.video.coverUrl : video.coverUrl}
      provider={provider}
      part={movie?.part ?? part}
      multiPart={movie ? movie.video.parts.length > 1 : video.multiPart}
    />
  )
  if (editing && host.active?.link)
    return (
      <SourcePicker
        initialLink={host.active.link}
        revision={host.active.revision}
        queue={queue}
        chatSummary={summary}
        onClose={host.close}
      />
    )
  return (
    <>
      {summary()}
      {checking && (
        <p className="recommend-warning">
          换片后所有人从头暂停，清除原字幕。
          {transferring && '当前文件邀请和传输将结束。'}
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      <div ref={actions} className="recommend-actions">
        {checking ? (
          <>
            <Button
              variant="quiet"
              ref={cancel}
              disabled={!!busy}
              onClick={dismiss}
            >
              取消
            </Button>
            <Button variant="primary" disabled={disabled} onClick={select}>
              {busy === id ? '正在确认…' : '确认换片'}
            </Button>
          </>
        ) : (
          <>
            {multiple && (
              <button
                ref={episodes}
                className="recommend-episodes text-action mr-auto"
                disabled={disabled}
                onClick={() => {
                  confirm(null)
                  open(videoUrl(link), id)
                }}
              >
                选集
                <ControlIcon name="chevron" />
              </button>
            )}
            {current ? (
              <ScreeningStatus host />
            ) : (
              <>
                <Button
                  disabled={!!queued || !!busy || !connected}
                  onClick={enqueue}
                >
                  {queued ? '已在待播' : '加入待播'}
                </Button>
                <Button
                  ref={choose}
                  variant="primary"
                  disabled={disabled}
                  onClick={select}
                >
                  {busy === id ? '正在确认…' : source ? '换片' : '放入房间'}
                </Button>
              </>
            )}
          </>
        )}
      </div>
    </>
  )
}

function RecommendationSummary({
  title,
  cover,
  provider,
  part,
  multiPart,
}: {
  title: string
  cover: string | undefined
  provider: { id: VideoSiteId; name: string }
  part: VideoSummary['part']
  multiPart: boolean
}) {
  const covers = useContext(ControlsContext)?.covers
  return (
    <div className="source-summary">
      <ChatCover
        external={isExternalSite(provider.id)}
        key={String(covers) + cover}
        src={cover}
      />
      <div className="min-w-0">
        <h3>{title}</h3>
        <p className="text-muted mt-1 text-xs">
          <b>{provider.name}</b>
          {multiPart && ' · ' + part.label}
          {part.durationSeconds > 0 &&
            ' · ' + formatDuration(part.durationSeconds)}
        </p>
      </div>
    </div>
  )
}

export function Recommendation({
  message,
}: {
  message: RecommendationMessage
}) {
  const { state, provider, videoId, content, appTitle } = message
  const controls = useContext(ControlsContext)
  const socket = useAppStore(s => s.socket)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const video = state.status === 'ready' ? state.video : null
  const current = useAppStore(
    s =>
      !!video &&
      sameEpisode(s.media.source, {
        provider,
        videoId: video.videoId,
        partId: video.part.id,
      }),
  )
  const card = useRef<HTMLElement>(null)
  const requestId = useAppStore(s => s.requestId)
  const previous = useRef({ requestId, current, status: state.status })
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { requestId, current, status: state.status }
    if (!video || !connected || before.requestId !== requestId) return
    if (before.status === 'loading') {
      const summary = card.current?.querySelector('.source-summary')
      if (!inChatView(summary)) return
      return playFeedback(
        summary,
        [
          { opacity: 0.2, transform: 'translateY(5px)' },
          { opacity: 1, transform: 'none' },
        ],
        { id: 'recommend-ready', duration: 235, easing: 'ease-out' },
      )
    }
    if (!current || before.current) return
    const status = card.current?.querySelector('.recommend-current')
    if (!inChatView(status)) return
    const { media, messages } = useAppStore.getState()
    const series = media.source?.kind === 'online' && media.source.series
    if (series && series.startRevision !== media.revision) return
    const link = { provider, videoId: video.videoId, partId: video.part.id }
    if (uniqueRecommendation(messages, link)?.id !== message.id) return
    return playFeedback(
      status,
      [
        { opacity: 0.2, transform: 'translateY(6px) scale(.94)' },
        {
          opacity: 1,
          transform: 'translateY(-1px) scale(1.025)',
          offset: 0.72,
        },
        { opacity: 1, transform: 'none' },
      ],
      { id: 'recommend-selected', duration: 360, easing: 'ease-out' },
    )
  }, [requestId, current, state.status, connected, video, provider, message.id])
  const pending = controls?.busy === message.id
  const editing = controls?.host?.active?.messageId === message.id
  // Desktop Bilibili shares often omit the app suffix. Keep actual comments.
  const duplicateTitle =
    video && (appTitle || content === '【' + video.title + '】')
  return (
    <article
      ref={card}
      className="recommendation"
      aria-label="影片推荐"
      aria-busy={state.status === 'loading' || pending}
      data-current={(current && !editing) || undefined}
      data-selecting={
        pending || controls?.confirming === message.id || undefined
      }
    >
      {content && !duplicateTitle && (
        <p className="text-sm">
          {appTitle && '分享文案 · '}
          {content}
        </p>
      )}
      {video ? (
        controls?.host ? (
          <RecommendationActions
            current={current}
            video={video}
            message={message}
            controls={controls}
            host={controls.host}
          />
        ) : (
          <>
            <RecommendationSummary
              title={video.title}
              cover={video.coverUrl}
              provider={provider}
              part={video.part}
              multiPart={video.multiPart}
            />
            {current && <ScreeningStatus host={false} />}
          </>
        )
      ) : state.status === 'loading' ? (
        <div className="source-summary text-muted text-sm">
          <VideoCover
            src={undefined}
            hideMissing={isExternalSite(provider.id)}
          />
          <span>正在加载影片信息…</span>
        </div>
      ) : (
        state.status === 'failed' && (
          <>
            <p className="text-muted text-xs">
              {provider.name}
              {videoId && ' · ' + videoId}
              {message.partId?.startsWith('p') &&
                ' · ' + message.partId.toUpperCase()}
            </p>
            <div className="flex items-center justify-between gap-2 text-sm">
              <p className="text-danger">
                {state.error}
                {controls?.host &&
                  state.providerUnavailable &&
                  provider.id === 'youtube' &&
                  ' 暂不支持 YouTube 播放。'}
              </p>
              <Button
                disabled={!connected}
                onClick={() => socket?.emit('retry_recommendation', message.id)}
              >
                重试
              </Button>
            </div>
          </>
        )
      )}
    </article>
  )
}
