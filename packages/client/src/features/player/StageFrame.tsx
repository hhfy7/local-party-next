import type { ReactNode } from 'react'
import toast from 'react-hot-toast'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useFileDrop } from '@/components/ui/useFileDrop'

export function StageFrame({
  children,
  onFileDrop,
  busy = false,
}: {
  children: ReactNode
  onFileDrop: (file: File) => void
  busy?: boolean
}) {
  const { dragging, handlers } = useFileDrop(
    files => {
      if (!files[0] || files.length !== 1)
        return void toast.error('请一次拖入一份视频或字幕文件')
      onFileDrop(files[0])
    },
    { busy },
  )
  return (
    <div
      className="stage-frame"
      {...handlers}
      data-dragging={dragging ? (busy ? 'busy' : 'true') : undefined}
    >
      {children}
      {dragging && (
        <div className="drop-location" role="status">
          <strong>
            <ControlIcon name="folder" />{' '}
            {busy ? '正在处理上一部影片' : '松开核对影片'}
          </strong>
          <p>
            {busy
              ? '请完成或取消后重试'
              : '房主也可以为本地或哔哩哔哩影片拖入字幕'}
          </p>
        </div>
      )}
    </div>
  )
}
