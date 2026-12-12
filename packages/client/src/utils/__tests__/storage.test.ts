/**
 * storage 单元测试
 * 测试本地存储和 IndexedDB 相关的持久化函数
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  saveNickname,
  saveRoomSession,
  getRoomSession,
  clearRoomSession,
  getNickname,
  saveLastRoom,
  getLastRoom,
  clearLastRoom,
  getClientId,
  saveVideoHandle,
  getVideoHandle,
  clearVideoHandle,
} from '../storage'

describe('storage - Nickname', () => {
  const NICNAME_KEY = 'lp_username'

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // ============================================
  // saveNickname 测试
  // ============================================
  describe('saveNickname', () => {
    it('应将昵称数据保存到 localStorage', () => {
      saveNickname('测试用户')

      const stored = localStorage.getItem(NICNAME_KEY)
      const parsed = JSON.parse(stored!)

      expect(parsed.value).toBe('测试用户')
      expect(parsed.expiresAt).toBeGreaterThan(Date.now())
    })

    it('应设置 7 天过期时间', () => {
      const now = Date.now()
      saveNickname('用户')

      const stored = localStorage.getItem(NICNAME_KEY)
      const parsed = JSON.parse(stored!)
      const expectedExpiry = now + 7 * 24 * 60 * 60 * 1000

      // 允许 1 秒误差
      expect(Math.abs(parsed.expiresAt - expectedExpiry)).toBeLessThan(1000)
    })
  })

  // ============================================
  // getNickname 测试
  // ============================================
  describe('getNickname', () => {
    it('应返回存储的昵称', () => {
      saveNickname('测试昵称')

      expect(getNickname()).toBe('测试昵称')
    })

    it('无存储数据时返回 null', () => {
      localStorage.clear()

      expect(getNickname()).toBe(null)
    })

    it('数据过期时应清除并返回 null', () => {
      const expiredData = {
        value: '过期用户',
        expiresAt: Date.now() - 1000, // 已过期
      }
      localStorage.setItem(NICNAME_KEY, JSON.stringify(expiredData))

      expect(getNickname()).toBe(null)
      expect(localStorage.getItem(NICNAME_KEY)).toBe(null)
    })

    it('JSON 解析失败时应返回 null', () => {
      localStorage.setItem(NICNAME_KEY, 'invalid json')

      expect(getNickname()).toBe(null)
    })
  })
})

describe('storage - Last Room', () => {
  const LAST_ROOM_KEY = 'last_visited_room'

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  // ============================================
  // saveLastRoom 测试
  // ============================================
  describe('saveLastRoom', () => {
    it('应保存房间 ID', () => {
      saveLastRoom({ roomId: 'room-123', sessionId: 'demo' })

      expect(JSON.parse(localStorage.getItem(LAST_ROOM_KEY)!)).toEqual({
        roomId: 'room-123',
        sessionId: 'demo',
      })
    })

    it('应覆盖之前保存的房间 ID', () => {
      saveLastRoom({ roomId: 'room-1', sessionId: 'demo' })
      saveLastRoom({ roomId: 'room-2', sessionId: 'demo' })

      expect(getLastRoom()?.roomId).toBe('room-2')
    })
  })

  // ============================================
  // getLastRoom 测试
  // ============================================
  describe('getLastRoom', () => {
    it('应返回存储的房间 ID', () => {
      saveLastRoom({ roomId: 'test-room', sessionId: 'demo' })

      expect(getLastRoom()?.roomId).toBe('test-room')
    })

    it('无数据时返回 null', () => {
      expect(getLastRoom()).toBe(null)
    })
  })

  // ============================================
  // clearLastRoom 测试
  // ============================================
  describe('clearLastRoom', () => {
    it('应清除存储的房间 ID', () => {
      saveLastRoom({ roomId: 'room-to-clear', sessionId: 'demo' })

      clearLastRoom()

      expect(getLastRoom()).toBe(null)
    })
  })
})

describe('storage - Client ID', () => {
  const CLIENT_ID_KEY = 'lp_client_id'

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  // ============================================
  // getClientId 测试
  // ============================================
  describe('getClientId', () => {
    it('应返回已存储的 client ID', () => {
      const storedId = 'existing-client-id'
      localStorage.setItem(CLIENT_ID_KEY, storedId)

      expect(getClientId()).toBe(storedId)
    })

    it('在局域网 HTTP 下也能生成新的客户端 ID', () => {
      const clientId = getClientId()

      expect(clientId).toBeDefined()
      expect(clientId).toMatch(/^[0-9a-f]{32}$/)
      expect(localStorage.getItem(CLIENT_ID_KEY)).toBe(clientId)
    })

    it('每次调用应返回相同的 ID', () => {
      const id1 = getClientId()
      const id2 = getClientId()

      expect(id1).toBe(id2)
    })
  })
})

describe('storage - Video Handle (IndexedDB)', () => {
  // ============================================
  // saveVideoHandle 测试
  // ============================================
  describe('saveVideoHandle', () => {
    it('函数应在浏览器环境中定义', () => {
      // 此测试验证函数是否正确导出
      // IndexedDB 相关测试在集成测试中验证
      expect(typeof saveVideoHandle).toBe('function')
    })
  })

  // ============================================
  // getVideoHandle 测试
  // ============================================
  describe('getVideoHandle', () => {
    it('函数应在浏览器环境中定义', () => {
      expect(typeof getVideoHandle).toBe('function')
    })
  })

  // ============================================
  // clearVideoHandle 测试
  // ============================================
  describe('clearVideoHandle', () => {
    it('函数应在浏览器环境中定义', () => {
      expect(typeof clearVideoHandle).toBe('function')
    })
  })
})

it('旧标签页的迟到清理不会删除同号新场的凭据和回房入口', () => {
  const next = { roomId: 'ABCDE', sessionId: 'next' }
  saveRoomSession(next.roomId, next.sessionId, 'token')
  saveLastRoom(next)
  clearRoomSession(next.roomId, 'old')
  expect(getRoomSession(next.roomId, 'old')).toBeUndefined()
  expect(getRoomSession(next.roomId, 'next')).toBe('token')
  expect(getLastRoom()).toEqual(next)
  clearRoomSession(next.roomId, 'next')
  expect(getLastRoom()).toBeNull()
})
