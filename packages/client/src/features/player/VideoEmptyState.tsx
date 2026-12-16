import { activeShareFor } from '@local-party/shared'
import { useContext } from 'react'
import { Button } from '@/components/ui/CinemaUI'
import { ShareContext } from '@/features/transfer/shareContext'
import { useScene } from '@/features/room/screeningScenes'
import { useAppStore } from '@/stores/useAppStore'
import { SourceChoices } from './SourceChoices'

interface Props {
  cachedFileHandle: FileSystemFileHandle | null
  onRestore: () => void
  onPick: () => void
  onLink: () => void
  requiredVideo?: string | undefined
}

export function VideoEmptyState({
  cachedFileHandle,
  onRestore,
  onPick,
  onLink,
  requiredVideo,
}: Props) {
  const host = useAppStore(s => s.currentUser?.id === s.hostId)
  const share = useContext(ShareContext)
  const invite = useAppStore(s =>
    !host && s.currentUser
      ? activeShareFor(s.messages, s.currentUser.clientId)
      : undefined,
  )
  const scene = useScene(s => s.scene)
  return (
    <section className="empty-cinema">
      <img className="lobby-still" src={scene.image} alt="" />
      <div className="lobby-content">
        {host ? (
          <>
            <h2>今晚看什么？</h2>
            <SourceChoices onLink={onLink} onPick={onPick} />
            <p className="drop-hint">也可以直接粘贴链接，或把视频拖到这里</p>
          </>
        ) : (
          <>
            <h2>{requiredVideo ? '与房主匹配影片' : '等待房主选片'}</h2>
            <p>
              {requiredVideo
                ? requiredVideo +
                  (invite ? '' : ' · 本地文件需手动打开，或等房主分享。')
                : '房主确认在线影片后，这里会自动加载。'}
            </p>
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
            继续播放 · {cachedFileHandle.name}
          </button>
        )}
      </div>
    </section>
  )
}
