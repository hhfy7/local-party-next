import { memo, useLayoutEffect, useRef, useState } from 'react'
import { Recommendation } from './Recommendation'
import {
  chatContent,
  videoShare,
  inputUrl,
  multipleLinks,
} from '@local-party/shared/videoLinks'
import { useAppStore } from '@/stores/useAppStore'
import { ShareCard } from '@/features/transfer/ShareCard'
import { createRandomId } from '@/utils/randomId'
import { MAX_CONTENT_LEN, type ChatMessage } from '@local-party/shared'

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

const Message = memo(function Message({
  message,
  own,
  animate,
}: {
  message: ChatMessage
  own: boolean
  animate: boolean
}) {
  const time = timeFormat.format(message.timestamp)
  if (message.type === 'share')
    return <ShareCard message={message} time={time} />
  if (message.type === 'system') {
    return (
      <div
        className={`flex justify-center ${animate ? 'animate-message-in' : ''}`}
      >
        <span className="text-muted flex flex-wrap items-center gap-1.5 px-2 py-1 text-xs">
          <span className="font-mono text-[10px]">{time}</span>
          {message.username && (
            <span className="font-semibold">{message.username}</span>
          )}
          <span className="break-all">{message.content}</span>
        </span>
      </div>
    )
  }
  if (message.type === 'recommendation')
    return (
      <div
        data-message-id={message.id}
        data-own={own}
        className={animate ? 'animate-message-in' : ''}
      >
        <div className="text-muted mb-1 flex items-center justify-between gap-2 px-1 text-xs">
          <span className="font-semibold">{own ? '我' : message.username}</span>
          <time dateTime={new Date(message.timestamp).toISOString()}>
            {time}
          </time>
        </div>
        <Recommendation message={message} />
      </div>
    )
  return (
    <div
      data-message-id={message.id}
      data-own={own}
      className={`flex flex-col ${animate ? 'animate-message-in' : ''} ${own ? 'items-end' : 'items-start'}`}
    >
      {!own && (
        <span className="text-muted mb-1 px-1 text-xs font-semibold">
          {message.username}
        </span>
      )}
      <div
        className={`max-w-[85%] rounded-2xl px-4 py-2.5 break-words ${own ? 'bg-accent-soft text-accent rounded-tr-none' : 'border-line bg-panel text-body rounded-tl-none border'}`}
      >
        <span>{message.content}</span>
        <time
          dateTime={new Date(message.timestamp).toISOString()}
          className={`mt-1 block text-right text-[10px] ${own ? 'text-accent' : 'text-muted'}`}
        >
          {time}
        </time>
      </div>
    </div>
  )
})

function MessageList({ followRef }: { followRef: React.RefObject<boolean> }) {
  const messages = useAppStore(s => s.messages)
  const [initialIds] = useState(
    () => new Set(messages.map(message => message.id)),
  )
  const memberId = useAppStore(s => s.currentUser?.clientId)
  const scroll = useRef<HTMLDivElement>(null)
  const size = useRef({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el) return
    const move = () => {
      size.current = { width: el.clientWidth, height: el.clientHeight }
      // The picker reveals its own controls. A new message or a resize must
      // not pull the catalogue out from under the host.
      if (el.querySelector('[data-source-picker]')) return
      if (followRef.current || !messages.length) el.scrollTop = el.scrollHeight
    }
    move()
    const observer = new ResizeObserver(move)
    observer.observe(el)
    return () => observer.disconnect()
  }, [messages, followRef])

  return (
    <div
      aria-label="聊天记录"
      role="log"
      ref={scroll}
      className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4"
      onScroll={event => {
        const el = event.currentTarget
        // Resizing can clamp scrollTop and fire scroll before ResizeObserver.
        // Let the observer preserve the reader's position in that case.
        if (
          !el.clientHeight ||
          el.clientHeight !== size.current.height ||
          el.clientWidth !== size.current.width
        )
          return
        followRef.current =
          el.scrollHeight - el.scrollTop - el.clientHeight < 48
      }}
    >
      {messages.length === 0 && (
        <div className="text-muted flex h-full flex-col items-center justify-center gap-2">
          <span className="chat-empty-icon" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <path
                d="M6 8h20v14H15l-6 4v-4H6z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path
                d="M11 15h2m3 0h2m3 0h1"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <span className="text-sm">暂无消息，打个招呼吧！</span>
        </div>
      )}
      {messages.map(message => (
        <Message
          key={message.id}
          message={message}
          animate={!initialIds.has(message.id)}
          own={'memberId' in message && message.memberId === memberId}
        />
      ))}
    </div>
  )
}

interface ComposerProps {
  followRef: React.RefObject<boolean>
}

function ChatComposer({ followRef }: ComposerProps) {
  const [draft, setDraft] = useState('')
  const [plain, setPlain] = useState(false)
  const [used, setUsed] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const content = chatContent(draft)
  const share = !plain && content && videoShare(draft)
  const recommendation = share ? inputUrl(share.link) : undefined
  const hint = multipleLinks(draft)
    ? '多个链接将按文字发送，请单独推荐'
    : plain || /https?:\/\//i.test(draft)
      ? '按普通文字发送，内容对全房可见'
      : !used && !draft
        ? '粘贴哔哩哔哩或 YouTube 链接，推荐给大家'
        : ''
  const pendingGuard = useRef(false)
  const composing = useRef(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const retry = useRef<{ id: string; draft: string; plain: boolean } | null>(
    null,
  )
  const socket = useAppStore(s => s.socket)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault()
    if (
      !content ||
      !socket?.connected ||
      !connected ||
      pendingGuard.current ||
      composing.current
    )
      return
    pendingGuard.current = true
    followRef.current = true
    const attempt =
      retry.current?.draft === draft && retry.current.plain === plain
        ? retry.current
        : { id: createRandomId(), draft, plain }
    retry.current = attempt
    const data =
      share && recommendation
        ? {
            id: attempt.id,
            content: share.comment,
            recommendation,
            ...(share.appTitle && { appTitle: true }),
          }
        : { id: attempt.id, content }
    setPending(true)
    setFailed(false)
    try {
      const reply = await socket.timeout(5000).emitWithAck('send_message', data)
      if (!reply.success) throw new Error('Message not confirmed')
      retry.current = null
      setUsed(true)
      if (field.current?.value === draft) {
        setDraft('')
        setPlain(false)
      }
    } catch {
      setFailed(true)
    } finally {
      pendingGuard.current = false
      setPending(false)
    }
  }
  return (
    <form onSubmit={handleSend} className="chat-composer shrink-0 p-3">
      {share ? (
        <div className="recommend-intent">
          <span>推荐给大家 · {share.link.provider.name}</span>
          <button
            type="button"
            className="text-action"
            disabled={pending}
            onClick={() => {
              setPlain(true)
              field.current?.focus()
            }}
          >
            仅发文字
          </button>
        </div>
      ) : (
        content !== null &&
        hint && <p className="chat-hint text-muted text-xs">{hint}</p>
      )}
      <div className="relative flex items-center gap-2">
        <input
          ref={field}
          type="text"
          aria-label="聊天消息"
          value={draft}
          aria-invalid={content === null}
          onChange={e => {
            setDraft(e.currentTarget.value)
            setPlain(false)
            setFailed(false)
          }}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={() => {
            composing.current = false
          }}
          onKeyDown={event => {
            if (
              event.key === 'Enter' &&
              (event.nativeEvent.isComposing || composing.current)
            )
              event.preventDefault()
          }}
          placeholder="聊天或粘贴链接"
          className="bg-raised text-body placeholder:text-muted focus:ring-accent min-w-0 flex-1 rounded-xl py-3 pr-12 pl-4 outline-none focus:ring-2 md:text-sm"
        />
        <button
          type="submit"
          aria-label={share ? '发送推荐' : '发送消息'}
          disabled={!content || !connected || pending}
          className="bg-accent text-on-accent hover:bg-accent disabled:text-disabled absolute right-0.5 grid size-11 place-items-center rounded-xl transition-colors disabled:bg-transparent"
        >
          <svg
            className="h-5 w-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2.5}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 20V4M5 11l7-7 7 7"
            />
          </svg>
        </button>
      </div>
      {content === null ? (
        <p role="alert" className="text-danger mt-1 text-xs">
          消息超过 {MAX_CONTENT_LEN} 字，请精简内容或检查视频链接
        </p>
      ) : (
        content !== draft.trim() && (
          <p role="status" className="text-muted mt-1 text-xs break-all">
            将发送精简链接 {content}
          </p>
        )
      )}
      {failed && content !== null && (
        <p role="alert" className="text-danger mt-1 text-xs">
          发送未确认，草稿已保留，点击发送重试
        </p>
      )}
      {pending && (
        <span role="status" className="sr-only">
          正在发送
        </span>
      )}
    </form>
  )
}

export const ChatPanel = memo(function ChatPanel() {
  const followRef = useRef(true)
  return (
    <div className="chat-panel min-h-0">
      <MessageList followRef={followRef} />
      <ChatComposer followRef={followRef} />
    </div>
  )
})
