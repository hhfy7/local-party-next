import { subtitleAccept } from './subtitle'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useRef } from 'react'

export function SubtitlePicker({
  name,
  onSelect,
  disabled = false,
}: {
  name?: string | null
  onSelect: (file: File) => void
  disabled?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        aria-label="选择字幕文件"
        accept={subtitleAccept}
        className="hidden"
        onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) onSelect(file)
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        className="media-tool subtitle-tool"
        aria-label={name ? `更换字幕 · ${name}` : '上传字幕 (CC)'}
        title={name ? `更换字幕 · ${name}` : '上传字幕 (CC)'}
      >
        <ControlIcon name="captions" />
        <span>{name || '字幕'}</span>
      </button>
    </>
  )
}
