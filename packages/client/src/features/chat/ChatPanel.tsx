import { memo, useContext, useLayoutEffect, useRef, useState } from 'react'
import { ChatPreviewContext } from '@/features/player/useSourcePicker'
import { parseBilibili, parseVideoLink } from '@local-party/shared/videoLinks'
import { useAppStore } from '@/stores/useAppStore'
import { ShareCard } from '@/features/transfer/ShareCard'
import { createRandomId } from '@/utils/randomId'
import { MAX_CONTENT_LEN, type ChatMessage } from '@local-party/shared'

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

function ChatPreview({
  message,
}: {
  message: Extract<ChatMessage, { type: 'text' }>
}) {
  const preview = useContext(ChatPreviewContext)
  const text = message.content.trim()
  if (
    preview === null ||
    !/^https?:\/\/\S+$/i.test(text) ||
    text.match(/https?:\/\//gi)?.length !== 1
  )
    return null
  const link = parseVideoLink(text)
  if (
    !link.success ||
    (link.provider.id === 'bilibili' && !parseBilibili(link.url).success)
  )
    return null
  return (
    <button
      type="button"
      className="text-action text-ready mt-1 flex min-h-10 items-center text-sm"
      aria-disabled={preview.disabled}
      onClick={() => {
        if (!preview.disabled) preview.open(message.content, message.id)
      }}
    >
      预览影片
    </button>
  )
}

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
        <ChatPreview message={message} />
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
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el) return
    const move = () => {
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
        if (el.clientHeight)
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
          own={message.type === 'text' && message.memberId === memberId}
        />
      ))}
    </div>
  )
}

interface ComposerProps {
  followRef: React.RefObject<boolean>
}

function ChatComposer({ followRef }: ComposerProps) {
  const input = useRef<HTMLInputElement>(null)
  const [hasText, setHasText] = useState(false)
  const pendingGuard = useRef(false)
  const composing = useRef(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const retry = useRef<{ id: string; content: string } | null>(null)
  const socket = useAppStore(s => s.socket)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault()
    const draft = input.current?.value ?? ''
    if (
      !draft.trim() ||
      !socket?.connected ||
      !connected ||
      pendingGuard.current ||
      composing.current
    )
      return
    pendingGuard.current = true
    followRef.current = true
    const data =
      retry.current?.content === draft
        ? retry.current
        : { id: createRandomId(), content: draft }
    retry.current = data
    setPending(true)
    setFailed(false)
    try {
      const reply = await socket.timeout(5000).emitWithAck('send_message', data)
      if (!reply.success) throw new Error('Message not confirmed')
      retry.current = null
      if (input.current?.value === data.content) {
        input.current.value = ''
        setHasText(false)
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
      <div className="relative flex items-center gap-2">
        <input
          type="text"
          aria-label="聊天消息"
          maxLength={MAX_CONTENT_LEN}
          ref={input}
          onChange={e => setHasText(Boolean(e.currentTarget.value.trim()))}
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
          placeholder="聊点什么..."
          className="bg-raised text-body placeholder:text-muted focus:ring-accent min-w-0 flex-1 rounded-xl py-3 pr-12 pl-4 outline-none focus:ring-2 md:text-sm"
        />
        <button
          type="submit"
          aria-label="发送消息"
          disabled={!hasText || !connected || pending}
          className="bg-accent text-on-accent hover:bg-accent disabled:text-disabled absolute right-2 rounded-lg p-2 transition-colors disabled:bg-transparent"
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
      {failed && (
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
