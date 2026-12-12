import { ControlIcon } from '@/components/icons/ControlIcon'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'

export function RoomInviteButton({ roomId }: { roomId: string }) {
  const socket = useAppStore(state => state.socket)
  const instanceId = useAppStore(state => state.instanceId)
  const connected = useAppStore(state => state.connected)
  const [pending, setPending] = useState(false)
  const [manualLink, setManualLink] = useState<URL | null>(null)

  const copyInvite = async () => {
    if (!socket || !instanceId) return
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
      url.search = new URLSearchParams({ session: instanceId }).toString()
      url.hash = ''
      if (reply.token)
        url.hash = new URLSearchParams({ token: reply.token }).toString()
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
        <ControlIcon name="invite" />
        <span>邀请</span>
      </button>
      {manualLink && (
        <label className="bg-panel text-body ring-line fixed top-14 right-3 z-30 mt-2 block w-64 rounded-xl p-3 text-sm shadow-lg ring-1">
          {manualLink.hash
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
