/**
 * version 单元测试
 * 测试版本信息获取和展示相关的函数
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  getAppVersion,
  printVersionInfo,
  getVersionString,
  isNewVersion,
} from '../version'

describe('version - getAppVersion', () => {
  // ============================================
  // 正常流程测试
  // ============================================
  describe('正常流程测试', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      // 设置全局变量
      ;(window as any).__APP_VERSION__ = '1.2.3'
      ;(window as any).__APP_COMMIT_HASH__ = 'abc123def'
      ;(window as any).__APP_COMMIT_MESSAGE__ = 'feat: add new feature'
      ;(window as any).__APP_BUILD_TIME__ = '2024-01-15 10:30:00'
      ;(window as any).__APP_BRANCH__ = 'main'
      ;(window as any).__APP_HAS_CHANGES__ = true
    })

    afterEach(() => {
      vi.restoreAllMocks()
      // 清理全局变量
      delete (window as any).__APP_VERSION__
      delete (window as any).__APP_COMMIT_HASH__
      delete (window as any).__APP_COMMIT_MESSAGE__
      delete (window as any).__APP_BUILD_TIME__
      delete (window as any).__APP_BRANCH__
      delete (window as any).__APP_HAS_CHANGES__
    })

    it('应返回正确的版本信息对象', () => {
      const version = getAppVersion()

      expect(version.version).toBe('1.2.3')
      expect(version.commitHash).toBe('abc123def')
      expect(version.commitMessage).toBe('feat: add new feature')
      expect(version.buildTime).toBe('2024-01-15 10:30:00')
      expect(version.branch).toBe('main')
      expect(version.hasChanges).toBe(true)
    })

    it('返回的对象应有正确的接口结构', () => {
      const version = getAppVersion()

      expect(version).toHaveProperty('version')
      expect(version).toHaveProperty('commitHash')
      expect(version).toHaveProperty('commitMessage')
      expect(version).toHaveProperty('buildTime')
      expect(version).toHaveProperty('branch')
      expect(version).toHaveProperty('hasChanges')
    })
  })

  // ============================================
  // 默认值测试
  // ============================================
  describe('默认值测试', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      // 确保全局变量未定义
      delete (window as any).__APP_VERSION__
      delete (window as any).__APP_COMMIT_HASH__
      delete (window as any).__APP_COMMIT_MESSAGE__
      delete (window as any).__APP_BUILD_TIME__
      delete (window as any).__APP_BRANCH__
      delete (window as any).__APP_HAS_CHANGES__
    })

    it('未定义版本时应返回默认值', () => {
      const version = getAppVersion()

      expect(version.version).toBe('dev-unknown')
      expect(version.commitHash).toBe('unknown')
    })

    it('未定义提交信息时应返回默认值', () => {
      const version = getAppVersion()

      expect(version.commitMessage).toBe('unknown')
    })

    it('未定义分支时应返回默认值', () => {
      const version = getAppVersion()

      expect(version.branch).toBe('unknown')
    })

    it('未定义是否有更改时应返回 false', () => {
      const version = getAppVersion()

      expect(version.hasChanges).toBe(false)
    })
  })
})

describe('version - getVersionString', () => {
  // ============================================
  // 格式测试
  // ============================================
  describe('格式测试', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      ;(window as any).__APP_VERSION__ = '1.0.0'
      ;(window as any).__APP_COMMIT_HASH__ = 'abc123'
      ;(window as any).__APP_BRANCH__ = 'main'
    })

    afterEach(() => {
      vi.restoreAllMocks()
      delete (window as any).__APP_VERSION__
      delete (window as any).__APP_COMMIT_HASH__
      delete (window as any).__APP_BRANCH__
    })

    it('应返回正确格式的版本字符串', () => {
      const versionString = getVersionString()

      expect(versionString).toBe('1.0.0 (abc123) [main]')
    })

    it('应包含版本号', () => {
      const versionString = getVersionString()

      expect(versionString).toContain('1.0.0')
    })

    it('应包含提交哈希', () => {
      const versionString = getVersionString()

      expect(versionString).toContain('abc123')
    })

    it('应包含分支名称', () => {
      const versionString = getVersionString()

      expect(versionString).toContain('[main]')
    })
  })
})

describe('version - isNewVersion', () => {
  // ============================================
  // 正常流程测试
  // ============================================
  describe('正常流程测试', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      ;(window as any).__APP_COMMIT_HASH__ = 'current123'
    })

    afterEach(() => {
      vi.restoreAllMocks()
      delete (window as any).__APP_COMMIT_HASH__
    })

    it('未传入旧哈希时应返回 true', () => {
      expect(isNewVersion()).toBe(true)
    })

    it('传入 undefined 时应返回 true', () => {
      expect(isNewVersion(undefined)).toBe(true)
    })

    it('哈希不同时应返回 true', () => {
      expect(isNewVersion('old123')).toBe(true)
    })

    it('哈希相同时应返回 false', () => {
      expect(isNewVersion('current123')).toBe(false)
    })

    it('当前哈希为 unknown 时应返回 false', () => {
      ;(window as any).__APP_COMMIT_HASH__ = 'unknown'

      expect(isNewVersion('old123')).toBe(false)
    })
  })
})

describe('version - printVersionInfo', () => {
  // ============================================
  // 控制台输出测试
  // ============================================
  describe('控制台输出测试', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      ;(window as any).__APP_VERSION__ = '1.0.0'
      ;(window as any).__APP_COMMIT_HASH__ = 'abc123'
      ;(window as any).__APP_COMMIT_MESSAGE__ = 'test commit'
      ;(window as any).__APP_BUILD_TIME__ = '2024-01-15 10:30:00'
      ;(window as any).__APP_BRANCH__ = 'main'
      ;(window as any).__APP_HAS_CHANGES__ = false
    })

    afterEach(() => {
      vi.restoreAllMocks()
      delete (window as any).__APP_VERSION__
      delete (window as any).__APP_COMMIT_HASH__
      delete (window as any).__APP_COMMIT_MESSAGE__
      delete (window as any).__APP_BUILD_TIME__
      delete (window as any).__APP_BRANCH__
      delete (window as any).__APP_HAS_CHANGES__
    })

    it('应调用 console.log 打印版本标题', () => {
      const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(vi.fn())

      printVersionInfo()

      expect(consoleLogSpy).toHaveBeenCalled()
    })

    it('应调用 console.group 和 console.table', () => {
      const consoleGroupSpy = vi
        .spyOn(console, 'group')
        .mockImplementation(vi.fn())
      const consoleTableSpy = vi
        .spyOn(console, 'table')
        .mockImplementation(vi.fn())
      const consoleGroupEndSpy = vi
        .spyOn(console, 'groupEnd')
        .mockImplementation(vi.fn())

      printVersionInfo()

      expect(consoleGroupSpy).toHaveBeenCalledWith('版本信息')
      expect(consoleTableSpy).toHaveBeenCalled()
      expect(consoleGroupEndSpy).toHaveBeenCalled()
    })

    it('table 数据应包含版本信息', () => {
      const consoleTableSpy = vi
        .spyOn(console, 'table')
        .mockImplementation(vi.fn())

      printVersionInfo()

      const tableCall = consoleTableSpy.mock.calls[0][0]
      expect(tableCall['版本']).toBe('1.0.0')
      expect(tableCall['提交哈希']).toBe('abc123')
    })

    it('hasChanges 为 true 时应显示"是"', () => {
      ;(window as any).__APP_HAS_CHANGES__ = true
      const consoleTableSpy = vi
        .spyOn(console, 'table')
        .mockImplementation(vi.fn())

      printVersionInfo()

      const tableCall = consoleTableSpy.mock.calls[0][0]
      expect(tableCall['有更改']).toBe('是')
    })

    it('hasChanges 为 false 时应显示"否"', () => {
      const consoleTableSpy = vi
        .spyOn(console, 'table')
        .mockImplementation(vi.fn())

      printVersionInfo()

      const tableCall = consoleTableSpy.mock.calls[0][0]
      expect(tableCall['有更改']).toBe('否')
    })
  })
})
