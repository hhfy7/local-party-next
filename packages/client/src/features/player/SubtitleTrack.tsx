import { useEffect, useRef } from 'react'
import type { Subtitle } from '@local-party/shared'
import toast from 'react-hot-toast'
import { createSubtitleUrl } from '@/features/subtitle/subtitle'

export function SubtitleTrack({ subtitle }: { subtitle: Subtitle }) {
  const ref = useRef<HTMLTrackElement>(null)
  useEffect(() => {
    const track = ref.current
    if (!track) return
    const url = createSubtitleUrl(subtitle.content)
    const video = track.parentElement as HTMLVideoElement | null
    track.src = url
    const key = 'lp_subtitles_visible'
    let show = true
    try {
      show = localStorage.getItem(key) !== 'false'
    } catch {
      /* default to visible */
    }
    track.track.mode = show ? 'showing' : 'hidden'
    const remember = () => {
      try {
        localStorage.setItem(key, String(track.track.mode === 'showing'))
      } catch {
        /* optional preference */
      }
    }
    video?.textTracks.addEventListener('change', remember)
    return () => {
      video?.textTracks.removeEventListener('change', remember)
      track.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
  }, [subtitle.content])
  return (
    <track
      ref={ref}
      kind="subtitles"
      label={subtitle.name}
      srcLang="zh"
      onError={() => toast.error('字幕无法显示，请检查字幕文件')}
    />
  )
}
