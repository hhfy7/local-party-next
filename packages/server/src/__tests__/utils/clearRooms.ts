import { roomStore } from '../../state/roomStore'

export function clearRooms() {
  for (const room of roomStore.getAllRooms()) roomStore.deleteRoom(room.id)
}
