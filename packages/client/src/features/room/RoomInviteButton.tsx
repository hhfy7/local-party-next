import { useState } from 'react'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'

export function RoomInviteButton({ roomId }: { roomId: string }) {
  const socket = useAppStore(state => state.socket)
  const sessionId = useAppStore(s => s.sessionId)
  const connected = useAppStore(state => state.connected)
  const [pending, setPending] = useState(false)
  const [manualLink, setManualLink] = useState<URL | null>(null)

  const copyInvite = async () => {
    if (!socket) return
    setManualLink(null)
    setPending(true)
    try {
      const reply = await socket
        .timeout(5000)
        .emitWithAck('generate_invite_token', { roomId })
      if (!reply.success) {
        toast.error(reply.error || '无法生成邀请链接')
        return
      }

      const url = new URL(window.location.href)
      url.search = ''
      url.hash = ''
      if (reply.token) url.searchParams.set('token', reply.token)
      url.searchParams.set('session', sessionId)
      try {
        await navigator.clipboard.writeText(url.href)
        toast.success(
          reply.token
            ? '已复制免密邀请链接（3 分钟有效）'
            : '已复制房间链接（房间关闭前有效）',
        )
      } catch {
        // 局域网 HTTP 或剪贴板权限受限时，显示可手动复制的完整链接。
        setManualLink(url)
      }
    } catch {
      toast.error('无法生成邀请链接，请检查房间连接后重试')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        aria-label="复制房间邀请链接"
        title="复制房间邀请链接"
        disabled={!connected || pending}
        onClick={copyInvite}
        className="header-icon invite-icon"
      >
        <svg
          aria-hidden="true"
          className="h-5 w-5"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"
          />
        </svg>
        <span>邀请</span>
      </button>
      {manualLink && (
        <label className="bg-panel text-body ring-line absolute top-full right-0 z-30 mt-2 block w-64 rounded-xl p-3 text-sm shadow-lg ring-1">
          {manualLink.searchParams.has('token')
            ? '手动复制免密邀请链接（3 分钟有效）'
            : '手动复制房间链接（房间关闭前有效）'}
          <input
            autoFocus
            readOnly
            value={manualLink.href}
            onFocus={event => event.currentTarget.select()}
            onBlur={() => setManualLink(null)}
            className="border-line mt-2 w-full rounded border p-2"
          />
        </label>
      )}
    </div>
  )
}
