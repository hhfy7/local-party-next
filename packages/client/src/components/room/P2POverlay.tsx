import { TransferConfirmModal } from '@/components/modals/TransferConfirmModal'
import { TransferProgress } from '@/components/transfer/TransferProgress'
import type { useP2PManager } from '@/hooks/useP2PManager'

export const P2POverlay = ({
  p2p,
  onRetry,
}: {
  p2p: ReturnType<typeof useP2PManager>
  onRetry?: () => void
}) => {
  const { view, actions } = p2p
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
