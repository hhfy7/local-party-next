import { useMaintenanceWithin } from './useMaintenance'
import { useAppStore } from '@/stores/useAppStore'

export const GlobalConnectionAlert = () => {
  const connectionError = useAppStore(state => state.connectionError)
  const updating = useMaintenanceWithin(10_000)
  if (!connectionError) return null

  return (
    <div
      role="status"
      className="bg-attention-soft text-attention pointer-events-none fixed inset-x-0 top-0 z-50 px-4 py-2 text-center text-sm"
    >
      {updating
        ? '服务更新中，请保留页面，正在尝试重连…'
        : '无法连接房间服务器，正在重试…'}
    </div>
  )
}
