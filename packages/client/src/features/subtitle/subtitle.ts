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
  const text = new TextDecoder(encoding, { fatal: true })
    .decode(bytes)
    .replace(/\r\n?/g, '\n')
  const content =
    format === 'ass' ? assToVtt(text) : format === 'srt' ? srtToVtt(text) : text
  if (new TextEncoder().encode(content).byteLength > 500_000)
    throw new Error('字幕转换后超过 500 KB')
  await validateSubtitle(content)
  return content
}

/**
 * 将 SRT 格式转换为 WebVTT 格式
 * 浏览器 <track> 标签只支持 WebVTT
 */
export function srtToVtt(srtContent: string): string {
  // 1. 替换换行符为 \n
  let vtt = 'WEBVTT\n\n' + srtContent.replace(/\r\n/g, '\n')

  // 2. 替换时间戳格式
  // SRT: 00:00:01,000 --> 00:00:04,000
  // VTT: 00:00:01.000 --> 00:00:04.000
  // 主要区别是毫秒分隔符：SRT是逗号(,), VTT是点(.)
  vtt = vtt.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s-->\s(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4',
  )

  return vtt
}

/**
 * 创建字幕 Blob URL
 */
export function createSubtitleUrl(content: string): string {
  const blob = new Blob([content], { type: 'text/vtt' })
  return URL.createObjectURL(blob)
}

/** Use the same native WebVTT parser as the actual player before publishing a subtitle. */
export function validateSubtitle(content: string): Promise<void> {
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
      () => finish(Boolean(track.track.cues?.length)),
      { once: true },
    )
    track.addEventListener('error', () => finish(false), { once: true })
    video.append(track)
    document.body.append(video)
    track.src = url
    track.track.mode = 'hidden'
  })
}
