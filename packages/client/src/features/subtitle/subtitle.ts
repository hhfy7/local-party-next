import { MAX_SUBTITLE_BYTES } from '@local-party/shared'
import { SubtitleError, timedCues } from '@local-party/shared/subtitle'
import { assToVtt } from './assToVtt'

export const subtitleAccept = '.srt,.vtt,.ass'
export function subtitleFormat(name: string) {
  const extension = name.toLowerCase().split('.').pop()
  return name.includes('.') &&
    (extension === 'srt' || extension === 'vtt' || extension === 'ass')
    ? extension
    : null
}

export async function readSubtitle(
  file: File,
  format: NonNullable<ReturnType<typeof subtitleFormat>>,
) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8'
  const text = new TextDecoder(encoding, { fatal: true }).decode(bytes)
  const { content, count } = timedCues(
    format === 'ass' ? assToVtt(text) : text,
    format === 'srt' ? 'srt' : 'vtt',
  )
  if (count === 0) throw new SubtitleError('字幕没有可用的对白')
  if (new TextEncoder().encode(content).byteLength > MAX_SUBTITLE_BYTES)
    throw new SubtitleError('字幕转换后超过 500 KB')
  await validateSubtitle(content, count)
  return content
}

export function srtToVtt(source: string) {
  return timedCues(source, 'srt').content
}

/**
 * 创建字幕 Blob URL
 */
export function createSubtitleUrl(content: string): string {
  const blob = new Blob([content], { type: 'text/vtt' })
  return URL.createObjectURL(blob)
}

/** Use the same native WebVTT parser as the actual player before publishing a subtitle. */
function validateSubtitle(content: string, count: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    const track = document.createElement('track')
    const url = createSubtitleUrl(content)
    video.hidden = true
    video.setAttribute('aria-hidden', 'true')
    track.kind = 'subtitles'
    let done = false
    const finish = (valid: boolean) => {
      if (done) return
      done = true
      clearTimeout(timer)
      track.removeAttribute('src')
      video.remove()
      URL.revokeObjectURL(url)
      if (valid) resolve()
      else reject(new Error('字幕没有可用的 WebVTT 提示'))
    }
    const timer = setTimeout(() => finish(false), 3000)
    track.addEventListener(
      'load',
      () => finish(track.track.cues?.length === count),
      { once: true },
    )
    track.addEventListener('error', () => finish(false), { once: true })
    video.append(track)
    document.body.append(video)
    track.src = url
    track.track.mode = 'hidden'
  })
}
