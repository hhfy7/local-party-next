import { useStore } from 'zustand'
import { TransferConfirmModal } from './TransferConfirmModal'
import { TransferProgress } from './TransferProgress'
import type { useP2PManager } from './useP2PManager'

export function P2POverlay({
  p2p,
  onRetry,
}: {
  p2p: ReturnType<typeof useP2PManager>
  onRetry?: (peerId?: string) => void
}) {
  const { viewStore, actions } = p2p
  const views = useStore(viewStore, state => state.views)
  if (!views.length) return null
  return (
    <div className="transfer-overlay z-30 flex max-h-[30dvh] shrink-0 flex-col gap-2 overflow-y-auto md:absolute md:top-4 md:left-4 md:max-h-[80dvh]">
      {views.map(view =>
        view.phase === 'invited' ? (
          <TransferConfirmModal
            key={view.id}
            file={view.file}
            peer={view.peer}
            onConfirm={() => actions.acceptTransfer(view.id)}
            onCancel={() => actions.rejectTransfer(view.id)}
          />
        ) : (
          <TransferProgress
            key={view.id}
            view={view}
            onCancel={() => actions.cancelTransfer(view.id)}
            onDismiss={() => actions.dismiss(view.id)}
            onRetry={onRetry && (() => onRetry(view.peerId))}
          />
        ),
      )}
    </div>
  )
}
