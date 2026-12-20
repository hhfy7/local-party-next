import { useLayoutEffect, useRef, useState } from 'react'
import { revealChoice } from '@/features/chat/recommendationMotion'
import { Button } from '@/components/ui/CinemaUI'
import type { VideoSiteId } from '@local-party/shared/videoLinks'

export type WatchMode = 'single' | 'here' | 'start'

interface Props {
  inChat: boolean
  replacing: boolean
  inRoom: boolean
  provider: VideoSiteId
  label: string
  middle: boolean
  end: string
  action: WatchMode | null
  connected: boolean
  queued: boolean
  onQueue: (() => void) | undefined
  onConfirm: (mode: WatchMode) => void
}

export function WatchActions({
  inChat,
  replacing,
  inRoom,
  provider,
  label,
  middle,
  end,
  action,
  connected,
  queued,
  onQueue,
  onConfirm,
}: Props) {
  const [pending, setPending] = useState<WatchMode | null>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const [origin, setOrigin] = useState<WatchMode | null>(null)
  const restore = useRef<HTMLButtonElement>(null)
  const disabled = !connected || !!action
  const ask = (mode: WatchMode) => {
    if (inChat && replacing) {
      setOrigin(mode)
      setPending(mode)
    } else onConfirm(mode)
  }
  useLayoutEffect(() => {
    if (!pending) {
      restore.current?.focus({ preventScroll: true })
      return revealChoice(restore.current, false)
    }
    cancel.current?.focus({ preventScroll: true })
    cancel.current
      ?.closest('.chat-replace')
      ?.scrollIntoView?.({ block: 'nearest' })
    return revealChoice(cancel.current, true)
  }, [pending])
  const dismiss = () => {
    setPending(null)
  }
  const fromHere = '从' + label + '连播'
  if (pending)
    return (
      <div
        className="chat-replace"
        onKeyDown={event => {
          if (
            event.key === 'Escape' &&
            !event.nativeEvent.isComposing &&
            !action
          ) {
            event.preventDefault()
            dismiss()
          }
        }}
      >
        <p className="recommend-warning">
          {pending === 'single'
            ? '换片后全员从头暂停'
            : pending === 'here'
              ? fromHere
              : '从头连播'}
          ，清除原字幕并结束当前分享。
        </p>
        <div className="recommend-actions">
          <Button
            variant="quiet"
            ref={cancel}
            disabled={!!action}
            onClick={dismiss}
          >
            取消
          </Button>
          <Button
            variant="primary"
            disabled={disabled}
            onClick={() => onConfirm(pending)}
          >
            {action
              ? '正在确认…'
              : pending === 'single'
                ? '确认换片'
                : '确认连播'}
          </Button>
        </div>
      </div>
    )
  return (
    <>
      {label && (
        <>
          {replacing && !inChat && (
            <p className="text-muted text-xs">
              换片或连播会清除原字幕并结束当前分享。
            </p>
          )}
          <div className="source-run" role="group" aria-label="连续播放">
            <span>播至{end}</span>
            {middle && (
              <button
                type="button"
                disabled={disabled}
                ref={origin === 'here' ? restore : undefined}
                onClick={() => ask('here')}
              >
                {action === 'here' ? '正在加载…' : fromHere}
              </button>
            )}
            <button
              type="button"
              disabled={disabled}
              ref={origin === 'start' ? restore : undefined}
              onClick={() => ask('start')}
            >
              {action === 'start' ? '加载中…' : '从头连播'}
            </button>
          </div>
        </>
      )}
      {provider === 'youtube' && (
        <p className="text-muted text-xs">
          使用 YouTube 官方播放器和字幕，成员需能访问 YouTube 并点击跟随。
        </p>
      )}
      <div
        className={
          'source-confirm' +
          (onQueue ? ' with-queue' : '') +
          (label ? ' single-choice' : '')
        }
      >
        <span>
          {inRoom
            ? '已在房间'
            : label
              ? '仅' + label
              : replacing
                ? '确认换片后全员从头暂停，清除原字幕并结束文件分享。'
                : '确认后全员加载，等你开播'}
        </span>
        {!inRoom && onQueue && (
          <Button type="button" disabled={queued || disabled} onClick={onQueue}>
            {queued ? '已在待播' : '加入待播'}
          </Button>
        )}
        {!inRoom && (
          <Button
            type="button"
            variant="primary"
            disabled={disabled}
            ref={origin === 'single' ? restore : undefined}
            onClick={() => ask('single')}
          >
            {action === 'single'
              ? '正在确认…'
              : replacing
                ? inChat
                  ? '换片'
                  : '确认换片'
                : '放入房间'}
          </Button>
        )}
      </div>
    </>
  )
}
