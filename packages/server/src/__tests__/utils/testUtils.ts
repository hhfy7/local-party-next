import { defaultSettings } from '@local-party/shared/admin'
import type { Change } from '../../sessions/records'
import { vi, Mock } from 'vitest'
import { Request, Response, NextFunction } from 'express'
import { emptyMedia, type User } from '@local-party/shared'
import type { RoomState } from '../../state/RoomState'

// Mock function with proper typing
export function createMockFn<T extends (...args: any[]) => any>(): Mock<T> {
  return vi.fn()
}

// Create mock Express request
export function createMockRequest(overrides?: Partial<Request>): Request {
  return {
    body: {},
    params: {},
    query: {},
    headers: {},
    method: 'GET',
    url: '/',
    ...overrides,
  } as Request
}

// Create mock Express response
export function createMockResponse(): Response {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    end: vi.fn().mockReturnThis(),
    setHeader: vi.fn().mockReturnThis(),
    getHeader: vi.fn(),
  } as unknown as Response

  return res
}

// Create mock Express next function
export function createMockNext(): NextFunction {
  return vi.fn()
}

// Mock socket.io Socket
export interface MockSocket {
  id: string
  emit: Mock
  to: Mock
  join: Mock
  leave: Mock
  disconnect: Mock
  on: Mock
  handshake: {
    address: string
    headers: Record<string, string>
    query: Record<string, string>
  }
  broadcast: {
    emit: Mock
  }
}

export function createMockSocket(overrides?: Partial<MockSocket>): MockSocket {
  const mockToEmit = vi.fn()
  const mockTo = vi.fn().mockReturnValue({ emit: mockToEmit })

  return {
    id: 'socket-' + Math.random().toString(36).substring(7),
    emit: vi.fn(),
    to: mockTo,
    join: vi.fn(),
    leave: vi.fn(),
    disconnect: vi.fn(),
    on: vi.fn(),
    handshake: {
      address: '127.0.0.1',
      headers: {},
      query: {},
    },
    broadcast: {
      emit: vi.fn(),
    },
    ...overrides,
  }
}

// Mock socket.io Server
export interface MockServer {
  sockets: {
    sockets: Map<string, MockSocket>
    get: Mock<(...args: any[]) => MockSocket | undefined>
  }
  to: Mock
  emit: Mock
}

export function createMockServer(): MockServer {
  const sockets = new Map<string, MockSocket>()

  // Create a mock for to() that returns an object with emit
  const mockToReturn = {
    emit: vi.fn(),
  }
  const mockTo = vi.fn().mockReturnValue(mockToReturn)

  return {
    sockets: {
      sockets,
      get: vi.fn((id: string) => sockets.get(id)),
    },
    to: mockTo,
    emit: vi.fn(),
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

// Async test helpers
export function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function flushPromises(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve))
}

export function itemAt<T>(items: readonly T[], index: number) {
  const item = items[index]
  if (item === undefined) throw new Error('缺少测试数据，索引 ' + index)
  return item
}
