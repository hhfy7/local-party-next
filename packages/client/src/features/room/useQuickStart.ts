import { useEffect, useRef, useState } from 'react'
import { MAX_TRANSFER_BYTES, type VideoSummary } from '@local-party/shared'
import {
  inputUrl,
  isExternalSite,
  pickerLink,
  type VideoInput,
} from '@local-party/shared/videoLinks'
import {
  pasteManually,
  readVideoClipboard,
  useVideoPaste,
} from '@/features/player/useSourcePicker'
import { isVideoFile } from '@/features/player/videoFiles'
import { useAppStore } from '@/stores/useAppStore'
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
    summary?: VideoSummary
    error?: string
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
            setResult(
              reply.success
                ? { url, summary: reply.summary }
                : [
                      'unsupported_source',
                      'invalid_input',
                      'part_missing',
                    ].includes(reply.code)
                  ? { url, error: reply.error }
                  : { url },
            )
        } catch {
          if (active) setResult({ url })
        }
      },
      typed ? 300 : 0,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [socket, url, typed])
  return result?.url === url ? result : undefined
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
    setDraft(null)
    setComposing(false)
    setHint('')
    setError('')
  }
  function choose(item?: File | VideoInput) {
    cancel()
    setSelected(item)
  }

  useVideoPaste(enabled, choose)

  async function read() {
    const id = ++request.current
    setReading(true)
    setError('')
    setHint('')
    const result = await readVideoClipboard()
    if (request.current !== id) return
    if (result && 'link' in result) return choose(result.link)
    setReading(false)
    if (draft === null) setDraft('')
    setHint(result?.error ?? pasteManually)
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
  const typed = !composing && draft?.trim() ? pickerLink(draft) : null
  const current = typed?.success ? typed : selected
  const info = current && describe(current)
  const url =
    current && !(current instanceof File) ? inputUrl(current) : undefined
  const preview = usePreview(url, !!typed?.success)
  const summary = preview?.summary
  const previewError =
    current && !(current instanceof File) && isExternalSite(current.provider.id)
      ? preview?.error
      : undefined
  const candidate: QuickStart | undefined =
    current instanceof File
      ? { kind: 'file', file: current }
      : url && !previewError
        ? { kind: 'online', url, ...(summary && { summary }) }
        : undefined
  const warning =
    error || (typed && !typed.success && typed.error) || previewError

  return {
    candidate,
    url,
    enabled,
    desktop,
    creating,
    pending,
    draft,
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
      setDraft(value)
      setError('')
      setHint('')
    },
    hint,
    paste: reading ? cancel : read,
    pasteLabel: reading ? '取消粘贴' : '粘贴链接',
  }
}
