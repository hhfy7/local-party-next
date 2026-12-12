import { useState, type ReactNode } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'

// 接收区域覆盖整个画面，包括选片卡片。拖入链接时保留输入框的原生行为。
export function StageFrame({
  children,
  onFileDrop,
}: {
  children: ReactNode
  onFileDrop: (file: File) => void
}) {
  const [dragging, setDragging] = useState(false)
  return (
    <div
      className="stage-frame"
      onDragOver={event => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDragging(true)
      }}
      onDragLeave={event => {
        const next = event.relatedTarget
        if (!(next instanceof Node) || !event.currentTarget.contains(next))
          setDragging(false)
      }}
      onDrop={event => {
        setDragging(false)
        const file = event.dataTransfer.files[0]
        if (!file) return
        event.preventDefault()
        onFileDrop(file)
      }}
    >
      {children}
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-50 grid place-items-center bg-black/75 p-3 text-center text-white">
          <div className="rounded-2xl border-2 border-dashed border-white/60 px-5 py-3 md:p-8">
            <span className="flex items-center justify-center gap-2 text-lg font-semibold">
              <ControlIcon name="folder" /> 松开以打开文件
            </span>
            <p className="mt-2 text-sm text-white/90">
              视频在本机打开。房主也可拖入 SRT、VTT 或 ASS 字幕。
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
