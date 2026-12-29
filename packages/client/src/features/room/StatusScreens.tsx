import { useCreationPaused } from '@/components/ui/useMaintenance'
import { Button } from '@/components/ui/CinemaUI'
import { EntryLayout } from './EntryLayout'

export function RoomNotFoundScreen({
  roomId,
  onCreateNew,
  onBack,
  pending = false,
}: {
  roomId: string
  onCreateNew: () => void
  onBack: () => void
  pending?: boolean
}) {
  const creationPaused = useCreationPaused()
  return (
    <EntryLayout>
      <div className="home-form" role="status">
        <h2 className="text-2xl font-semibold">房间已失效</h2>
        <p className="text-muted text-base wrap-anywhere">
          房间 {roomId} 已关闭或过期。
          {creationPaused ? '维护结束后可新建房间。' : '可以创建新的放映室。'}
        </p>
        <Button
          variant="primary"
          disabled={pending || creationPaused}
          onClick={onCreateNew}
        >
          {pending ? '正在创建…' : '立即新建房间'}
        </Button>
        <Button disabled={pending} onClick={onBack}>
          回到首页
        </Button>
      </div>
    </EntryLayout>
  )
}

export function LoadingScreen({ onBack }: { onBack?: () => void }) {
  return (
    <EntryLayout>
      <div className="home-form">
        <p
          role="status"
          className="text-body flex items-center gap-3 text-lg font-semibold"
        >
          <span
            className="border-accent size-5 animate-spin rounded-full border-2 border-r-transparent"
            aria-hidden="true"
          />
          正在进入房间…
        </p>
        {onBack && <Button onClick={onBack}>返回首页</Button>}
      </div>
    </EntryLayout>
  )
}
