import { useLayoutEffect, useRef, useState } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import './video-cover.css'

export function VideoCover({
  src,
  duration,
  hideMissing = false,
  onFailure,
}: {
  src: string | undefined
  duration?: string
  hideMissing?: boolean
  onFailure?: () => void
}) {
  const [failed, setFailed] = useState<string>()
  if (hideMissing && (!src || src === failed)) return null
  return (
    <span className="source-cover relative">
      {!hideMissing && <ControlIcon name="film" />}
      {src && src !== failed && (
        <img
          key={src}
          alt=""
          src={src}
          referrerPolicy="no-referrer"
          onLoad={event => {
            event.currentTarget.dataset.loaded = ''
          }}
          onError={() => {
            setFailed(src)
            onFailure?.()
          }}
        />
      )}
      {duration && (
        <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[11px] font-medium text-white tabular-nums">
          {duration}
        </span>
      )}
    </span>
  )
}

// Reserve the same two lines before and after identification. Only offer an
// expansion control when the real width or the selected part clips the text.
export function VideoCaption({
  heading: Heading = 'h3',
  title,
  detail,
}: {
  heading?: 'h2' | 'h3'
  title: string
  detail: string
}) {
  const caption = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [clipped, setClipped] = useState(false)
  useLayoutEffect(() => {
    const node = caption.current
    if (!node || expanded) return
    const measure = () => {
      const heading = node.querySelector('.video-caption-title')
      const metadata = node.querySelector('p')
      setClipped(
        !!(
          (heading && heading.scrollHeight > heading.clientHeight + 1) ||
          (metadata && metadata.scrollWidth > metadata.clientWidth + 1)
        ),
      )
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [title, detail, expanded])
  return (
    <div
      className="video-caption"
      data-expanded={expanded || undefined}
      ref={caption}
    >
      <Heading className="video-caption-title" title={title}>
        {title}
      </Heading>
      <p title={detail}>{detail}</p>
      {clipped && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? '收起影片详情' : '展开影片详情'}
          onClick={() => setExpanded(open => !open)}
        >
          <ControlIcon name="chevron" />
        </button>
      )}
    </div>
  )
}
