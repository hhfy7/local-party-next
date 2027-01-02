import { MemberName } from '@/components/ui/MemberName'
import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { motionAllowed, playFeedback } from '@/components/ui/motion'
import { Recommendation } from './Recommendation'
import {
  chatContent,
  containsInviteToken,
  videoShare,
  inputUrl,
  multipleLinks,
} from '@local-party/shared/videoLinks'
import { useAppStore } from '@/stores/useAppStore'
import { ShareCard } from '@/features/transfer/ShareCard'
import { createRandomId } from '@/utils/randomId'
import { MAX_CONTENT_LEN, type ChatMessage } from '@local-party/shared'
import './chat.css'

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

const Message = memo(function Message({
  message,
  own,
}: {
  message: ChatMessage
  own: boolean
}) {
  const time = timeFormat.format(message.timestamp)
  if (message.type === 'share')
    return <ShareCard message={message} time={time} />
  const stamp = (
    <time dateTime={new Date(message.timestamp).toISOString()}>{time}</time>
  )
  if (message.type === 'system') {
    return (
      <div className="chat-system">
        {stamp}
        <b>
          <MemberName name={message.username} alias={message.alias} />
        </b>
        <span>{message.content}</span>
      </div>
    )
  }
  return (
    <div className="chat-message" data-message-id={message.id} data-own={own}>
      <div className="chat-byline">
        <b>
          <MemberName
            name={own ? '我' : message.username}
            alias={message.alias}
          />
        </b>
        {stamp}
      </div>
      {message.type === 'recommendation' ? (
        <Recommendation message={message} own={own} />
      ) : (
        <p className="chat-bubble">{message.content}</p>
      )}
    </div>
  )
})

interface MessageHistory {
  requestId: string | null
  ids: Set<string>
}

type ChatHints = { emptyHint?: string | undefined }

function MessageList({ followRef, emptyHint }: ComposerProps & ChatHints) {
  const messages = useAppStore(s => s.messages)
  const requestId = useAppStore(s => s.requestId)
  const previous = useRef<MessageHistory | null>(null)
  const memberId = useAppStore(s => s.currentUser?.clientId)
  const scroll = useRef<HTMLDivElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const size = useRef({ width: 0, height: 0, top: 0, content: 0 })

  const follow = useCallback(() => {
    const el = scroll.current
    if (!el) return
    const {
      clientWidth: width,
      clientHeight: height,
      scrollTop: top,
      scrollHeight: content,
    } = el
    // A feed resize may run between a reader scrolling up and the scroll
    // event. Rotation or collapsing the old share card can also clamp
    // scrollTop without the reader moving away from the bottom.
    if (
      width === size.current.width &&
      height === size.current.height &&
      content >= size.current.content &&
      top < size.current.top &&
      content - top - height >= 48
    )
      followRef.current = false
    size.current = { width, height, top, content }
    // These cards keep the controls or the report in view themselves.
    if (
      !followRef.current ||
      el.querySelector(
        '[data-source-picker], .share-report, .recommendation[data-selecting]',
      )
    )
      return
    el.scrollTop = content
    size.current.top = el.scrollTop
  }, [followRef])

  useLayoutEffect(() => {
    const observer = new ResizeObserver(follow)
    if (scroll.current) observer.observe(scroll.current)
    if (feed.current) observer.observe(feed.current)
    return () => observer.disconnect()
  }, [follow])

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { requestId, ids: new Set(messages.map(m => m.id)) }
    if (!messages.length) followRef.current = true
    follow()

    // Only animate real arrivals while visible. A reconnect replaces history,
    // and a hidden tab or an update to an existing card must not replay it.
    const el = scroll.current
    const rows = feed.current
    if (
      !el?.clientHeight ||
      !rows ||
      !before ||
      before.requestId !== requestId ||
      !motionAllowed() ||
      el.closest('[inert]')
    )
      return
    const bounds = el.getBoundingClientRect()
    for (const [index, message] of messages.entries()) {
      if (before.ids.has(message.id) || message.type === 'share') continue
      const row = rows.children[index]
      if (!row) continue
      const { top, bottom } = row.getBoundingClientRect()
      if (
        bottom <= Math.max(0, bounds.top) ||
        top >= Math.min(window.innerHeight, bounds.bottom)
      )
        continue
      playFeedback(
        row,
        [
          { opacity: 0.12, transform: 'translateY(7px)' },
          { opacity: 1, transform: 'none' },
        ],
        {
          id: 'chat-arrival',
          duration: message.type === 'system' ? 165 : 255,
          easing: 'ease-out',
        },
      )
    }
  }, [messages, requestId, followRef, follow])

  return (
    <div
      aria-label="聊天记录"
      role="log"
      ref={scroll}
      onScroll={event => {
        const el = event.currentTarget
        // Resizing can clamp scrollTop and fire scroll before ResizeObserver.
        // Let the observer preserve the reader's position in that case.
        if (
          !el.clientHeight ||
          // A delayed event from follow() can arrive after the new card grows.
          el.scrollTop === size.current.top ||
          el.clientHeight !== size.current.height ||
          el.clientWidth !== size.current.width
        )
          return
        size.current.top = el.scrollTop
        followRef.current =
          el.scrollHeight - el.scrollTop - el.clientHeight < 48
      }}
    >
      <div className="chat-feed" ref={feed}>
        {messages.length === 0 && (
          <div className="chat-empty">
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
            {emptyHint ?? '聊聊天，或发 B 站、YouTube 链接推荐视频'}
          </div>
        )}
        {messages.map(message => (
          <Message
            key={message.id}
            message={message}
            own={'memberId' in message && message.memberId === memberId}
          />
        ))}
      </div>
    </div>
  )
}

interface ComposerProps {
  followRef: React.RefObject<boolean>
}

function ChatComposer({ followRef }: ComposerProps) {
  const [draft, setDraft] = useState('')
  const [plain, setPlain] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const content = chatContent(draft)
  const privateInvite = containsInviteToken(draft)
  const share = content && !privateInvite && videoShare(draft)
  const recommendation = share && !plain ? inputUrl(share.link) : undefined
  const hint = multipleLinks(draft)
    ? '多个链接将按文字发送，请单独推荐'
    : /https?:\/\//i.test(draft)
      ? '按普通文字发送，内容对全房可见'
      : ''
  const pendingGuard = useRef(false)
  const composing = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const shortened = content && content !== draft.trim()
  const alert = privateInvite
    ? '免密邀请仅供私下分享，请勿发到房间聊天'
    : content === null
      ? '消息超过 ' + MAX_CONTENT_LEN + ' 字，请精简内容或检查视频链接'
      : error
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
      privateInvite ||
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
    setError('')
    try {
      const reply = await socket.timeout(5000).emitWithAck('send_message', data)
      if (!reply.success && reply.retryAfterSeconds) {
        setError(
          field.current?.value === draft
            ? '发送过快，草稿已保留，请在 ' +
                reply.retryAfterSeconds +
                ' 秒后重试'
            : '上一条因发送过快未发出',
        )
        return
      }
      if (!reply.success) throw new Error('Message not confirmed')
      retry.current = null
      if (field.current?.value === draft && !composing.current) {
        setDraft('')
        setPlain(false)
      }
    } catch {
      setError(
        field.current?.value === draft
          ? '发送未确认，草稿已保留，点击发送重试'
          : '上一条消息发送未确认，请查看聊天记录',
      )
    } finally {
      pendingGuard.current = false
      setPending(false)
    }
  }
  return (
    <form onSubmit={handleSend} className="chat-composer">
      {share ? (
        <div className="recommend-intent" data-plain={plain}>
          <span role="status">
            {plain ? '文字消息 · 全房可见' : '推荐给大家 · 不会自动播放'}
          </span>
          <button
            type="button"
            className="text-action"
            disabled={pending}
            onClick={() => {
              setPlain(!plain)
              setError('')
              field.current?.focus({ preventScroll: true })
            }}
          >
            {plain ? '改为推荐' : '仅发文字'}
          </button>
        </div>
      ) : (
        !privateInvite &&
        content !== null &&
        hint && <p className="chat-hint">{hint}</p>
      )}
      <div className="chat-field">
        <input
          ref={field}
          type="text"
          aria-label="聊天消息"
          enterKeyHint="send"
          value={draft}
          aria-invalid={privateInvite || content === null}
          onChange={e => {
            setDraft(e.currentTarget.value)
            setPlain(false)
            setError('')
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
              (event.nativeEvent.isComposing ||
                composing.current ||
                event.nativeEvent.keyCode === 229)
            )
              event.preventDefault()
          }}
          placeholder="聊天，或粘贴链接推荐视频"
        />
        <button
          type="submit"
          aria-label={recommendation ? '发送推荐' : '发送消息'}
          aria-busy={pending}
          disabled={!content || privateInvite || !connected || pending}
          onPointerDown={event => {
            // Keep the software keyboard open while sending another message.
            if (document.activeElement === field.current) event.preventDefault()
          }}
        >
          {recommendation && !pending ? (
            <span className="text-sm font-semibold">推荐</span>
          ) : (
            <svg
              aria-hidden="true"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2.25}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {pending ? (
                <path d="M5 12h.1m7 0h.1m7 0h.1" strokeWidth={3.5} />
              ) : (
                <path d="M12 20V4M5 11l7-7 7 7" />
              )}
            </svg>
          )}
        </button>
      </div>
      {(shortened || alert) && (
        <div className="chat-note">
          {alert && <p role="alert">{alert}</p>}
          {shortened && <p role="status">将发送精简链接 {content}</p>}
        </div>
      )}
      {pending && (
        <span role="status" className="sr-only">
          正在发送
        </span>
      )}
    </form>
  )
}

export const ChatPanel = memo(function ChatPanel({ emptyHint }: ChatHints) {
  const followRef = useRef(true)
  return (
    <div className="chat-panel min-h-0">
      <MessageList followRef={followRef} emptyHint={emptyHint} />
      <ChatComposer followRef={followRef} />
    </div>
  )
})
