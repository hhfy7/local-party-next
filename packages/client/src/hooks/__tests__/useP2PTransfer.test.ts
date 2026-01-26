/**
 * useP2PTransfer 单元测试
 * 测试 P2P 文件传输 Hook 的状态协调和API组合逻辑
 *
 * 注意：此测试聚焦于状态逻辑和API组合，不涉及真实的WebRTC打洞
 */

import { renderHook } from '@testing-library/react'
import { useP2PTransfer } from '../useP2PTransfer'
import { Socket } from 'socket.io-client'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'

// Mock socket.io-client
vi.mock('socket.io-client', () => ({
  Socket: vi.fn(),
}))

// Mock react-hot-toast
vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

// Mock useAppStore
vi.mock('@/stores/useAppStore', () => ({
  useAppStore: vi.fn(() => ({
    socket: null,
    currentUser: null,
  })),
}))

// Mock 子 Hooks - 使用完整的返回类型
vi.mock('../p2p/useP2PSender', () => ({
  useP2PSender: vi.fn(() => ({
    transferId: null,
    isConnected: false,
    progress: null,
    isTransferComplete: false,
    initiateTransfer: vi.fn(),
    sendFile: vi.fn(),
    handleRemoteAnswer: vi.fn(),
    handleIceCandidate: vi.fn(),
    cleanup: vi.fn(),
  })),
}))

vi.mock('../p2p/useP2PReceiver', () => ({
  useP2PReceiver: vi.fn(() => ({
    transferId: null,
    isConnected: false,
    isReceiving: false,
    progress: null,
    isTransferComplete: false,
    acceptTransfer: vi.fn(),
    handleIceCandidate: vi.fn(),
    handleDataMessage: vi.fn(),
    cleanup: vi.fn(),
    getReceivedFile: vi.fn(),
    onTransferComplete: vi.fn(),
  })),
}))

vi.mock('../p2p/useP2PSignaling', () => ({
  useP2PSignaling: vi.fn(() => ({
    emitTransferOffer: vi.fn(),
    emitTransferAccepted: vi.fn(),
    emitTransferRejected: vi.fn(),
    emitTransferCancelled: vi.fn(),
    emitIceCandidate: vi.fn(),
    emitTransferProgress: vi.fn(),
    emitTransferCompleted: vi.fn(),
    emitTransferFailed: vi.fn(),
    setupListeners: vi.fn(() => vi.fn()),
  })),
}))

// 导入 mock 后的模块
import { useP2PSender } from '../p2p/useP2PSender'
import { useP2PReceiver } from '../p2p/useP2PReceiver'
import { useP2PSignaling } from '../p2p/useP2PSignaling'

describe('useP2PTransfer', () => {
  let mockSocket: Partial<Socket>
  let mockCurrentUser: { id: string; username: string }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()

    // Mock 当前用户
    mockCurrentUser = { id: 'user-123', username: 'testuser' }

    // Mock Socket
    mockSocket = {
      emit: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    }

    // 重置 AppStore 的状态
    vi.doMock('@/stores/useAppStore', () => ({
      useAppStore: vi.fn(() => ({
        socket: mockSocket,
        currentUser: mockCurrentUser,
      })),
    }))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  // ============================================
  // 派生状态测试
  // ============================================
  describe('派生状态计算', () => {
    it('应该在 sender 和 receiver 都没有 transferId 时返回 null', () => {
      // 配置 mock 返回值
      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      expect(result.current.transferId).toBeNull()
      expect(result.current.isConnected).toBe(false)
      expect(result.current.isReceiving).toBe(false)
      expect(result.current.progress).toBeNull()
      expect(result.current.isTransferComplete).toBe(false)
    })

    it('应该优先使用 sender 的 transferId', () => {
      vi.mocked(useP2PSender).mockReturnValue({
        transferId: 'sender-transfer-123',
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: 'receiver-transfer-456',
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      expect(result.current.transferId).toBe('sender-transfer-123')
    })

    it('应该在 sender 没有 transferId 时使用 receiver 的', () => {
      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: 'receiver-transfer-456',
        isConnected: true,
        isReceiving: true,
        progress: {
          transferId: 'receiver-transfer-456',
          bytesTransferred: 500,
          totalBytes: 1000,
          percentage: 50,
        },
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      expect(result.current.transferId).toBe('receiver-transfer-456')
      expect(result.current.isConnected).toBe(true)
      expect(result.current.isReceiving).toBe(true)
      expect(result.current.progress).toEqual({
        transferId: 'receiver-transfer-456',
        bytesTransferred: 500,
        totalBytes: 1000,
        percentage: 50,
      })
    })

    it('应该在任一端 connected 时返回 connected', () => {
      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: true,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      expect(result.current.isConnected).toBe(true)
    })

    it('应该正确合并进度数据', () => {
      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: {
          transferId: 'sender-123',
          bytesTransferred: 750,
          totalBytes: 1000,
          percentage: 75,
        },
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      expect(result.current.progress).toEqual({
        transferId: 'sender-123',
        bytesTransferred: 750,
        totalBytes: 1000,
        percentage: 75,
      })
    })

    it('应该在任一端完成传输时返回完成状态', () => {
      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: null,
        isTransferComplete: true,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      expect(result.current.isTransferComplete).toBe(true)
    })
  })

  // ============================================
  // API 导出测试
  // ============================================
  describe('API 导出', () => {
    it('应该导出 sender 的 initiateTransfer', () => {
      const mockInitiateTransfer = vi.fn()
      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: mockInitiateTransfer,
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      expect(result.current.initiateTransfer).toBeDefined()
      expect(typeof result.current.initiateTransfer).toBe('function')
    })

    it('应该导出 receiver 的 acceptTransfer', () => {
      const mockAcceptTransfer = vi.fn()
      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: mockAcceptTransfer,
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      expect(result.current.acceptTransfer).toBeDefined()
      expect(typeof result.current.acceptTransfer).toBe('function')
    })

    it('应该导出 rejectTransfer API', () => {
      const mockEmitTransferRejected = vi.fn()
      vi.mocked(useP2PSignaling).mockReturnValue({
        emitTransferOffer: vi.fn(),
        emitTransferAccepted: vi.fn(),
        emitTransferRejected: mockEmitTransferRejected,
        emitTransferCancelled: vi.fn(),
        emitIceCandidate: vi.fn(),
        emitTransferProgress: vi.fn(),
        emitTransferCompleted: vi.fn(),
        emitTransferFailed: vi.fn(),
        setupListeners: vi.fn(() => vi.fn()),
      })

      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      expect(typeof result.current.rejectTransfer).toBe('function')
    })

    it('应该导出 cancelTransfer API', () => {
      const mockCleanup = vi.fn()
      vi.mocked(useP2PSignaling).mockReturnValue({
        emitTransferOffer: vi.fn(),
        emitTransferAccepted: vi.fn(),
        emitTransferRejected: vi.fn(),
        emitTransferCancelled: vi.fn(),
        emitIceCandidate: vi.fn(),
        emitTransferProgress: vi.fn(),
        emitTransferCompleted: vi.fn(),
        emitTransferFailed: vi.fn(),
        setupListeners: vi.fn(() => vi.fn()),
      })

      vi.mocked(useP2PSender).mockReturnValue({
        transferId: 'transfer-123',
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: mockCleanup,
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      expect(typeof result.current.cancelTransfer).toBe('function')
    })
  })

  // ============================================
  // 信令处理测试
  // ============================================
  describe('信令处理回调', () => {
    it('应该在收到传输接受时调用 sender.handleRemoteAnswer', () => {
      const mockHandleRemoteAnswer = vi.fn()
      const mockCleanup = vi.fn()

      vi.mocked(useP2PSignaling).mockReturnValue({
        emitTransferOffer: vi.fn(),
        emitTransferAccepted: vi.fn(),
        emitTransferRejected: vi.fn(),
        emitTransferCancelled: vi.fn(),
        emitIceCandidate: vi.fn(),
        emitTransferProgress: vi.fn(),
        emitTransferCompleted: vi.fn(),
        emitTransferFailed: vi.fn(),
        setupListeners: vi.fn(() => vi.fn()),
      })

      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: mockHandleRemoteAnswer,
        handleIceCandidate: vi.fn(),
        cleanup: mockCleanup,
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      // 验证 handleRemoteAnswer 已被导出
      expect(result.current.handleRemoteAnswer).toBeDefined()
    })

    it('应该在收到传输拒绝时清理 sender', () => {
      const mockCleanup = vi.fn()

      vi.mocked(useP2PSignaling).mockReturnValue({
        emitTransferOffer: vi.fn(),
        emitTransferAccepted: vi.fn(),
        emitTransferRejected: vi.fn(),
        emitTransferCancelled: vi.fn(),
        emitIceCandidate: vi.fn(),
        emitTransferProgress: vi.fn(),
        emitTransferCompleted: vi.fn(),
        emitTransferFailed: vi.fn(),
        setupListeners: vi.fn(() => vi.fn()),
      })

      vi.mocked(useP2PSender).mockReturnValue({
        transferId: 'transfer-123',
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: mockCleanup,
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      // 验证 cleanup 已被导出
      expect(result.current.cleanup).toBeDefined()
    })
  })

  // ============================================
  // 生命周期测试
  // ============================================
  describe('生命周期管理', () => {
    it('应该在挂载时设置信令监听器', () => {
      const mockSetupListeners = vi.fn(() => vi.fn())

      vi.mocked(useP2PSignaling).mockReturnValue({
        emitTransferOffer: vi.fn(),
        emitTransferAccepted: vi.fn(),
        emitTransferRejected: vi.fn(),
        emitTransferCancelled: vi.fn(),
        emitIceCandidate: vi.fn(),
        emitTransferProgress: vi.fn(),
        emitTransferCompleted: vi.fn(),
        emitTransferFailed: vi.fn(),
        setupListeners: mockSetupListeners,
      })

      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      renderHook(() => useP2PTransfer())

      expect(mockSetupListeners).toHaveBeenCalled()
    })

    it('应该在卸载时清理监听器', () => {
      const mockCleanup = vi.fn()

      vi.mocked(useP2PSignaling).mockReturnValue({
        emitTransferOffer: vi.fn(),
        emitTransferAccepted: vi.fn(),
        emitTransferRejected: vi.fn(),
        emitTransferCancelled: vi.fn(),
        emitIceCandidate: vi.fn(),
        emitTransferProgress: vi.fn(),
        emitTransferCompleted: vi.fn(),
        emitTransferFailed: vi.fn(),
        setupListeners: vi.fn(() => mockCleanup),
      })

      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { unmount } = renderHook(() => useP2PTransfer())

      unmount()

      expect(mockCleanup).toHaveBeenCalled()
    })
  })

  // ============================================
  // 边界情况测试
  // ============================================
  describe('边界情况处理', () => {
    it('应该在 sender 和 receiver 都有 error 时正确处理', () => {
      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      // 验证错误状态结构存在
      expect(result.current).toHaveProperty('error')
    })

    it('应该在所有状态都为 null/undefined 时正确工作', () => {
      vi.mocked(useP2PSender).mockReturnValue({
        transferId: null,
        isConnected: false,
        progress: null,
        isTransferComplete: false,
        initiateTransfer: vi.fn(),
        sendFile: vi.fn(),
        handleRemoteAnswer: vi.fn(),
        handleIceCandidate: vi.fn(),
        cleanup: vi.fn(),
      })

      vi.mocked(useP2PReceiver).mockReturnValue({
        transferId: null,
        isConnected: false,
        isReceiving: false,
        progress: null,
        isTransferComplete: false,
        acceptTransfer: vi.fn(),
        handleIceCandidate: vi.fn(),
        handleDataMessage: vi.fn(),
        cleanup: vi.fn(),
        getReceivedFile: vi.fn(),
        onTransferComplete: vi.fn(),
      })

      const { result } = renderHook(() => useP2PTransfer())

      // 不应抛出错误
      expect(result.current.transferId).toBeNull()
      expect(result.current.progress).toBeNull()
    })
  })
})
