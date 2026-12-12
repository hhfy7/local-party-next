import { useAppStore } from '@/stores/useAppStore'
import { useState } from 'react'

export function DiagnosticNotice() {
  return (
    <p className="text-muted text-xs leading-relaxed">
      入房后自动上报播放与传输状态，供管理员排查故障。管理员可实时查看片源、分 P
      序号、时长和房主进度，看不到片名或链接。场次记录保留 7
      天，不保存精确进度。关房记录保留 30 天。视频不会上传至服务器。
    </p>
  )
}

export function SessionInfo() {
  const sessionId = useAppStore(s => s.instanceId)
  const alias = useAppStore(s => s.alias)
  const [copied, setCopied] = useState(false)
  const value = `${sessionId} · ${alias}`
  return (
    <details className="border-line text-muted border-t px-4 py-2 text-xs">
      <summary className="cursor-pointer py-1">场次与诊断说明</summary>
      <DiagnosticNotice />
      <label className="mt-2 block">
        场次编号 · 本人代号
        <input
          aria-label="场次编号与代号"
          readOnly
          value={value}
          className="text-body my-1 block w-full font-mono select-all"
          onFocus={e => e.target.select()}
        />
      </label>
      <button
        className="text-accent py-2 font-semibold"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            setCopied(true)
          } catch {
            document
              .querySelector<HTMLInputElement>('[aria-label="场次编号与代号"]')
              ?.select()
          }
        }}
      >
        {copied ? '已复制' : '复制场次与代号'}
      </button>
    </details>
  )
}
