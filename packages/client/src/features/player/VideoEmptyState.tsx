import { activeShareFor, formatDuration } from '@local-party/shared'
import { useContext, useEffect, useState } from 'react'
import { Button } from '@/components/ui/CinemaUI'
import { ShareContext } from '@/features/transfer/shareContext'
import { ArrivalContext } from '@/features/room/sceneMotion'
import { hasCompany } from '@/features/room/hasCompany'
import { ScreeningArt } from '@/features/room/ScreeningArt'
import { useAppStore } from '@/stores/useAppStore'
import { SourceChoices } from './SourceChoices'
import { useScrollableText } from './useScrollableText'

interface Props {
  disabled: boolean
  cachedFileHandle: FileSystemFileHandle | null
  onRestore: () => void
  onReopen: () => void
  onChange: () => void
  onPick: () => void
  onLink: () => void
  requiredVideo?: string | undefined
}

const periods = [
  { until: 5, word: '现在' },
  { until: 11, word: '上午' },
  { until: 14, word: '中午' },
  { until: 18, word: '下午' },
  { until: 24, word: '今晚' },
]

function localPeriod(now: Date) {
  return periods.find(period => now.getHours() < period.until)!
}

function LobbyQuestion() {
  const together = useAppStore(hasCompany)
  const { arrivals } = useContext(ArrivalContext)
  const [period, setPeriod] = useState(() => localPeriod(new Date()))
  useEffect(() => {
    let timer: number | undefined
    function refresh() {
      window.clearTimeout(timer)
      if (document.hidden) return
      const now = new Date()
      const current = localPeriod(now)
      setPeriod(current)
      const next = new Date(now)
      next.setHours(current.until, 0, 0, 0)
      timer = window.setTimeout(refresh, next.getTime() - now.getTime())
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  const word = together ? '一起' : ''
  return (
    <h2
      className="lobby-question"
      aria-label={period.word + word + '看什么？'}
      data-shift={!together || arrivals.length > 0 || undefined}
    >
      {period.word}
      <span>{word}</span>
      <span>看什么？</span>
    </h2>
  )
}

export function VideoEmptyState({
  disabled,
  cachedFileHandle,
  onRestore,
  onReopen,
  onChange,
  onPick,
  onLink,
  requiredVideo,
}: Props) {
  const host = useAppStore(s => s.currentUser?.id === s.hostId)
  const filename = useScrollableText(requiredVideo)
  const share = useContext(ShareContext)
  const invite = useAppStore(s =>
    !host && s.currentUser
      ? activeShareFor(s.messages, s.currentUser.clientId)
      : undefined,
  )
  const received = useAppStore(
    s =>
      !host &&
      s.messages.some(
        message =>
          message.type === 'share' &&
          message.recipientClientId === s.currentUser?.clientId &&
          message.revision === s.media.revision &&
          message.state.status === 'completed',
      ),
  )
  const position = useAppStore(s => s.media.playback?.timestamp ?? 0)
  return (
    <section className="empty-cinema">
      <ScreeningArt />
      <fieldset
        disabled={disabled}
        className="lobby-content lobby-actions"
        data-file={!!requiredVideo}
      >
        {host && requiredVideo ? (
          <>
            <h2 className="truncate" title={requiredVideo}>
              继续看《{requiredVideo.replace(/\.[^.]+$/, '') || requiredVideo}》
            </h2>
            <p className="lobby-recovery">
              <span className="shrink-0 tabular-nums">
                已保留进度　{formatDuration(position)}
              </span>
              <span ref={filename} className="lobby-file" title={requiredVideo}>
                {requiredVideo}
              </span>
            </p>
            <div className="source-choices">
              <Button onClick={onReopen}>重新打开原文件</Button>
              <Button onClick={onChange}>更换影片</Button>
            </div>
          </>
        ) : host ? (
          <>
            <LobbyQuestion />
            <SourceChoices onLink={onLink} onPick={onPick} />
            <p className="drop-hint">
              可粘贴哔哩哔哩、YouTube 链接或公开 MP4、M3U8
              点播直链，或把视频拖到这里
            </p>
          </>
        ) : (
          <>
            <h2>{requiredVideo ? '与房主匹配影片' : '等待房主选片'}</h2>
            {requiredVideo ? (
              <>
                <p ref={filename} className="lobby-file" title={requiredVideo}>
                  {requiredVideo}
                </p>
                {!invite && (
                  <p className="lobby-explain">
                    {received
                      ? '打开已保存的原件。没有另存时，请房主重新分享。'
                      : '本地文件需手动打开，或等房主分享。'}
                  </p>
                )}
              </>
            ) : (
              <p>房主确认在线影片后，这里会自动加载。</p>
            )}
            <div className="source-choices">
              <Button onClick={onPick}>
                {requiredVideo ? '打开同一文件' : '选择视频文件'}
              </Button>
              {invite && (
                <Button onClick={() => share?.showMessage(invite.id)}>
                  {invite.state.status === 'offered'
                    ? '查看影片邀请'
                    : '查看分享进度'}
                </Button>
              )}
            </div>
          </>
        )}
        {cachedFileHandle && (
          <button
            className="resume-file"
            onClick={onRestore}
            title={cachedFileHandle.name}
          >
            {requiredVideo ? '打开上次的文件' : '继续播放'} ·{' '}
            {cachedFileHandle.name}
          </button>
        )}
      </fieldset>
    </section>
  )
}
