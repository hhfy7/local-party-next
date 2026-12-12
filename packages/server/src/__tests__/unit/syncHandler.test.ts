import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { registerChatHandlers } from '../../socket/handlers/chatHandler'
import { registerP2PHandlers } from '../../socket/handlers/p2pHandler'
import { registerSyncHandlers } from '../../socket/handlers/syncHandler'
import { roomStore } from '../../state/roomStore'
import { activeTransfers } from '../../state/transferState'
import {
  buildMockRoom,
  buildMockUser,
  createMockSocket,
} from '../utils/testUtils'

const film = { fileName: 'film.mp4', fileSize: 8, fileHash: 'a'.repeat(64) }
afterEach(() => {
  activeTransfers.clear()
  for (const id of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(id)
})

function setupRoom() {
  const host = buildMockUser({ id: 'host', clientId: 'host-client' })
  const guest = buildMockUser({ id: 'guest', clientId: 'guest-client' })
  const room = buildMockRoom({
    users: [host, guest],
    hostId: host.id,
    hostMemberId: host.clientId,
  })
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
    const socket = createMockSocket({ id })
    const client = socket as unknown as Socket<
      ClientToServerEvents,
      ServerToClientEvents
    >
    registerSyncHandlers(io, client)
    registerChatHandlers(io, client)
    registerP2PHandlers(io, client)
    return Object.fromEntries(socket.on.mock.calls) as ClientToServerEvents
  }
  return {
    host,
    guest,
    room,
    notify,
    connection,
    owner: connection(host.id),
    member: connection(guest.id),
  }
}

describe('媒体协议服务端权限', () => {
  it('P1-01 / P1-02 只有房主能发布，成员仅上报匹配，广播丢弃多余字段', () => {
    const { guest, room, notify, owner, member } = setupRoom()
    owner.publish_file({ requestId: 'expired', file: film, revision: 0 })
    expect(room.media.source).toBeNull()
    member.publish_file({ requestId: 'current', file: film, revision: 0 })
    expect(room.media.source).toBeNull()
    const unfiltered = { ...film, private: 'secret' }
    owner.publish_file({
      requestId: 'current',
      file: unfiltered,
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
    } as const
    member.playback_command(command)
    expect(room.media.playback?.timestamp).toBe(0)
    owner.playback_command(command)
    expect(room.media.playback?.timestamp).toBe(4)
    Object.assign(guest, {
      private: 'secret',
      fileName: 'wrong.mp4',
      fileHash: 'b'.repeat(64),
      fileSize: 55,
      videoDuration: 55,
    })
    const mismatch = {
      revision,
      matched: false,
      duration: 55,
      file: film,
    } as const
    member.report_file_match(mismatch)
    expect(notify).toHaveBeenLastCalledWith('user_updated', {
      id: guest.id,
      clientId: guest.clientId,
      roomId: guest.roomId,
      username: guest.username,
    })
    expect(JSON.stringify(notify.mock.calls)).not.toContain('secret')
    member.report_file_match({
      revision,
      matched: true,
      status: 'ready',
      duration: 30,
    })
    expect(guest).toMatchObject({
      matchedRevision: revision,
      playbackStatus: 'ready',
    })
    member.report_file_match({ revision: revision - 1, matched: false })
    expect(guest.matchedRevision).toBe(revision)
    owner.publish_file({
      requestId: 'current',
      file: null,
      revision: revision - 1,
    })
    member.publish_file({ requestId: 'current', file: null, revision })
    expect(room.media.source).toEqual({ kind: 'file', file: film })
    expect(room.media.revision).toBe(revision)
    expect(notify).toHaveBeenCalledWith(
      'playback_updated',
      expect.objectContaining({ sequence: 1 }),
    )
  })
})

describe('聊天确认和历史', () => {
  it('不同成员可用相同请求 ID，同一成员重连后重试不再广播', () => {
    const { host, guest, room, notify, owner, member, connection } = setupRoom()
    const message = { id: 'retry', content: '你好' }
    owner.send_message(message, vi.fn())
    member.send_message(message, vi.fn())
    expect(room.messages).toMatchObject([
      { memberId: host.clientId },
      { memberId: guest.clientId },
    ])
    roomStore.removeMember(room, guest.id)
    roomStore.addMember(room, { ...guest, id: 'reconnected' })
    notify.mockClear()
    const ack = vi.fn()
    connection('reconnected').send_message(message, ack)
    expect(ack).toHaveBeenCalledExactlyOnceWith({ success: true })
    expect(notify).not.toHaveBeenCalled()
  })

  it('清聊后 15 分钟内重试只确认，过期后可重新发送', () => {
    const { guest, room, notify, owner, member } = setupRoom()
    const message = { id: 'retry', content: '你好' }
    member.send_message(message, vi.fn())
    owner.clear_chat_history()
    expect(room.messages).toEqual([])
    notify.mockClear()

    const ack = vi.fn()
    vi.advanceTimersByTime(15 * 60_000 - 1)
    member.send_message(message, ack)
    vi.advanceTimersByTime(1)
    member.send_message(message, ack)
    expect(ack.mock.calls).toEqual([[{ success: true }], [{ success: true }]])
    expect(notify).not.toHaveBeenCalled()
    expect(room.messages).toEqual([])

    vi.advanceTimersByTime(1)
    member.send_message(message, ack)
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      'receive_message',
      expect.objectContaining({ memberId: guest.clientId }),
    )
    expect(room.messages).toMatchObject([
      { memberId: guest.clientId, content: '你好' },
    ])
  })

  it('消息滚出百条历史仍去重，第 2049 个确认只淘汰最早的 ID', () => {
    const { room, owner, notify } = setupRoom()
    const ack = vi.fn()
    const send = (id: number) =>
      owner.send_message({ id: 'msg-' + id, content: String(id) }, ack)
    for (let i = 0; i < 2048; i++) send(i)
    expect(room.messages).toHaveLength(100)
    expect(room.messages[0].content).toBe('1948')
    notify.mockClear()
    ack.mockClear()
    send(0)
    expect(ack).toHaveBeenCalledExactlyOnceWith({ success: true })
    expect(notify).not.toHaveBeenCalled()

    send(2048)
    send(1)
    expect(notify).toHaveBeenCalledOnce()
    send(0)
    expect(notify).toHaveBeenCalledTimes(2)
    expect(room.messages.slice(-2)).toMatchObject([
      { content: '2048' },
      { content: '0' },
    ])
    expect(room.messages).toHaveLength(100)
  })

  it('仅房主可清聊，待接受和传输中的分享保留至结束', () => {
    const { room, owner, guest, member, notify, connection } = setupRoom()
    const other = buildMockUser({ id: 'other' })
    roomStore.addMember(room, other)
    const second = connection(other.id)
    owner.publish_file({ requestId: 'current', file: film, revision: 0 })
    owner.send_message({ id: 'hello', content: '一起看' }, vi.fn())
    const offer = (id: string, receiverId: string) =>
      owner.send_transfer_offer(
        {
          name: film.fileName,
          size: film.fileSize,
          type: 'video/mp4',
          sha256: film.fileHash,
        },
        room.media.revision,
        [{ id, receiverId }],
        vi.fn(),
      )
    offer('old', guest.id)
    member.end_transfer('old', { status: 'rejected' })
    offer('active', guest.id)
    member.accept_transfer('active')
    offer('waiting', other.id)
    notify.mockClear()
    member.clear_chat_history()
    expect(notify).not.toHaveBeenCalled()
    expect(room.messages).toHaveLength(4)

    owner.clear_chat_history()
    expect(notify).toHaveBeenCalledExactlyOnceWith('chat_cleared')
    expect(room.messages).toMatchObject([
      { transferId: 'active', state: { status: 'accepted' } },
      { transferId: 'waiting', state: { status: 'offered' } },
    ])
    member.end_transfer('active', { status: 'completed' })
    second.end_transfer('waiting', { status: 'rejected' })
    expect(room.messages).toMatchObject([
      { transferId: 'active', state: { status: 'completed' } },
      { transferId: 'waiting', state: { status: 'rejected' } },
    ])
    owner.clear_chat_history()
    expect(room.messages).toEqual([])
  })
})
