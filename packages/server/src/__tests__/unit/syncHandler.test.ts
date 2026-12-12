import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { registerSyncHandlers } from '../../socket/handlers/syncHandler'
import { roomStore } from '../../state/roomStore'
import { buildMockRoom, buildMockUser } from '../utils/testUtils'

const film = { fileName: 'film.mp4', fileSize: 8, fileHash: 'a'.repeat(64) }
afterEach(() => {
  for (const id of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(id)
})
describe('媒体协议服务端权限', () => {
  it('仅房主发布房间媒体与播放，成员仅更新自己的文件信息', () => {
    const host = buildMockUser({ id: 'host' })
    const guest = buildMockUser({ id: 'guest' })
    const room = buildMockRoom({ users: [host, guest], hostId: host.id })
    roomStore.createRoom(room)
    const notify = vi.fn()
    const io = { to: () => ({ emit: notify }) } as unknown as Server<
      ClientToServerEvents,
      ServerToClientEvents
    >
    function connection(id: string) {
      const handlers = new Map<string, (...args: never[]) => void>()
      const socket = {
        id,
        on: (name: string, handler: (...args: never[]) => void) =>
          handlers.set(name, handler),
      }
      registerSyncHandlers(
        io,
        socket as unknown as Socket<ClientToServerEvents, ServerToClientEvents>,
      )
      return (name: string, ...args: unknown[]) =>
        handlers.get(name)?.(...(args as never[]))
    }
    const owner = connection('host'),
      member = connection('guest')
    owner('update_media', { file: film, duration: 30 })
    const revision = room.media.revision
    const command = {
      revision,
      kind: 'play',
      timestamp: 4,
      rate: 1,
      state: 'playing',
    }
    member('playback_command', command)
    expect(room.media.playback?.timestamp).toBe(0)
    owner('playback_command', command)
    expect(room.media.playback?.timestamp).toBe(4)
    member('update_media', {
      file: { ...film, fileHash: 'b'.repeat(64) },
      duration: 30,
    })
    expect(room.media.source).toEqual({ kind: 'file', file: film })
    expect(room.media.revision).toBe(revision)
    expect(notify).toHaveBeenCalledWith(
      'playback_updated',
      expect.objectContaining({ sequence: 1 }),
    )
  })
})
