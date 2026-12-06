import { memo, useLayoutEffect, useRef, useState } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import { createRandomId } from '@/utils/randomId'
import type { ChatMessage } from '@local-party/shared'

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
  if (message.type === 'system') {
    const highlighted = message.kind === 'transfer'
    return (
      <div
        className={`flex justify-center ${animate ? 'animate-message-in' : ''}`}
      >
        <span
          className={`flex flex-wrap items-center gap-1.5 rounded-xl border px-3 py-1 text-xs ${highlighted ? 'border-indigo-100 bg-indigo-50 text-indigo-700' : 'border-gray-200 bg-gray-100 text-gray-600'}`}
        >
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
        <span className="mb-1 px-1 text-xs font-semibold text-gray-600">
          {message.username}
        </span>
      )}
      <div
        className={`max-w-[85%] rounded-2xl px-4 py-2.5 break-words shadow-sm ${own ? 'rounded-tr-none bg-indigo-600 text-white' : 'rounded-tl-none border border-gray-100 bg-white text-gray-800'}`}
      >
        <span>{message.content}</span>
        <time
          dateTime={new Date(message.timestamp).toISOString()}
          className={`mt-1 block text-right text-[10px] ${own ? 'text-white' : 'text-gray-600'}`}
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
        <div className="flex h-full flex-col items-center justify-center gap-2 text-gray-600">
          <span className="text-3xl" aria-hidden="true">
            👋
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
  canShare: boolean
  onShare: () => void
  followRef: React.RefObject<boolean>
}

function ChatComposer({ canShare, onShare, followRef }: ComposerProps) {
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const retry = useRef<{ id: string; content: string } | null>(null)
  const isHost = useAppStore(
    s => !!s.currentUser && s.currentUser.id === s.hostId,
  )
  const socket = useAppStore(s => s.socket)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!draft.trim() || !socket?.connected || !connected || pending) return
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
      setDraft(current => (current === data.content ? '' : current))
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }
  return (
    <form
      onSubmit={handleSend}
      className="shrink-0 border-t border-gray-100 bg-white p-4"
    >
      <div className="relative flex items-center gap-2">
        {isHost && (
          <button
            type="button"
            onClick={onShare}
            disabled={!canShare || !connected}
            aria-label="分享当前视频给成员"
            title={canShare ? '分享当前视频给成员' : '请先选择本地视频文件'}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-700 transition-colors hover:bg-indigo-100 active:scale-95 disabled:bg-gray-100 disabled:text-gray-400"
          >
            <svg
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
              />
            </svg>
          </button>
        )}
        <input
          type="text"
          aria-label="聊天消息"
          maxLength={200}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && event.nativeEvent.isComposing)
              event.preventDefault()
          }}
          placeholder="聊点什么..."
          className="min-w-0 flex-1 rounded-full bg-gray-100 py-3 pr-12 pl-5 text-gray-900 outline-none placeholder:text-gray-600 focus:ring-2 focus:ring-indigo-600 md:text-sm"
        />
        <button
          type="submit"
          aria-label="发送消息"
          disabled={!draft.trim() || !connected || pending}
          className="absolute right-2 rounded-full bg-indigo-600 p-2 text-white transition-colors hover:bg-indigo-700 disabled:bg-transparent disabled:text-gray-400"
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
              d="M5 12h14M12 5l7 7-7 7"
            />
          </svg>
        </button>
      </div>
      {failed && (
        <p role="alert" className="mt-1 text-xs text-red-700">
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

export const ChatPanel = memo(function ChatPanel({
  className,
  canShare,
  onShare,
}: {
  className: string
  canShare: boolean
  onShare: () => void
}) {
  const followRef = useRef(true)
  return (
    <div className={`min-h-0 flex-col bg-gray-50 ${className}`}>
      <MessageList followRef={followRef} />
      <ChatComposer
        canShare={canShare}
        onShare={onShare}
        followRef={followRef}
      />
    </div>
  )
})
