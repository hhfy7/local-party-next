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
  it('P1-01 / P1-02 只有房主能发布，成员仅上报匹配，广播丢弃多余字段', () => {
    const host = buildMockUser({ id: 'host' })
    const guest = buildMockUser({ id: 'guest' })
    const room = buildMockRoom({ users: [host, guest], hostId: host.id })
    room.hostMemberId = host.clientId
    room.resumeTokens.set(host.clientId, {
      requestId: 'current',
      token: 'host-only',
    })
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
    owner('publish_file', { requestId: 'expired', file: film, revision: 0 })
    expect(room.media.source).toBeNull()
    member('publish_file', { requestId: 'current', file: film, revision: 0 })
    expect(room.media.source).toBeNull()
    owner('publish_file', {
      requestId: 'current',
      file: { ...film, private: 'secret' },
      revision: 0,
    })
    expect(room.media.source).toEqual({ kind: 'file', file: film })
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
    Object.assign(guest, {
      private: 'secret',
      fileName: 'wrong.mp4',
      fileHash: 'b'.repeat(64),
      fileSize: 55,
      videoDuration: 55,
    })
    member('report_file_match', {
      revision,
      matched: false,
      duration: 55,
      file: film,
    })
    expect(notify).toHaveBeenLastCalledWith('user_updated', {
      id: guest.id,
      clientId: guest.clientId,
      roomId: guest.roomId,
      username: guest.username,
    })
    expect(JSON.stringify(notify.mock.calls)).not.toContain('secret')
    member('report_file_match', {
      revision,
      matched: true,
      status: 'ready',
      duration: 30,
    })
    expect(guest).toMatchObject({
      matchedRevision: revision,
      playbackStatus: 'ready',
    })
    member('report_file_match', { revision: revision - 1, matched: false })
    expect(guest.matchedRevision).toBe(revision)
    owner('publish_file', {
      requestId: 'current',
      file: null,
      revision: revision - 1,
    })
    member('publish_file', { requestId: 'current', file: null, revision })
    expect(room.media.source).toEqual({ kind: 'file', file: film })
    expect(room.media.revision).toBe(revision)
    expect(notify).toHaveBeenCalledWith(
      'playback_updated',
      expect.objectContaining({ sequence: 1 }),
    )
  })
})
