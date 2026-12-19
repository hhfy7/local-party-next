import { useRef, useState } from 'react'
import { MAX_TRANSFER_BYTES } from '@local-party/shared'
import {
  inputUrl,
  pickerLink,
  type VideoInput,
} from '@local-party/shared/videoLinks'
import { useVideoPaste } from '@/features/player/useSourcePicker'
import { isVideoFile } from '@/features/player/videoFiles'
import { formatFileSize } from '@/utils/fileHelpers'

export type QuickStart =
  { kind: 'online'; url: string } | { kind: 'file'; file: File }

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
    caption: '入房后加载，停在开头',
  }
}

export function useQuickStart(creating: boolean, pending: boolean) {
  const [selected, setSelected] = useState<File | VideoInput>()
  const [reading, setReading] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const request = useRef(0)
  const desktop = useRef<HTMLButtonElement>(null)
  const enabled = creating && !pending

  function cancel() {
    request.current++
    setReading(false)
    setDraft(null)
    setError('')
  }
  function choose(item?: File | VideoInput) {
    cancel()
    setSelected(item)
  }

  useVideoPaste(enabled, text => {
    const link = pickerLink(text)
    if (!link.success) return false
    return choose(link)
  })

  async function read() {
    const id = ++request.current
    setReading(true)
    setError('')
    let value = ''
    try {
      value = await navigator.clipboard.readText()
    } catch {
      // The manual field also works on insecure origins and after permission denial.
    }
    if (request.current !== id) return
    const link = pickerLink(value)
    if (link.success) return choose(link)
    setReading(false)
    if (draft === null) setDraft('')
    if (value) setError(link.error)
  }

  function drop(files: FileList) {
    const file = files[0]
    if (!file || files.length !== 1) return setError('请只拖入一份视频文件')
    if (!isVideoFile(file)) return setError('请选择视频文件')
    if (!file.size) return setError('视频文件为空，请重新选择')
    choose(file)
  }

  // Keep a manually typed link editable even when a valid prefix (e.g. P1)
  // is followed by more input, such as the desired ?p=2.
  const typed = draft?.trim() ? pickerLink(draft) : null
  const current = typed?.success ? typed : selected
  const info = current && describe(current)
  const candidate: QuickStart | undefined =
    current instanceof File
      ? { kind: 'file', file: current }
      : current
        ? { kind: 'online', url: inputUrl(current) }
        : undefined
  const warning = error || (typed && !typed.success && typed.error)

  return {
    candidate,
    enabled,
    desktop,
    creating,
    pending,
    draft,
    typed,
    reading,
    info,
    warning,
    choose,
    cancel,
    drop,
    edit(value: string) {
      if (reading) cancel()
      setDraft(value)
      setError('')
    },
    paste: reading ? cancel : read,
    pasteLabel: reading ? '取消粘贴' : '粘贴链接',
  }
}
