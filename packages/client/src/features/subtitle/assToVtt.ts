import { SubtitleError } from '@local-party/shared/subtitle'

// ASS v4+ stores dialogue and styles in comma-separated fields. Text is always
// the final dialogue field and may itself contain commas.
function fields(line: string, format: string[]) {
  const row: Record<string, string> = Object.create(null)
  let start = 0
  for (const [i, field] of format.entries()) {
    const end = i === format.length - 1 ? line.length : line.indexOf(',', start)
    if (end < 0) return null
    row[field] = line.slice(start, end).trim()
    start = end + 1
  }
  return row
}
function timestamp(value?: string) {
  if (!value) return null
  const match = /^(\d{1,3}):([0-5]\d):([0-5]\d)\.(\d{2})$/.exec(value)
  if (!match) return null
  const [, h, m, s, cs] = match
  if (!h || !m || !s || !cs) return null
  return {
    value: ((+h * 60 + +m) * 60 + +s) * 100 + +cs,
    stamp: h.padStart(2, '0') + ':' + m + ':' + s + '.' + cs + '0',
  }
}
function cueText(source: string, style?: Record<string, string>) {
  let alignment = Number(style?.alignment || 2)
  let drawing = false
  let result = ''
  for (const part of source.match(/\{[^{}]*\}|[^{}]+|[{}]/g) ?? []) {
    if (part.startsWith('{') && part.endsWith('}')) {
      for (const tag of part.matchAll(/\\(?:p(\d+)|an([1-9]))(?=\\|\s|})/g)) {
        if (tag[1] !== undefined) drawing = Number(tag[1]) > 0
        else alignment = Number(tag[2])
      }
    } else if (!drawing) {
      result += part
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\\N/g, '\n')
        .replace(/\\n/g, ' ')
        .replace(/\\h/g, '\u00a0')
    }
  }
  // An empty WebVTT line ends the cue. Preserve spacing inside a dialogue.
  const text = result.trim().replace(/\n(?=\n)/g, '\n\u00a0')
  let settings = ''
  if (alignment >= 7) settings += ' line:5%'
  else if (alignment >= 4) settings += ' line:50%'
  if ([1, 4, 7].includes(alignment)) settings += ' align:start position:5%'
  if ([3, 6, 9].includes(alignment)) settings += ' align:end position:95%'
  return { text, settings }
}
export function assToVtt(source: string): string {
  let section = ''
  let eventFormat =
    'layer,start,end,style,name,marginl,marginr,marginv,effect,text'.split(',')
  let styleFormat: string[] = []
  const styles = new Map<string, Record<string, string>>()
  const cues: string[] = ['WEBVTT']
  for (const [index, raw] of source.split(/\r\n?|\n/).entries()) {
    const line = raw.trim()
    if (line.startsWith('[')) {
      section = line.toLowerCase()
      continue
    }
    if (section !== '[events]' && section !== '[v4+ styles]') continue
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (key === 'format') {
      const format = value
        .toLowerCase()
        .split(',')
        .map(field => field.trim())
      if (section === '[events]') eventFormat = format
      else styleFormat = format
    } else if (section === '[v4+ styles]' && key === 'style') {
      const style = fields(value, styleFormat)
      if (style?.name) styles.set(style.name, style)
    } else if (section === '[events]' && key === 'dialogue') {
      const row = fields(value, eventFormat)
      if (!row || eventFormat[eventFormat.length - 1] !== 'text')
        throw new SubtitleError('字幕第 ' + (index + 1) + ' 行的对白字段不完整')
      if (!row.text) continue
      const start = timestamp(row.start)
      const end = timestamp(row.end)
      if (!start || !end || end.value <= start.value)
        throw new SubtitleError('字幕第 ' + (index + 1) + ' 行的时间无效')
      const { text, settings } = cueText(
        row.text,
        row.style ? styles.get(row.style) : undefined,
      )
      if (text)
        cues.push(start.stamp + ' --> ' + end.stamp + settings + '\n' + text)
    }
  }
  return cues.join('\n\n') + '\n'
}
