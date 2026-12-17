import { useState } from 'react'
import type { Recovery } from './playback/recovery'
import { Button } from '@/components/ui/CinemaUI'
import { Dialog } from '@/components/ui/Dialog'
import { useAppStore } from '@/stores/useAppStore'
import './recovery.css'

export function ConnectionNotice() {
  const timeout = useAppStore(s => s.recoveryTimeout)
  const retry = useAppStore(s => s.retryRecovery)
  return (
    <>
      <span role="status">{timeout ? '房间连接超时' : '正在重新连接房间'}</span>
      {timeout && (
        <Button variant="primary" onClick={retry}>
          重新连接
        </Button>
      )}
    </>
  )
}

type Props = {
  reason: NonNullable<Recovery>
  retryStream: () => void
  triggerResync: () => void
}

export function PlaybackRecovery({
  reason,
  retryStream,
  triggerResync,
}: Props) {
  const host = useAppStore(s => s.currentUser?.id === s.hostId)
  const playing = useAppStore(s => s.media.playback?.state === 'playing')
  const [help, setHelp] = useState(false)
  if (reason === 'connection') return <ConnectionNotice />
  if (reason === 'format')
    return (
      <>
        <span role="status">本机无法播放这个文件</span>
        <Button variant="primary" onClick={() => setHelp(true)}>
          检查格式
        </Button>
        {help && (
          <Dialog title="检查文件格式" onCancel={() => setHelp(false)}>
            <p className="text-sm leading-relaxed">
              文件已在本机，无需重传。请先用本机播放器打开，检查文件是否损坏。若只有声音或没有画面，可换用支持该编码的浏览器，
              {host
                ? '或换成 MP4（H.264 视频和 AAC 音频）。'
                : '或请房主换片。'}
            </p>
            <Button className="mt-4" onClick={() => setHelp(false)}>
              知道了
            </Button>
          </Dialog>
        )}
      </>
    )
  if (reason === 'offline')
    return <span role="status">等待网络恢复后自动重试</span>
  if (reason === 'refreshing')
    return <span role="status">正在重新获取播放地址…</span>
  if (reason === 'failed')
    return (
      <>
        <span role="status">本机加载失败</span>
        <Button variant="primary" onClick={retryStream}>
          重试加载
        </Button>
      </>
    )
  const drift = reason === 'drift'
  return (
    <>
      <span role="status">
        {drift
          ? '暂时没跟上房主'
          : host
            ? '需要允许播放'
            : playing
              ? '跟上房主当前进度'
              : '房主已暂停'}
      </span>
      <Button variant="primary" onClick={triggerResync}>
        {drift
          ? '重新跟随'
          : host
            ? '点一下继续播放'
            : playing
              ? '点击播放并追赶'
              : '开启跟随'}
      </Button>
    </>
  )
}
