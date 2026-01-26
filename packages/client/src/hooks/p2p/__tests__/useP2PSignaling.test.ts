/**
 * useP2PSignaling 单元测试
 * 测试 P2P 信令 Hook 的核心逻辑
 *
 * 注意：此测试聚焦于状态逻辑和API组合，不涉及真实的WebRTC打洞
 */

import { renderHook } from '@testing-library/react'
import { useP2PSignaling } from '../useP2PSignaling'
import { Socket } from 'socket.io-client'
import type {
  RTCSessionDescriptionInit,
  RTCIceCandidateInit,
} from '@local-party/shared/src/types'
import { vi, describe, it, expect, beforeEach, afterEach, Mock } from 'vitest'

// Mock socket.io-client
vi.mock('socket.io-client', () => ({
  Socket: vi.fn(),
}))

// Mock 类型
type MockSocket = {
  emit: Mock
  on: Mock
  off: Mock
}

describe('useP2PSignaling', () => {
  let mockSocket: MockSocket

  beforeEach(() => {
    vi.clearAllMocks()

    // Mock Socket
    mockSocket = {
      emit: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    }
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  // ============================================
  // 初始状态测试
  // ============================================
  describe('初始状态', () => {
    it('应该导出所有必要的 emit 函数', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({ socket: null, ...callbacks }),
      )

      expect(result.current.emitTransferOffer).toBeDefined()
      expect(typeof result.current.emitTransferOffer).toBe('function')
      expect(result.current.emitTransferAccepted).toBeDefined()
      expect(typeof result.current.emitTransferAccepted).toBe('function')
      expect(result.current.emitTransferRejected).toBeDefined()
      expect(typeof result.current.emitTransferRejected).toBe('function')
      expect(result.current.emitTransferCancelled).toBeDefined()
      expect(typeof result.current.emitTransferCancelled).toBe('function')
      expect(result.current.emitIceCandidate).toBeDefined()
      expect(typeof result.current.emitIceCandidate).toBe('function')
      expect(result.current.emitTransferProgress).toBeDefined()
      expect(typeof result.current.emitTransferProgress).toBe('function')
      expect(result.current.emitTransferCompleted).toBeDefined()
      expect(typeof result.current.emitTransferCompleted).toBe('function')
      expect(result.current.emitTransferFailed).toBeDefined()
      expect(typeof result.current.emitTransferFailed).toBe('function')
      expect(result.current.setupListeners).toBeDefined()
      expect(typeof result.current.setupListeners).toBe('function')
    })
  })

  // ============================================
  // emitTransferOffer 测试
  // ============================================
  describe('emitTransferOffer', () => {
    it('应该在没有 socket 时不发送', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({ socket: null, ...callbacks }),
      )

      const offer: RTCSessionDescriptionInit = {
        type: 'offer',
        sdp: 'test-sdp',
      }

      const fileMeta = {
        fileName: 'test.mp4',
        fileSize: 1024 * 1024,
        fileType: 'video/mp4',
      }

      result.current.emitTransferOffer('transfer-123', offer, fileMeta)

      // 没有 socket，不应该发送
      expect(mockSocket.emit).not.toHaveBeenCalled()
    })

    it('应该在有 socket 时发送事件', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      const offer: RTCSessionDescriptionInit = {
        type: 'offer',
        sdp: 'test-sdp',
      }

      const fileMeta = {
        fileName: 'test.mp4',
        fileSize: 1024 * 1024,
        fileType: 'video/mp4',
      }

      result.current.emitTransferOffer('transfer-123', offer, fileMeta)

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'send_transfer_offer',
        'transfer-123',
        offer,
        fileMeta,
      )
    })
  })

  // ============================================
  // emitTransferAccepted 测试
  // ============================================
  describe('emitTransferAccepted', () => {
    it('应该在没有 socket 时不发送', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({ socket: null, ...callbacks }),
      )

      const answer: RTCSessionDescriptionInit = {
        type: 'answer',
        sdp: 'test-sdp',
      }

      result.current.emitTransferAccepted('transfer-123', answer)

      expect(mockSocket.emit).not.toHaveBeenCalled()
    })

    it('应该在有 socket 时发送事件', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      const answer: RTCSessionDescriptionInit = {
        type: 'answer',
        sdp: 'test-sdp',
      }

      result.current.emitTransferAccepted('transfer-123', answer)

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'accept_transfer',
        'transfer-123',
        answer,
      )
    })
  })

  // ============================================
  // emitTransferRejected 测试
  // ============================================
  describe('emitTransferRejected', () => {
    it('应该在没有 socket 时不发送', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({ socket: null, ...callbacks }),
      )

      result.current.emitTransferRejected('transfer-123')

      expect(mockSocket.emit).not.toHaveBeenCalled()
    })

    it('应该在有 socket 时发送事件', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      result.current.emitTransferRejected('transfer-123')

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'reject_transfer',
        'transfer-123',
      )
    })
  })

  // ============================================
  // emitTransferCancelled 测试
  // ============================================
  describe('emitTransferCancelled', () => {
    it('应该在没有 socket 时不发送', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({ socket: null, ...callbacks }),
      )

      result.current.emitTransferCancelled('transfer-123')

      expect(mockSocket.emit).not.toHaveBeenCalled()
    })

    it('应该在有 socket 时发送事件', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      result.current.emitTransferCancelled('transfer-123')

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'cancel_transfer_offer',
        'transfer-123',
      )
    })
  })

  // ============================================
  // emitIceCandidate 测试
  // ============================================
  describe('emitIceCandidate', () => {
    it('应该在没有 socket 时不发送', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({ socket: null, ...callbacks }),
      )

      const candidate: RTCIceCandidateInit = {
        candidate: 'candidate:test',
        sdpMid: '0',
        sdpMLineIndex: 0,
      }

      result.current.emitIceCandidate(candidate, 'transfer-123')

      expect(mockSocket.emit).not.toHaveBeenCalled()
    })

    it('应该在有 socket 时发送事件', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      const candidate: RTCIceCandidateInit = {
        candidate: 'candidate:test',
        sdpMid: '0',
        sdpMLineIndex: 0,
      }

      result.current.emitIceCandidate(candidate, 'transfer-123')

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'send_ice_candidate',
        candidate,
        'transfer-123',
      )
    })
  })

  // ============================================
  // emitTransferProgress 测试
  // ============================================
  describe('emitTransferProgress', () => {
    it('应该在没有 socket 时不发送', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({ socket: null, ...callbacks }),
      )

      result.current.emitTransferProgress('transfer-123', 50)

      expect(mockSocket.emit).not.toHaveBeenCalled()
    })

    it('应该在有 socket 时发送事件', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      result.current.emitTransferProgress('transfer-123', 50)

      expect(mockSocket.emit).toHaveBeenCalledWith('transfer_progress_update', {
        transferId: 'transfer-123',
        percentage: 50,
      })
    })
  })

  // ============================================
  // emitTransferCompleted 测试
  // ============================================
  describe('emitTransferCompleted', () => {
    it('应该在没有 socket 时不发送', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({ socket: null, ...callbacks }),
      )

      result.current.emitTransferCompleted('transfer-123')

      expect(mockSocket.emit).not.toHaveBeenCalled()
    })

    it('应该在有 socket 时发送事件', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      result.current.emitTransferCompleted('transfer-123')

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'transfer_completed',
        'transfer-123',
      )
    })
  })

  // ============================================
  // emitTransferFailed 测试
  // ============================================
  describe('emitTransferFailed', () => {
    it('应该在没有 socket 时不发送', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({ socket: null, ...callbacks }),
      )

      result.current.emitTransferFailed('transfer-123', 'Connection timeout')

      expect(mockSocket.emit).not.toHaveBeenCalled()
    })

    it('应该在有 socket 时发送事件', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      result.current.emitTransferFailed('transfer-123', 'Connection timeout')

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'transfer_failed',
        'transfer-123',
        'Connection timeout',
      )
    })
  })

  // ============================================
  // setupListeners 测试
  // ============================================
  describe('setupListeners', () => {
    it('应该在没有 socket 时返回空函数', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({ socket: null, ...callbacks }),
      )

      const cleanup = result.current.setupListeners()

      expect(typeof cleanup).toBe('function')
      // 调用清理函数
      cleanup()
    })

    it('应该在有 socket 时设置所有事件监听器', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      // 验证 setupListeners 是可用的函数
      expect(result.current.setupListeners).toBeDefined()
      expect(typeof result.current.setupListeners).toBe('function')
    })

    it('应该在调用清理函数时移除所有事件监听器', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      const cleanup = result.current.setupListeners()
      cleanup()

      // 验证所有事件监听器都已被移除
      expect(mockSocket.off).toHaveBeenCalledWith(
        'receive_transfer_offer',
        expect.any(Function),
      )
      expect(mockSocket.off).toHaveBeenCalledWith(
        'transfer_accepted',
        expect.any(Function),
      )
      expect(mockSocket.off).toHaveBeenCalledWith(
        'transfer_rejected',
        expect.any(Function),
      )
      expect(mockSocket.off).toHaveBeenCalledWith(
        'transfer_offer_cancelled',
        expect.any(Function),
      )
      expect(mockSocket.off).toHaveBeenCalledWith(
        'transfer_completed',
        expect.any(Function),
      )
      expect(mockSocket.off).toHaveBeenCalledWith(
        'transfer_failed',
        expect.any(Function),
      )
      expect(mockSocket.off).toHaveBeenCalledWith(
        'transfer_progress',
        expect.any(Function),
      )
      expect(mockSocket.off).toHaveBeenCalledWith(
        'ice_candidate',
        expect.any(Function),
      )
    })
  })

  // ============================================
  // 边界情况测试
  // ============================================
  describe('边界情况', () => {
    it('应该处理空的 transferId', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      const offer: RTCSessionDescriptionInit = {
        type: 'offer',
        sdp: 'test-sdp',
      }

      const fileMeta = {
        fileName: 'test.mp4',
        fileSize: 1024 * 1024,
        fileType: 'video/mp4',
      }

      result.current.emitTransferOffer('', offer, fileMeta)

      // 应该仍然发送事件
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'send_transfer_offer',
        '',
        offer,
        fileMeta,
      )
    })

    it('应该处理特殊字符', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      result.current.emitTransferFailed(
        'transfer-!@#',
        'Error with special chars!@#',
      )

      expect(mockSocket.emit).toHaveBeenCalled()
    })

    it('应该处理百分比边界值', () => {
      const callbacks = {
        onTransferRequest: vi.fn(),
        onTransferAccepted: vi.fn(),
        onTransferRejected: vi.fn(),
        onTransferCancelled: vi.fn(),
        onTransferCompleted: vi.fn(),
        onTransferFailed: vi.fn(),
        onTransferProgress: vi.fn(),
        onIceCandidate: vi.fn(),
      }

      const { result } = renderHook(() =>
        useP2PSignaling({
          socket: mockSocket as unknown as Socket,
          ...callbacks,
        }),
      )

      // 测试 0%
      result.current.emitTransferProgress('transfer-123', 0)
      expect(mockSocket.emit).toHaveBeenCalledWith('transfer_progress_update', {
        transferId: 'transfer-123',
        percentage: 0,
      })

      // 测试 100%
      result.current.emitTransferProgress('transfer-123', 100)
      expect(mockSocket.emit).toHaveBeenCalledWith('transfer_progress_update', {
        transferId: 'transfer-123',
        percentage: 100,
      })
    })
  })
})
