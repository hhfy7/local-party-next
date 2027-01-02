import { defaultSettings } from '@local-party/shared/admin'
import type { Change } from '../../sessions/records'
import { vi } from 'vitest'
import {
  emptyMedia,
  type ClientToServerEvents,
  type User,
} from '@local-party/shared'
import type { RoomState } from '../../state/RoomState'

type Events = ClientToServerEvents & { disconnect: (reason?: string) => void }

export function createMockSocket(
  id = 'socket-' + Math.random().toString(36).substring(7),
) {
  const on = vi.fn()
  function handler<K extends keyof Events>(
    event: K,
  ): (...args: Parameters<Events[K]>) => void {
    const call = on.mock.calls.find(([name]) => name === event)
    if (!call) throw new Error('未绑定事件 ' + event)
    return call[1]
  }
  return {
    id,
    emit: vi.fn(),
    to: vi.fn().mockReturnValue({ emit: vi.fn() }),
    join: vi.fn(),
    leave: vi.fn(),
    disconnect: vi.fn(),
    on,
    handler,
    send<K extends keyof Events>(event: K, ...args: Parameters<Events[K]>) {
      handler(event)(...args)
    },
    handshake: {
      address: '127.0.0.1',
      headers: {} as Record<string, string>,
    },
  }
}

export function confirmedSocket(id?: string) {
  const socket = Object.assign(createMockSocket(id), {
    timeout: vi.fn().mockReturnThis(),
  })
  socket.emit.mockImplementation((name, _id, confirm) => {
    if (name === 'confirm_room') confirm(null, true)
  })
  return socket
}

export function createMockServer() {
  return {
    sockets: {
      sockets: new Map<string, ReturnType<typeof createMockSocket>>(),
    },
    to: vi.fn().mockReturnValue({ emit: vi.fn() }),
  }
}

export function memoryWriter() {
  const changes: Change[] = []
  return {
    settings: { ...defaultSettings },
    changes,
    async checkpoint() {
      return true
    },
    create(change: Change) {
      changes.push(change)
    },
    async save(batch: Change[]) {
      changes.push(...batch)
      return true
    },
  }
}

// Test data builders
export function buildMockRoom(overrides?: Partial<RoomState>): RoomState {
  return {
    writer: memoryWriter(),
    id: 'room-123',
    instanceId: 'mock-instance',
    name: 'Test Room',
    users: [],
    messages: [],
    media: emptyMedia(),
    hostId: '',
    hostMemberId: '',
    bannedUsers: [],
    resumeTokens: new Map(),
    bannedClients: new Set(),
    ...overrides,
  }
}

export function buildMockUser(overrides?: Partial<User>): User {
  return {
    alias: 'A',
    id: 'user-' + Math.random().toString(36).substring(7),
    username: 'Test User',
    clientId: 'client-' + Math.random().toString(36).substring(7),
    roomId: 'room-123',
    ...overrides,
  }
}

export function itemAt<T>(items: readonly T[], index: number) {
  const item = items[index]
  if (item === undefined) throw new Error('缺少测试数据，索引 ' + index)
  return item
}
