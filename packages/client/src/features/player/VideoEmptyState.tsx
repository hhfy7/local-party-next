import { videoSiteNames } from '@local-party/shared/videoLinks'
import { SourcePicker } from './SourcePicker'
import { activeShareFor } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { useState } from 'react'
import { scenes, getSceneIndex } from '@/features/room/screeningScenes'
import { Button } from '@/components/ui/CinemaUI'

interface VideoEmptyStateProps {
  cachedFileHandle: FileSystemFileHandle | null
  onRestore: () => void
  onPick: () => void
  requiredVideo?: string
  isReading: boolean
}

export function VideoEmptyState({
  cachedFileHandle,
  onRestore,
  onPick,
  requiredVideo,
  isReading,
}: VideoEmptyStateProps) {
  const host = useAppStore(s => s.currentUser?.id === s.hostId)
  const memberId = useAppStore(s => s.currentUser?.id)
  const shareStatus = useAppStore(
    s =>
      s.currentUser &&
      activeShareFor(s.messages, s.currentUser.clientId)?.state.status,
  )
  const [scene] = useState(() => scenes[getSceneIndex()])
  return (
    <section className="empty-cinema">
      <img className="lobby-still" src={scene.image} alt="" />
      <div className="lobby-content">
        {host ? (
          <>
            <h2 className="text-lg font-bold tracking-tight md:text-3xl">
              选择影片
            </h2>
            <p className="mt-1 mb-4 text-sm">
              支持{videoSiteNames}公开视频，也可以拖入本地文件。
            </p>
            <SourcePicker
              key={memberId}
              onPick={onPick}
              onRestore={onRestore}
              cachedFileHandle={cachedFileHandle}
            />
          </>
        ) : (
          <>
            <h2 className="text-body text-lg font-bold tracking-tight md:text-3xl">
              {requiredVideo
                ? '选择房主的视频'
                : cachedFileHandle
                  ? '继续观看'
                  : '等待房主选片'}
            </h2>
            <p className="text-muted mt-1 text-sm break-words md:mt-3">
              {requiredVideo ||
                (cachedFileHandle
                  ? cachedFileHandle.name
                  : '拖入影片，或从设备中打开。')}
            </p>
            {requiredVideo && (
              <p className="text-body mt-2 text-sm">
                {shareStatus === 'offered'
                  ? '已收到房主的邀请，可以接收这部影片。'
                  : shareStatus === 'accepted'
                    ? '已接受分享，可以查看传输进度。'
                    : '请选择同一个视频文件，或等待房主分享。'}
              </p>
            )}
            {isReading && (
              <p role="status" className="text-body mt-2 text-sm">
                正在读取视频…
              </p>
            )}
            <div className="lobby-actions">
              <Button
                variant="primary"
                onClick={cachedFileHandle ? onRestore : onPick}
              >
                {cachedFileHandle ? '继续播放' : '选择视频文件'}
              </Button>
              {cachedFileHandle && (
                <button
                  onClick={onPick}
                  className="border-line text-body hover:bg-page min-h-11 rounded-xl border px-5 py-2 text-sm font-semibold"
                >
                  更换视频
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
