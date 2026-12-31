import { MemberName } from '@/components/ui/MemberName'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import type { User } from '@local-party/shared'
import { memberPlayback } from './memberPlayback'
import { useAppStore } from '@/stores/useAppStore'
import { NameEditor } from './NameEditor'

const display = {
  joining: { tone: 'neutral', text: '正在进房' },
  choosing: { tone: 'neutral', text: '正在选片' },
  waitingForSelection: { tone: 'neutral', text: '等待房主选片' },
  unmatched: { tone: 'neutral', text: '需要同一文件' },
  unknown: { tone: 'neutral', text: '状态待确认' },
  offline: { tone: 'attention', text: '连接中断' },
  failed: { tone: 'attention', text: '加载异常' },
  blocked: { tone: 'attention', text: '等待手动播放' },
  unsupportedRate: { tone: 'attention', text: '不支持当前倍速' },
  firstPlay: { tone: 'attention', text: '等待首播' },
  loading: { tone: 'neutral', text: '加载中' },
  playing: { tone: 'ready', text: '播放中' },
  behind: { tone: 'attention', text: '追赶中' },
  buffering: { tone: 'attention', text: '缓冲等待' },
  ended: { tone: 'ready', text: '已结束' },
  selected: { tone: 'ready', text: '已选片' },
  roomPaused: { tone: 'ready', text: '房间已暂停' },
  paused: { tone: 'attention', text: '临时暂停' },
  waitingForHost: { tone: 'neutral', text: '等待房主' },
  following: { tone: 'ready', text: '跟随房主' },
  ready: { tone: 'ready', text: '可播放' },
}

interface Props {
  children: ReactNode
  onInteract: () => void
  attention: boolean
  arrived: boolean
  user: User
  isHost: boolean
  isMe: boolean
}

function visibleMember(row: HTMLElement | null) {
  const panel = row?.closest('.panel-users')
  if (
    !row ||
    !panel ||
    !row.offsetWidth ||
    row.closest('[inert]') ||
    getComputedStyle(row).visibility !== 'visible' ||
    document.hidden ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
    return false
  const bounds = panel.getBoundingClientRect()
  const rect = row.getBoundingClientRect()
  return (
    rect.bottom > Math.max(bounds.top, 0) &&
    rect.top < Math.min(bounds.bottom, window.innerHeight)
  )
}

export function UserItem({
  children,
  attention,
  arrived,
  user,
  isHost,
  isMe,
  onInteract,
}: Props) {
  const [editing, setEditing] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const row = useRef<HTMLElement>(null)
  const status = useAppStore(s => memberPlayback(user, s))
  const hostViewer = useAppStore(s => s.hostId === s.currentUser?.id)
  const { text, tone } = display[status]
  const info =
    status === 'behind' &&
    user.followDetail?.kind === 'behind' &&
    (isMe || hostViewer)
      ? '约慢 ' + user.followDetail.seconds + ' 秒 · 追赶中'
      : text

  // An async save can resolve just before paint, while the editor is
  // still mounted. Restore on commit unless the user has moved on.
  useLayoutEffect(() => {
    if (editing || !restoreFocus.current) return
    restoreFocus.current = false
    if (document.activeElement === document.body)
      opener.current?.focus({ preventScroll: true })
  }, [editing])

  // Trigger only at the time of arrival. A CSS entrance would replay when
  // switching tabs, reopening the sidebar or returning from fullscreen.
  useLayoutEffect(() => {
    const card = row.current
    if (!arrived || !card || !visibleMember(card)) return
    const entrance = card.animate?.(
      [
        { opacity: 0.45, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 250, easing: 'cubic-bezier(.2,.8,.2,1)' },
    )
    return () => entrance?.cancel()
  }, [arrived])

  // The role only changes after the room broadcasts the new host.
  const wasHost = useRef(isHost)
  useLayoutEffect(() => {
    const promoted = isHost && !wasHost.current
    wasHost.current = isHost
    if (!promoted || !visibleMember(row.current)) return
    const badge = row.current?.querySelector('.member-host')
    const reveal = badge?.animate?.(
      [
        { opacity: 0.5, transform: 'translateX(-4px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 210, easing: 'ease-out' },
    )
    return () => reveal?.cancel()
  }, [isHost])

  return (
    <article
      ref={row}
      data-attention={attention}
      data-tone={tone}
      data-me={isMe}
      tabIndex={-1}
      aria-label={user.username}
      aria-description={'本场编号 ' + user.alias}
      className="member-card"
      title={info}
    >
      <span className="member-avatar" aria-hidden="true">
        {[...user.username][0]}
      </span>
      {isMe && editing ? (
        <NameEditor
          nickname={user.username}
          close={() => {
            restoreFocus.current = true
            setEditing(false)
          }}
        />
      ) : (
        <div className="member-copy">
          <div className="member-identity">
            {isMe ? (
              <button
                type="button"
                ref={opener}
                aria-label={'修改昵称 ' + user.username}
                title="修改昵称"
                className="member-edit"
                onClick={() => {
                  onInteract()
                  setEditing(true)
                }}
              >
                <MemberName name={user.username} alias={user.alias} />
                <ControlIcon name="pencil" />
              </button>
            ) : (
              <span className="member-name">
                <MemberName name={user.username} alias={user.alias} />
              </span>
            )}
            {isHost && <span className="member-host">房主</span>}
            {isMe && <span className="member-self">我</span>}
          </div>
          <p className="member-status">{info}</p>
        </div>
      )}
      {children}
    </article>
  )
}
