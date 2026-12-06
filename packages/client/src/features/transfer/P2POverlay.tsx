import { useStore } from 'zustand'
import { TransferConfirmModal } from '@/features/transfer/TransferConfirmModal'
import { TransferProgress } from '@/features/transfer/TransferProgress'
import type { useP2PManager } from '@/features/transfer/useP2PManager'

export const P2POverlay = ({
  p2p,
  onRetry,
}: {
  p2p: ReturnType<typeof useP2PManager>
  onRetry?: () => void
}) => {
  const { viewStore, actions } = p2p
  const view = useStore(viewStore, state => state.view)
  if (!view) return null
  if (view.phase === 'invited')
    return (
      <TransferConfirmModal
        file={view.file}
        peer={view.peer}
        onConfirm={actions.acceptTransfer}
        onCancel={actions.rejectTransfer}
      />
    )
  return (
    <TransferProgress
      key={view.id}
      view={view}
      onCancel={actions.cancelTransfer}
      onDismiss={actions.dismiss}
      onRetry={onRetry}
    />
  )
}
