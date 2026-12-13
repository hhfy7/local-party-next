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
import type { useSourcePicker } from '@/features/player/useSourcePicker'
import { selectFromLink } from '@/features/player/onlineSelection'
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
  busy: boolean
  setBusy: (value: boolean) => void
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
    revision: number
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const revision = useAppStore(s => s.media.revision)
  const connected = useAppStore(s => s.connected)
  const confirming = selection?.id ?? null
  if (
    selection &&
    (selection.revision !== revision || !host || host.disabled || !connected)
  )
    setSelection(null)
  const confirm = useCallback(
    (id: string | null) => setSelection(id ? { id, revision } : null),
    [revision],
  )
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

function ChatCover({ src }: { src: string | undefined }) {
  const controls = useContext(ControlsContext)
  const ref = useRef<HTMLButtonElement>(null)
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState(false)
  const enabled = controls?.covers
  useEffect(() => {
    const button = ref.current
    if (!enabled || !button || visible || failed) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setVisible(true)
    })
    observer.observe(button)
    return () => observer.disconnect()
  }, [enabled, visible, failed])
  if (!src)
    return (
      <div className="source-cover">
        <ControlIcon name="film" />
      </div>
    )
  return (
    <button
      ref={ref}
      type="button"
      className="source-cover"
      onClick={controls?.toggleCovers}
      aria-label={enabled ? '关闭聊天外部封面' : '显示封面'}
      title={enabled ? '关闭聊天外部封面' : '允许本机从图片站加载聊天封面'}
    >
      {enabled ? (
        failed ? (
          <ControlIcon name="film" />
        ) : (
          visible && (
            <img
              alt=""
              src={src}
              referrerPolicy="no-referrer"
              onError={() => setFailed(true)}
            />
          )
        )
      ) : (
        <>
          <ControlIcon name="film" />
          显示封面
        </>
      )}
    </button>
  )
}

function RecommendationActions({
  message,
  video,
  controls,
  host,
}: {
  message: RecommendationMessage
  video: VideoSummary
  controls: Controls
  host: Host
}) {
  const { id, provider } = message
  const { videoId, part, multiple } = video
  const { queue, open } = host
  const { confirming, confirm, busy, setBusy } = controls
  const source = useAppStore(s => s.media.source)
  const transferring = useAppStore(s => s.messages.some(isActiveShare))
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const link = { provider, videoId, partId: part.id }
  const queued = queuedEntry(queue.items, link)
  const current =
    source?.kind === 'online' &&
    source.provider.id === provider.id &&
    source.videoId === videoId &&
    source.part.id === part.id
  const checking = !!source && confirming === id
  const [error, setError] = useState('')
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
  const disabled = busy || !connected || host.disabled
  const returnFocus = useRef(false)
  useLayoutEffect(() => {
    if (checking) {
      cancel.current?.focus({ preventScroll: true })
      cancel.current?.parentElement?.scrollIntoView?.({ block: 'nearest' })
    } else if (returnFocus.current) {
      returnFocus.current = false
      choose.current?.focus({ preventScroll: true })
    }
  }, [checking])
  const dismiss = useCallback(() => {
    returnFocus.current = true
    confirm(null)
    setError('')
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
    setError('')
    if (source && !checking) {
      confirm(id)
      return
    }
    setBusy(true)
    try {
      const result = await selectFromLink(link, id)
      if (!result) return
      if (!result.success) {
        setError(result.error)
        return
      }
      if (queued) queue.remove(queued)
      confirm(null)
    } catch {
      setError('无法确认选片，请检查房间连接')
    } finally {
      setBusy(false)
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
        partLabel: provider.id === 'youtube' ? '视频' : '分 P',
        incomplete: multiple,
        ...(video.coverUrl && { coverUrl: video.coverUrl }),
      },
    })
  }
  const summary = (movie?: ReturnType<typeof selectedMovie>) => (
    <RecommendationSummary
      title={movie?.video.title ?? video.title}
      cover={movie ? movie.video.coverUrl : video.coverUrl}
      provider={provider.name}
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
      <div className="recommend-actions">
        {checking ? (
          <>
            <Button
              variant="quiet"
              ref={cancel}
              disabled={busy}
              onClick={dismiss}
            >
              取消
            </Button>
            <Button variant="primary" disabled={disabled} onClick={select}>
              {busy ? '正在确认…' : '确认换片'}
            </Button>
          </>
        ) : (
          <>
            {multiple && (
              <button
                ref={episodes}
                className="recommend-episodes text-action text-ready mr-auto"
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
              <span className="text-muted text-sm">已在房间</span>
            ) : (
              <>
                <Button
                  disabled={!!queued || busy || !connected}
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
                  {source ? '换片' : '放入房间'}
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
  provider: string
  part: VideoSummary['part']
  multiPart: boolean
}) {
  const covers = useContext(ControlsContext)?.covers
  return (
    <div className="source-summary">
      <ChatCover key={String(covers) + cover} src={cover} />
      <div className="min-w-0">
        <h3>{title}</h3>
        <p className="text-muted mt-1 text-xs">
          <b className="text-ready">{provider}</b>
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
  const connected = useAppStore(s => s.connected)
  const revision = useAppStore(s => s.media.revision)
  const video = state.status === 'ready' ? state.video : null
  // Desktop Bilibili shares often omit the app suffix. Keep actual comments.
  const duplicateTitle =
    video && (appTitle || content === '【' + video.title + '】')
  return (
    <article
      className="recommendation"
      aria-label="影片推荐"
      aria-busy={state.status === 'loading'}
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
            key={revision}
            video={video}
            message={message}
            controls={controls}
            host={controls.host}
          />
        ) : (
          <RecommendationSummary
            title={video.title}
            cover={video.coverUrl}
            provider={provider.name}
            part={video.part}
            multiPart={video.multiPart}
          />
        )
      ) : state.status === 'loading' ? (
        <div className="source-summary text-muted text-sm">
          <div className="source-cover" />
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
