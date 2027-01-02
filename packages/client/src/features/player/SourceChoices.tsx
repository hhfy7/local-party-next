import { ControlIcon } from '@/components/icons/ControlIcon'
import { Button } from '@/components/ui/CinemaUI'

export function SourceChoices({
  onLink,
  onPick,
}: {
  onLink: () => void
  onPick: () => void
}) {
  return (
    <div className="source-choices">
      <Button type="button" onClick={onLink}>
        <ControlIcon name="link" />
        粘贴视频链接
      </Button>
      <Button type="button" onClick={onPick}>
        <ControlIcon name="folder" />
        打开本地视频
      </Button>
    </div>
  )
}
