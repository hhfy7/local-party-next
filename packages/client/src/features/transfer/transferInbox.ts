import {
  roomFile,
  type ChatMessage,
  type RoomMedia,
  type TransferFileInfo,
  type User,
} from '@local-party/shared'
import type { TransferSocket } from './TransferSession'

export interface TransferOffer {
  id: string
  receiverId: string
  file: TransferFileInfo
  revision: number
}

interface InboxState {
  socket: TransferSocket | null
  currentUser: User | null
  media: RoomMedia
  messages: ChatMessage[]
  transferOffer: TransferOffer | null
}

// The private event grants permission. Replaying a public chat card never does.
export function bindTransferInbox(
  socket: TransferSocket,
  get: () => InboxState,
  set: (change: Pick<InboxState, 'transferOffer'>) => void,
) {
  socket.on('receive_transfer_offer', (id, file, revision) => {
    const state = get()
    const receiverId = socket.id
    if (
      !receiverId ||
      state.socket !== socket ||
      state.currentUser?.id !== receiverId ||
      state.media.revision !== revision ||
      (state.transferOffer?.id === id &&
        state.transferOffer.revision === revision) ||
      pendingOffer(state)
    )
      return
    const target = roomFile(state.media)
    if (
      !target ||
      file.size !== target.fileSize ||
      file.sha256 !== target.fileHash
    )
      return
    const card = state.messages.find(
      item => item.type === 'share' && item.transferId === id,
    )
    if (
      card?.type === 'share' &&
      (card.state.status !== 'offered' ||
        card.revision !== revision ||
        card.recipientClientId !== state.currentUser.clientId)
    )
      return
    set({ transferOffer: { id, receiverId, file, revision } })
  })
  socket.on('transfer_ended', id => {
    const state = get()
    if (state.socket === socket && state.transferOffer?.id === id)
      set({ transferOffer: null })
  })
}

export function pendingOffer(state: InboxState) {
  const { transferOffer: offer, currentUser, socket } = state
  if (
    !offer ||
    !socket?.connected ||
    currentUser?.id !== offer.receiverId ||
    socket.id !== offer.receiverId ||
    state.media.revision !== offer.revision
  )
    return null
  return state.messages.some(
    item =>
      item.type === 'share' &&
      item.state.status === 'offered' &&
      item.transferId === offer.id &&
      item.recipientClientId === currentUser.clientId &&
      item.revision === offer.revision,
  )
    ? offer
    : null
}
