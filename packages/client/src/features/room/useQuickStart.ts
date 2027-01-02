import { useEffect, useRef, useState } from 'react'
import { MAX_TRANSFER_BYTES, type VideoSummary } from '@local-party/shared'
import {
  inputUrl,
  pickerLink,
  type VideoInput,
} from '@local-party/shared/videoLinks'
import {
  pasteManually,
  readClipboardText,
  useVideoPaste,
} from '@/features/player/useSourcePicker'
import { isVideoFile } from '@/features/player/videoFiles'
import { useAppStore } from '@/stores/useAppStore'
import { parseRoomInvitation } from './roomLink'
import { formatFileSize } from '@/utils/fileHelpers'

export type QuickStart =
  | { kind: 'online'; url: string; summary?: VideoSummary }
  | { kind: 'file'; file: File }

// This visual handoff never supplies a server candidate. InitialSelection
// checks the link again under the new room's permissions and media revision.
function usePreview(url: string | undefined, typed: boolean) {
  const socket = useAppStore(s => (s.connected ? s.socket : null))
  const [result, setResult] = useState<{
    url: string
    summary: VideoSummary | null
  }>()
  if (result && result.url !== url) setResult(undefined)
  useEffect(() => {
    if (!socket || !url) return
    let active = true
    const timer = setTimeout(
      async () => {
        if (!socket.connected) return
        try {
          const reply = await socket
            .timeout(15000)
            .emitWithAck('preview_video', url)
          if (active)
            setResult({ url, summary: reply.success ? reply.summary : null })
        } catch {
          if (active) setResult({ url, summary: null })
        }
      },
      typed ? 300 : 0,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [socket, url, typed])
  return result?.summary
}

function describe(item: File | VideoInput) {
  if (item instanceof File) {
    return {
      title: item.name,
      detail:
        formatFileSize(item.size) + ' · 验证后成员可见文件名、大小和校验值',
      warning:
        item.size > MAX_TRANSFER_BYTES
          ? '超过直传上限，朋友需自行打开同一文件。'
          : undefined,
    }
  }
  const url =
    'videoId' in item && item.provider.id === 'youtube'
      ? 'youtu.be/' + item.videoId
      : inputUrl(item).replace(/^https:\/\/(www\.)?/, '')
  return {
    title: item.provider.name,
    detail: url,
  }
}

export function useQuickStart(creating: boolean, pending: boolean) {
  const [selected, setSelected] = useState<File | VideoInput>()
  const [invitation, setInvitation] = useState('')
  const [reading, setReading] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)
  const [error, setError] = useState('')
  const [hint, setHint] = useState('')
  const request = useRef(0)
  const desktop = useRef<HTMLButtonElement>(null)
  const enabled = creating && !pending

  function cancel() {
    request.current++
    setReading(false)
    setInvitation('')
    setDraft(null)
    setComposing(false)
    setHint('')
    setError('')
  }
  function choose(item?: File | VideoInput) {
    cancel()
    setSelected(item)
  }

  function offerInvitation(value: string) {
    if (!parseRoomInvitation(value)) return false
    cancel()
    setInvitation(value.trim())
    setDraft('')
    return true
  }

  useVideoPaste(enabled, choose, offerInvitation)

  async function read() {
    const id = ++request.current
    setReading(true)
    setInvitation('')
    setError('')
    setHint('')
    const result = await readClipboardText()
    if (request.current !== id) return
    setReading(false)
    if (result && 'text' in result) {
      if (offerInvitation(result.text)) return
      const link = pickerLink(result.text)
      if (link.success) return choose(link)
      setHint(link.error)
    } else setHint(result?.error ?? pasteManually)
    if (draft === null) setDraft('')
  }

  function drop(files: FileList) {
    request.current++
    setReading(false)
    setHint('')
    const file = files[0]
    if (!file || files.length !== 1) return setError('请只拖入一份视频文件')
    if (!isVideoFile(file)) return setError('请选择视频文件')
    if (!file.size) return setError('视频文件为空，请重新选择')
    choose(file)
  }

  // Keep a manually typed link editable even when a valid prefix (e.g. P1)
  // is followed by more input, such as the desired ?p=2.
  const input = !composing && draft?.trim()
  const roomLink =
    invitation || (input && parseRoomInvitation(input) ? input : '')
  const typed = input && !roomLink ? pickerLink(input) : null
  const current = typed?.success ? typed : selected
  const info = current && describe(current)
  const url =
    current && !(current instanceof File) ? inputUrl(current) : undefined
  const summary = usePreview(url, !!typed?.success)
  const candidate: QuickStart | undefined =
    current instanceof File
      ? { kind: 'file', file: current }
      : url
        ? { kind: 'online', url, ...(summary && { summary }) }
        : undefined
  const warning = error || (typed && !typed.success && typed.error)

  return {
    candidate,
    enabled,
    desktop,
    creating,
    pending,
    draft,
    roomLink,
    offerInvitation,
    typed,
    setComposing,
    reading,
    info,
    summary,
    warning,
    choose,
    cancel,
    drop,
    edit(value: string) {
      if (reading) cancel()
      setInvitation('')
      setDraft(value)
      setError('')
      setHint('')
    },
    hint,
    paste: reading ? cancel : read,
    pasteLabel: reading ? '取消粘贴' : '粘贴视频链接',
  }
}
