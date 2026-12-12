import { useEffect, useRef, useState } from 'react'
import { formatDuration, type VideoCandidate } from '@local-party/shared'
import { Button, fieldClass } from '@/components/ui/CinemaUI'
import { Dialog } from '@/components/ui/Dialog'
import { useAppStore } from '@/stores/useAppStore'

interface Props {
  onPick: () => void
  onClose?: () => void
  cachedFileHandle?: FileSystemFileHandle | null
  onRestore?: () => void
}

// Keep share identifiers out of room requests. Only p selects a video part.
function videoLink(input: string) {
  try {
    const link = new URL(input.trim())
    if (!/^https?:$/.test(link.protocol) || link.username || link.password)
      return null
    const part = link.searchParams.get('p')
    link.hash = ''
    link.search = ''
    if (part !== null) link.searchParams.set('p', part)
    return link.href
  } catch {
    return null
  }
}

export function SourcePicker({
  onPick,
  onClose,
  cachedFileHandle,
  onRestore,
}: Props) {
  const socket = useAppStore(s => s.socket)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const revision = useAppStore(s => s.media.revision)
  const replacing = useAppStore(s => !!s.media.source)
  const [input, setInput] = useState('')
  const [candidate, setCandidate] = useState<VideoCandidate>()
  const [partId, setPartId] = useState('')
  const [pending, setPending] = useState<'identify' | 'select'>()
  const [error, setError] = useState('')
  const request = useRef(0)
  const resultPanel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (error || candidate)
      resultPanel.current?.scrollIntoView({ block: 'nearest' })
  }, [candidate, error])
  const part = candidate?.parts.find(p => p.id === partId)
  const confirming = pending === 'select'

  function edit(value: string) {
    request.current++
    setInput(value)
    setCandidate(undefined)
    setError('')
    setPending(undefined)
  }

  async function identify() {
    if (!socket?.connected || !input.trim() || pending) return
    const link = videoLink(input)
    if (!link) return setError('请粘贴完整的哔哩哔哩视频链接')
    const id = ++request.current
    setError('')
    setCandidate(undefined)
    setPending('identify')
    try {
      const result = await socket
        .timeout(12000)
        .emitWithAck('identify_video', link)
      if (id !== request.current) return
      if (!result.success) return setError(result.error)
      setCandidate(result.candidate)
      setPartId(result.candidate.selectedPartId)
    } catch {
      if (id === request.current) setError('识别超时，请重试')
    } finally {
      if (id === request.current) setPending(undefined)
    }
  }

  async function select() {
    if (!socket?.connected || !candidate || !part || pending) return
    setPending('select')
    setError('')
    try {
      const result = await socket.timeout(12000).emitWithAck('select_video', {
        candidateId: candidate.candidateId,
        partId: part.id,
        revision,
      })
      if (result.success) onClose?.()
      else {
        if (result.code === 'invalid_media') setCandidate(undefined)
        setError(result.error)
      }
    } catch {
      setError('无法确认选片，请检查房间连接')
    } finally {
      setPending(undefined)
    }
  }

  const picker = (
    <div className="source-picker">
      <form
        className="flex items-center gap-2"
        noValidate
        onSubmit={event => {
          event.preventDefault()
          void identify()
        }}
      >
        <input
          className={fieldClass + ' min-w-0 flex-1'}
          type="url"
          enterKeyHint="go"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="粘贴哔哩哔哩视频链接"
          aria-label="哔哩哔哩视频链接"
          maxLength={2048}
          value={input}
          disabled={confirming}
          onChange={event => edit(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && event.nativeEvent.isComposing)
              event.preventDefault()
          }}
        />
        {pending === 'identify' ? (
          <Button type="button" onClick={() => edit(input)}>
            取消识别
          </Button>
        ) : (
          <Button
            type="submit"
            variant="primary"
            disabled={!connected || !input.trim() || confirming}
          >
            识别
          </Button>
        )}
      </form>
      <div aria-live="polite" ref={resultPanel}>
        {pending === 'identify' && (
          <div className="mt-2 text-sm">正在识别影片…</div>
        )}
        {candidate && part && (
          <article className="source-result">
            <div className="text-muted text-xs">
              {candidate.provider.name} · {formatDuration(part.durationSeconds)}
            </div>
            <h3 className="font-semibold [overflow-wrap:anywhere]">
              {candidate.title}
            </h3>
            {candidate.parts.length > 1 && (
              <select
                aria-label="选择分 P"
                className={fieldClass}
                value={partId}
                disabled={confirming}
                onChange={event => {
                  setPartId(event.currentTarget.value)
                  setError('')
                }}
              >
                {candidate.parts.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            )}
            {replacing && (
              <div className="text-muted text-xs">
                换片后全员从头暂停，清除原字幕并结束文件分享。
              </div>
            )}
            <Button
              type="button"
              variant="primary"
              disabled={!connected || confirming}
              onClick={select}
            >
              {confirming
                ? '正在获取播放地址…'
                : replacing
                  ? '确认换片'
                  : '放入房间'}
            </Button>
          </article>
        )}
        {error && (
          <div role="alert" className="source-error">
            {error}
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          disabled={confirming}
          onClick={() => {
            onClose?.()
            onPick()
          }}
        >
          本地文件
        </Button>
        {cachedFileHandle && (
          <Button
            type="button"
            disabled={confirming}
            onClick={onRestore}
            title={cachedFileHandle.name}
          >
            继续播放
          </Button>
        )}
        {onClose && (
          <Button
            type="button"
            variant="quiet"
            className="ml-auto"
            onClick={onClose}
            disabled={confirming}
          >
            取消
          </Button>
        )}
      </div>
      {cachedFileHandle && (
        <div className="mt-2 truncate text-xs">{cachedFileHandle.name}</div>
      )}
    </div>
  )
  return onClose ? (
    <Dialog
      title="换片"
      sheet
      onCancel={() => {
        if (!confirming) onClose()
      }}
    >
      {picker}
    </Dialog>
  ) : (
    picker
  )
}
