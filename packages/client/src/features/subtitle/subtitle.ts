import { MAX_SUBTITLE_BYTES } from '@local-party/shared'
import { SubtitleError } from './SubtitleError'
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
    format === 'srt',
  )
  if (new TextEncoder().encode(content).byteLength > MAX_SUBTITLE_BYTES)
    throw new SubtitleError('字幕转换后超过 500 KB')
  await validateSubtitle(content, count)
  return content
}

function seconds(time: string) {
  const match = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d\.\d{3})$/.exec(time)
  if (!match) return NaN
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3])
}

// A missing blank line can hide a cue in the header, a comment or the
// preceding dialogue. The browser may silently discard that cue too.
function rejectEmbeddedTiming(lines: string[], start: number, end: number) {
  for (let i = start; i < end; i++)
    if (lines[i].includes('-->'))
      throw new SubtitleError('字幕第 ' + (i + 1) + ' 行前缺少空行')
}

// Validate timing before creating the track, keeping original line numbers.
function timedCues(source: string, srt: boolean) {
  const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/)
  let count = 0
  let index = 0
  while (index < lines.length) {
    if (/^[ \t]*$/.test(lines[index])) {
      lines[index++] = ''
      continue
    }
    const first = index
    while (index < lines.length && !/^[ \t]*$/.test(lines[index])) index++
    if (
      !srt &&
      (first === 0 || /^(?:NOTE(?:[ \t]|$)|STYLE$|REGION$)/.test(lines[first]))
    ) {
      rejectEmbeddedTiming(lines, first, index)
      continue
    }
    const hasId = srt
      ? /^\d+$/.test(lines[first].trim())
      : !lines[first].includes('-->')
    const line = first + Number(hasId)
    const timing = lines[line]?.trim().match(/^(\S+)\s+-->\s+(\S+)(.*)$/)
    const start = timing && (srt ? timing[1].replace(',', '.') : timing[1])
    const end = timing && (srt ? timing[2].replace(',', '.') : timing[2])
    if (!timing || !start || !end || !(seconds(end) > seconds(start)))
      throw new SubtitleError('字幕第 ' + (line + 1) + ' 行的时间无效')
    if (line + 1 >= index)
      throw new SubtitleError('字幕第 ' + (line + 1) + ' 行缺少对白')
    rejectEmbeddedTiming(lines, line + 1, index)
    lines[line] = start + ' --> ' + end + timing[3]
    count++
  }
  return { content: (srt ? 'WEBVTT\n\n' : '') + lines.join('\n'), count }
}

export function srtToVtt(source: string) {
  return timedCues(source, true).content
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
      () => finish(count > 0 && track.track.cues?.length === count),
      { once: true },
    )
    track.addEventListener('error', () => finish(false), { once: true })
    video.append(track)
    document.body.append(video)
    track.src = url
    track.track.mode = 'hidden'
  })
}
