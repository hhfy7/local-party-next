/**
 * clipboard 单元测试
 * 测试剪贴板复制相关函数
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { copyToClipboard, copyRoomInviteLink } from '../clipboard'

describe('copyToClipboard', () => {
  // ============================================
  // 正常流程测试
  // ============================================
  describe('正常流程测试', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      // 模拟 navigator.clipboard 可用
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: vi.fn().mockResolvedValue(undefined),
        },
        writable: true,
        configurable: true,
      })
    })

    it('应使用 navigator.clipboard.writeText 复制文本', async () => {
      await copyToClipboard('test text')

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('test text')
    })

    it('应正确复制 URL', async () => {
      const testUrl = 'https://example.com/room/123'
      await copyToClipboard(testUrl)

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(testUrl)
    })

    it('应正确复制长文本', async () => {
      const longText = 'a'.repeat(10000)
      await copyToClipboard(longText)

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(longText)
    })
  })

  // ============================================
  // 降级方案测试
  // ============================================
  describe('降级方案测试', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      // 模拟 navigator.clipboard 不可用
      Object.defineProperty(navigator, 'clipboard', {
        value: undefined,
        writable: true,
        configurable: true,
      })

      const mockTextArea = {
        value: '',
        style: {},
        focus: vi.fn(),
        select: vi.fn(),
      }

      vi.spyOn(document, 'createElement').mockReturnValue(
        mockTextArea as unknown as HTMLTextAreaElement,
      )
      vi.spyOn(document.body, 'appendChild').mockImplementation(vi.fn())
      vi.spyOn(document.body, 'removeChild').mockImplementation(vi.fn())
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('navigator.clipboard 不可用时应使用降级方案', async () => {
      await copyToClipboard('fallback text')

      expect(document.createElement).toHaveBeenCalledWith('textarea')
      expect(document.body.appendChild).toHaveBeenCalled()
      expect(document.body.removeChild).toHaveBeenCalled()
    })

    it('降级方案应设置正确的样式', async () => {
      const mockTextArea = {
        value: '',
        style: {
          position: '',
          left: '',
          top: '',
        },
        focus: vi.fn(),
        select: vi.fn(),
      }

      vi.spyOn(document, 'createElement').mockReturnValue(
        mockTextArea as unknown as HTMLTextAreaElement,
      )
      vi.spyOn(document.body, 'appendChild').mockImplementation(vi.fn())
      vi.spyOn(document.body, 'removeChild').mockImplementation(vi.fn())

      await copyToClipboard('test')

      expect(mockTextArea.style.position).toBe('fixed')
      expect(mockTextArea.style.left).toBe('-9999px')
      expect(mockTextArea.style.top).toBe('0')
    })

    it('降级方案应设置 textarea 的值', async () => {
      const mockTextArea = {
        value: '',
        style: {},
        focus: vi.fn(),
        select: vi.fn(),
      }

      vi.spyOn(document, 'createElement').mockReturnValue(
        mockTextArea as unknown as HTMLTextAreaElement,
      )
      vi.spyOn(document.body, 'appendChild').mockImplementation(vi.fn())
      vi.spyOn(document.body, 'removeChild').mockImplementation(vi.fn())

      const testText = '要复制的文本'
      await copyToClipboard(testText)

      expect(mockTextArea.value).toBe(testText)
    })
  })

  // ============================================
  // 异常处理测试
  // ============================================
  describe('异常处理测试', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      // 模拟 navigator.clipboard 可用但失败
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: vi.fn().mockRejectedValue(new Error('Clipboard error')),
        },
        writable: true,
        configurable: true,
      })
    })

    it('复制失败时应捕获异常并打印错误日志', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(vi.fn())
      const mockToast = {
        error: vi.fn(),
      }
      vi.doMock('react-hot-toast', () => ({ default: mockToast }))

      await copyToClipboard('test')

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        'Copy failed',
        expect.any(Error),
      )
    })
  })
})

describe('copyRoomInviteLink', () => {
  // ============================================
  // 正常流程测试
  // ============================================
  describe('正常流程测试', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      // 模拟 navigator.clipboard 可用
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: vi.fn().mockResolvedValue(undefined),
        },
        writable: true,
        configurable: true,
      })
    })

    it('应成功生成并复制邀请链接（带 token）', async () => {
      const mockSocketWithToken = {
        emit: vi.fn(
          (
            _event: string,
            _data: unknown,
            callback: (res: { success: boolean; token?: string }) => void,
          ) => {
            callback({ success: true, token: 'abc123' })
          },
        ),
      }

      const result = await copyRoomInviteLink(
        'room123',
        mockSocketWithToken as unknown as any,
      )

      expect(result).toBe(true)
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining('/room/room123?token=abc123'),
      )
    })

    it('socket 为空时应返回 false', async () => {
      const result = await copyRoomInviteLink('room123', null)

      expect(result).toBe(false)
    })

    it('应处理房间无密码的降级情况', async () => {
      const mockSocketNoPassword = {
        emit: vi.fn(
          (
            _event: string,
            _data: unknown,
            callback: (res: { success: boolean; error?: string }) => void,
          ) => {
            callback({ success: false, error: '房间无密码' })
          },
        ),
      }

      const result = await copyRoomInviteLink(
        'room123',
        mockSocketNoPassword as unknown as any,
      )

      expect(result).toBe(true)
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining('/room/room123'),
      )
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.not.stringContaining('token='),
      )
    })
  })

  // ============================================
  // 异常情况测试
  // ============================================
  describe('异常情况测试', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      // 模拟 navigator.clipboard 可用
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: vi.fn().mockResolvedValue(undefined),
        },
        writable: true,
        configurable: true,
      })
    })

    it('generate_invite_token 失败时应返回 false', async () => {
      const mockSocketError = {
        emit: vi.fn(
          (
            _event: string,
            _data: unknown,
            callback: (res: { success: boolean; error?: string }) => void,
          ) => {
            callback({ success: false, error: 'Unknown error' })
          },
        ),
      }

      const result = await copyRoomInviteLink(
        'room123',
        mockSocketError as unknown as any,
      )

      expect(result).toBe(false)
    })

    it('复制到剪贴板失败时应返回 false', async () => {
      const mockSocketSuccess = {
        emit: vi.fn(
          (
            _event: string,
            _data: unknown,
            callback: (res: { success: boolean; token?: string }) => void,
          ) => {
            callback({ success: true, token: 'abc123' })
          },
        ),
      }

      // 模拟剪贴板写入失败
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: vi
            .fn()
            .mockRejectedValue(new Error('Clipboard write failed')),
        },
        writable: true,
        configurable: true,
      })

      const result = await copyRoomInviteLink(
        'room123',
        mockSocketSuccess as unknown as any,
      )

      expect(result).toBe(false)
    })
  })
})
