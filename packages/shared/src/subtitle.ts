// Only these validation messages are safe to show as-is. Browser and Socket
// exceptions may carry implementation details and get the generic error.
export class SubtitleError extends Error {}

function seconds(time: string) {
  const match = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d\.\d{3})$/.exec(time)
  if (!match) return NaN
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3])
}

// A missing blank line can hide a cue in the header, a comment or the
// preceding dialogue. The browser may silently discard that cue too.
function rejectEmbeddedTiming(lines: string[], start: number, end: number) {
  for (let i = start; i < end; i++)
    if (lines[i]?.includes('-->'))
      throw new SubtitleError('字幕第 ' + (i + 1) + ' 行前缺少空行')
}

// Validate timing before creating the track, keeping original line numbers.
export function timedCues(source: string, format: 'vtt' | 'srt') {
  const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/)
  const srt = format === 'srt'
  if (!srt && !/^WEBVTT(?:[ \t]|$)/.test(lines[0] ?? ''))
    throw new SubtitleError('字幕第 1 行缺少 WEBVTT 文件头')
  let count = 0
  let index = 0
  while (index < lines.length) {
    const header = lines[index] ?? ''
    if (/^[ \t]*$/.test(header)) {
      lines[index++] = ''
      continue
    }
    const first = index
    while (!/^[ \t]*$/.test(lines[index] ?? '')) index++
    if (
      !srt &&
      (first === 0 || /^(?:NOTE(?:[ \t]|$)|STYLE$|REGION$)/.test(header))
    ) {
      rejectEmbeddedTiming(lines, first, index)
      continue
    }
    const hasId = srt ? /^\d+$/.test(header.trim()) : !header.includes('-->')
    const line = first + Number(hasId)
    const timing = lines[line]?.trim().match(/^(\S+)\s+-->\s+(\S+)(.*)$/)
    const [, from, to, settings = ''] = timing ?? []
    const start = srt ? from?.replace(',', '.') : from
    const end = srt ? to?.replace(',', '.') : to
    if (!start || !end || !(seconds(end) > seconds(start)))
      throw new SubtitleError('字幕第 ' + (line + 1) + ' 行的时间无效')
    if (line + 1 >= index)
      throw new SubtitleError('字幕第 ' + (line + 1) + ' 行缺少对白')
    rejectEmbeddedTiming(lines, line + 1, index)
    lines[line] = start + ' --> ' + end + settings
    count++
  }
  return { content: (srt ? 'WEBVTT\n\n' : '') + lines.join('\n'), count }
}
