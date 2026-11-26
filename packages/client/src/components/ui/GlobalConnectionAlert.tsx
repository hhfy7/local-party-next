import { useAppStore } from '@/stores/useAppStore'

export const GlobalConnectionAlert = () => {
  const connectionError = useAppStore(state => state.connectionError)
  if (!connectionError) return null

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 top-0 z-50 bg-amber-100 px-4 py-2 text-center text-sm text-amber-950"
    >
      无法连接房间服务器，正在重试…
    </div>
  )
}
