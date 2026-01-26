import { describe, it, expect } from 'vitest'
import {
  buildMockRoom,
  buildMockUser,
  createMockSocket,
} from '../utils/testUtils'

describe('Example Server Tests', () => {
  it('should pass basic test', () => {
    expect(true).toBe(true)
  })

  it('should create mock user correctly', () => {
    const user = buildMockUser({ username: 'Test User' })
    expect(user.username).toBe('Test User')
    expect(user.id).toBeDefined()
    expect(user.clientId).toBeDefined()
  })

  it('should create mock room correctly', () => {
    const room = buildMockRoom({ name: 'Test Room' })
    expect(room.name).toBe('Test Room')
    expect(room.id).toBeDefined()
    expect(room.users).toEqual([])
  })

  it('should create mock socket correctly', () => {
    const socket = createMockSocket()
    expect(socket.emit).toBeDefined()
    expect(socket.broadcast.emit).toBeDefined()
    expect(socket.to).toBeDefined()
    expect(socket.id).toBeDefined()
  })
})
