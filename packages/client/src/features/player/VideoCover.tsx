import { useState } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'

export function VideoCover({
  src,
  duration,
}: {
  src: string | undefined
  duration?: string
}) {
  const [failed, setFailed] = useState(false)
  return (
    <div className="source-cover relative">
      {src && !failed ? (
        <img
          alt=""
          src={src}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <ControlIcon name="film" />
      )}
      {duration && (
        <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[11px] font-medium text-white tabular-nums">
          {duration}
        </span>
      )}
    </div>
  )
}
