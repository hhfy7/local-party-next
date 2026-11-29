import { useRef } from 'react'

export function SubtitlePicker({
  name,
  onSelect,
}: {
  name?: string | null
  onSelect: (file: File) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".srt,.vtt"
        className="hidden"
        onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) onSelect(file)
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-700 hover:border-indigo-300 hover:text-indigo-700"
      >
        {name ? (
          <span className="block truncate">更换字幕 · {name}</span>
        ) : (
          '上传字幕 (CC)'
        )}
      </button>
    </>
  )
}
