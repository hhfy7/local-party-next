/**
 * storage 单元测试
 * 测试本地存储和 IndexedDB 相关的持久化函数
 */

import { del } from 'idb-keyval'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  saveNickname,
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
      saveLastRoom('room-123')

      expect(localStorage.getItem(LAST_ROOM_KEY)).toBe('room-123')
    })

    it('应覆盖之前保存的房间 ID', () => {
      saveLastRoom('room-1')
      saveLastRoom('room-2')

      expect(getLastRoom()).toBe('room-2')
    })
  })

  // ============================================
  // getLastRoom 测试
  // ============================================
  describe('getLastRoom', () => {
    it('应返回存储的房间 ID', () => {
      saveLastRoom('test-room')

      expect(getLastRoom()).toBe('test-room')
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
      saveLastRoom('room-to-clear')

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

const records = vi.hoisted(() => new Map<string, unknown>())
vi.mock('idb-keyval', () => ({
  set: async (key: string, data: unknown) => {
    records.set(key, data)
  },
  get: async (key: string) => records.get(key),
  del: vi.fn(async (key: string) => {
    records.delete(key)
  }),
}))

describe('文件句柄只属于当前场次', () => {
  beforeEach(() => {
    records.clear()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  it('同号新房不读取旧句柄，旧房晚清理只影响自己的记录', async () => {
    const old = { name: 'old.mp4' } as FileSystemFileHandle
    const current = { name: 'new.mp4' } as FileSystemFileHandle
    records.set('lp_video_ROOM1', {
      handle: old,
      expiresAt: Date.now() + 60_000,
    })
    await saveVideoHandle('old', old)
    expect(await getVideoHandle('new')).toBeNull()
    await saveVideoHandle('new', current)
    await clearVideoHandle('old')
    expect(await getVideoHandle('new')).toBe(current)
    expect(records.has('lp_video_ROOM1')).toBe(true)
  })
  it('满 24 小时过期，不再提供恢复入口', async () => {
    const file = { name: 'old.mp4' } as FileSystemFileHandle
    await saveVideoHandle('instance', file)
    vi.advanceTimersByTime(86_400_000 - 1)
    expect(await getVideoHandle('instance')).toBe(file)
    vi.advanceTimersByTime(1)
    expect(await getVideoHandle('instance')).toBeNull()
    expect(records.size).toBe(0)
  })
})

describe('P2-05 本标签的恢复信息', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })
  it.each(['getItem', 'setItem', 'removeItem'] as const)(
    '拒绝 %s 时仍能在当前文档继续',
    async operation => {
      vi.resetModules()
      const storage = await import('../storage')
      localStorage.setItem('last_visited_room', 'older')
      vi.spyOn(Storage.prototype, operation).mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError')
      })
      storage.clearLastRoom()
      const id = storage.getClientId()
      expect(storage.getClientId()).toBe(id)
      storage.saveNickname('本地')
      expect(storage.getNickname()).toBe('本地')
      const session = { instanceId: 'new', resumeToken: 'secret' }
      expect(storage.saveRoomSession('ROOM1', session)).toBe(false)
      expect(storage.getRoomSession('ROOM1')).toEqual(session)
      expect(storage.getLastRoom()).toBeNull()
    },
  )
  it('关房时 IndexedDB 同步拒绝访问也不能打断退房或保留回房入口', async () => {
    vi.resetModules()
    const storage = await import('../storage')
    const session = { instanceId: 'active', resumeToken: 'token' }
    storage.saveRoomSession('ROOM1', session)
    storage.saveLastRoom('ROOM1')
    vi.mocked(del).mockImplementationOnce(() => {
      throw new DOMException('blocked', 'SecurityError')
    })

    expect(() => storage.clearRoomSession('ROOM1', session)).not.toThrow()
    expect(del).toHaveBeenCalledWith('lp_video_instance_active')
    expect(storage.getRoomSession('ROOM1')).toBeUndefined()
    expect(storage.getLastRoom()).toBeNull()
  })
  it('同号新房不继承无归属的旧值，旧房晚清理不删除新凭据', async () => {
    vi.resetModules()
    const storage = await import('../storage')
    localStorage.setItem('lp_session_ROOM1', 'orphan-token')
    expect(storage.getRoomSession('ROOM1')).toBeUndefined()
    const old = { instanceId: 'old', resumeToken: 'previous' }
    const current = { instanceId: 'new', resumeToken: 'current' }
    storage.saveRoomSession('ROOM1', old)
    storage.saveRoomSession('ROOM1', current)
    storage.clearRoomSession('ROOM1', old)
    expect(storage.getRoomSession('ROOM1')).toEqual(current)
    expect(localStorage.getItem('lp_session_ROOM1')).toBe('orphan-token')
  })
})
