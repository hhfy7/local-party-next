import type { Server, Socket } from 'socket.io'
import {
  chatContent,
  containsInviteToken,
  parseVideoInput,
  type VideoInput,
} from '@local-party/shared/videoLinks'
import {
  isActiveShare,
  MAX_CONTENT_LEN,
  mergeChatMessage,
  type RecommendationMessage,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@local-party/shared'
import { roomStore } from '../../state/roomStore'
import type { RoomState } from '../../state/RoomState'
import { appendMessage, claimMessage } from '../../state/chat'
import { expandShortLink, recommendationSummary } from '../../sources/sharing'
import { SourceError } from '../../sources/types'

// The opaque short code is never included in a room snapshot or broadcast.
const retries = new WeakMap<RecommendationMessage, VideoInput>()
const requests = new WeakMap<RoomState, { sender: string; at: number }[]>()
function allow(room: RoomState, sender: string) {
  const now = Date.now()
  const recent = (requests.get(room) ?? []).filter(a => a.at > now - 60_000)
  if (
    recent.length >= 36 ||
    recent.filter(a => a.sender === sender).length >= 8
  )
    return false
  recent.push({ sender, at: now })
  requests.set(room, recent)
  return true
}

export function registerChatHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) {
  const currentRoom = () => roomStore.findRoomByUserSocketId(socket.id)
  function update(room: RoomState, message: RecommendationMessage) {
    room.messages = mergeChatMessage(room.messages, message)
    io.to(room.id).emit('receive_message', message)
  }

  async function load(
    room: RoomState,
    message: RecommendationMessage,
    input: VideoInput,
    sender: string,
  ) {
    const current = () =>
      roomStore.getRoom(room.id) === room && room.messages.includes(message)
    let link = input
    try {
      if (!allow(room, sender))
        throw new SourceError('busy', '推荐过于频繁，请稍后重试')
      if ('code' in link) link = await expandShortLink(room, link)
      if (!current()) return
      const video = await recommendationSummary(room, link)
      if (current())
        update(room, {
          ...message,
          videoId: link.videoId,
          partId: link.partId,
          state: { status: 'ready', video },
        })
    } catch (error) {
      if (!current()) return
      const detail =
        error instanceof SourceError && !error.diagnostic
          ? error.message
          : 'code' in link
            ? '无法展开短链，请重试或改发完整链接'
            : '影片信息加载失败，请稍后重试'
      const failed: RecommendationMessage = {
        ...message,
        ...('videoId' in link && {
          videoId: link.videoId,
          partId: link.partId,
        }),
        state: {
          status: 'failed',
          error: detail,
          ...(error instanceof SourceError &&
            error.diagnostic && { providerUnavailable: true }),
        },
      }
      retries.set(failed, link)
      update(room, failed)
    }
  }

  socket.on('send_message', (data, reply) => {
    if (typeof reply !== 'function') return
    const room = currentRoom()
    const user = room?.users.find(member => member.id === socket.id)
    if (
      !room ||
      !user ||
      user.awaitingReceipt ||
      !data ||
      typeof data.content !== 'string' ||
      containsInviteToken(data.content) ||
      typeof data.id !== 'string' ||
      !/^[a-zA-Z0-9-]{1,128}$/.test(data.id)
    )
      return reply({ success: false })
    const link =
      data.recommendation === undefined
        ? null
        : parseVideoInput(data.recommendation)
    const content = link ? data.content.trim() : chatContent(data.content)
    if (
      content === null ||
      (link
        ? !link.success ||
          content.length > MAX_CONTENT_LEN ||
          /https?:\/\//i.test(content)
        : !content)
    )
      return reply({ success: false })
    const id = claimMessage(room, user, data.id)
    if (!id) return reply({ success: true })
    const author = { memberId: user.clientId, username: user.username, content }
    if (!link?.success) {
      appendMessage(
        io,
        room,
        {
          ...author,
          type: 'text',
          ...(data.plain === true && { plain: true as const }),
        },
        id,
      )
      return reply({ success: true })
    }
    const message = appendMessage(
      io,
      room,
      {
        ...author,
        type: 'recommendation',
        provider: link.provider,
        ...('videoId' in link && {
          videoId: link.videoId,
          partId: link.partId,
        }),
        ...(data.appTitle === true && { appTitle: true }),
        state: { status: 'loading' },
      },
      id,
    )
    reply({ success: true })
    if (message.type === 'recommendation')
      void load(room, message, link, user.clientId)
  })

  socket.on('retry_recommendation', id => {
    const room = currentRoom()
    const user = room?.users.find(member => member.id === socket.id)
    const message = room?.messages.find(m => m.id === id)
    if (
      !room ||
      !user ||
      user.awaitingReceipt ||
      message?.type !== 'recommendation' ||
      message.state.status !== 'failed'
    )
      return
    const link = retries.get(message)
    if (!link) return
    const pending: RecommendationMessage = {
      ...message,
      state: { status: 'loading' },
    }
    update(room, pending)
    void load(room, pending, link, user.clientId)
  })

  socket.on('clear_chat_history', () => {
    const room = currentRoom()
    if (!room || room.hostId !== socket.id) return
    room.messages = room.messages.filter(isActiveShare)
    io.to(room.id).emit('chat_cleared')
  })
}
