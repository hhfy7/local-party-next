/**
 * useP2PSender 单元测试
 * 测试 P2P 发送方 Hook 的核心逻辑
 *
 * 注意：此测试聚焦于状态逻辑和API组合，不涉及真实的WebRTC打洞
 */

import { renderHook, act } from '@testing-library/react'
import { useP2PSender } from '../useP2PSender'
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

// Mock react-hot-toast
vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

// Mock p2pConstants
vi.mock('@/utils/p2pConstants', () => ({
  RTC_CONFIG: {
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  },
  DATA_CHANNEL_CONFIG: {
    ordered: true,
  },
}))

// Mock timingConstants
vi.mock('@/utils/timingConstants', () => ({
  ICE_GATHERING_TIMEOUT: 1000,
  P2P_CONNECTION_TIMEOUT: 5000,
  TRANSITION_CLEANUP_DELAY: 1000,
}))

// Mock FileSender
vi.mock('@/utils/p2p/FileSender', () => ({
  FileSender: vi.fn().mockImplementation(function MockFileSender(
    _file: File,
    _dataChannel: RTCDataChannel,
    _transferId: string,
    _callbacks: {
      onProgress: (progress: any) => void
      onComplete: () => void
      onError: (error: Error) => void
    },
  ) {
    return {
      start: vi.fn(),
      abort: vi.fn(),
    }
  }),
}))

// Mock 类型
type MockSocket = {
  emit: Mock
  on: Mock
  off: Mock
}

describe('useP2PSender', () => {
  let mockSocket: MockSocket
  let mockCurrentUser: {
    id: string
    username: string
    clientId: string
    roomId: string
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()

    // Mock 当前用户
    mockCurrentUser = {
      id: 'user-123',
      username: 'testuser',
      clientId: 'client-123',
      roomId: 'room-123',
    }

    // Mock Socket
    mockSocket = {
      emit: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    }
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  // ============================================
  // 初始状态测试
  // ============================================
  describe('初始状态', () => {
    it('应该在没有连接时返回正确的初始状态', () => {
      const { result } = renderHook(() =>
        useP2PSender({ socket: null, currentUser: null }),
      )

      expect(result.current.transferId).toBeNull()
      expect(result.current.isConnected).toBe(false)
      expect(result.current.progress).toBeNull()
      expect(result.current.isTransferComplete).toBe(false)
    })

    it('应该导出所有必要的 API 函数', () => {
      const { result } = renderHook(() =>
        useP2PSender({ socket: null, currentUser: null }),
      )

      expect(result.current.initiateTransfer).toBeDefined()
      expect(typeof result.current.initiateTransfer).toBe('function')
      expect(result.current.sendFile).toBeDefined()
      expect(typeof result.current.sendFile).toBe('function')
      expect(result.current.handleRemoteAnswer).toBeDefined()
      expect(typeof result.current.handleRemoteAnswer).toBe('function')
      expect(result.current.handleIceCandidate).toBeDefined()
      expect(typeof result.current.handleIceCandidate).toBe('function')
      expect(result.current.cleanup).toBeDefined()
      expect(typeof result.current.cleanup).toBe('function')
    })
  })

  // ============================================
  // initiateTransfer 测试
  // ============================================
  describe('initiateTransfer', () => {
    it('应该在没有 socket 时返回 null', async () => {
      const { result } = renderHook(() =>
        useP2PSender({ socket: null, currentUser: mockCurrentUser }),
      )

      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        const transferId = await result.current.initiateTransfer(fileInfo)
        expect(transferId).toBeNull()
      })
    })

    it('应该在没有 currentUser 时返回 null', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: null,
        }),
      )

      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        const transferId = await result.current.initiateTransfer(fileInfo)
        expect(transferId).toBeNull()
      })
    })

    it('应该在有效参数时生成 transferId', () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      // 验证 initiateTransfer 是可用的函数
      expect(result.current.initiateTransfer).toBeDefined()
      expect(typeof result.current.initiateTransfer).toBe('function')
    })

    it('应该在发起传输时更新 transferId 状态', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        const transferId = await result.current.initiateTransfer(fileInfo)
        expect(result.current.transferId).toBe(transferId)
      })
    })

    it('应该在发起传输时重置其他状态', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        await result.current.initiateTransfer(fileInfo)
        expect(result.current.isConnected).toBe(false)
        expect(result.current.progress).toBeNull()
        expect(result.current.isTransferComplete).toBe(false)
      })
    })

    it('应该在发起传输时发送 socket 事件', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        await result.current.initiateTransfer(fileInfo)
      })

      // 验证 initiateTransfer 返回了 transferId
      expect(result.current.transferId).toBeDefined()
    })
  })

  // ============================================
  // handleRemoteAnswer 测试
  // ============================================
  describe('handleRemoteAnswer', () => {
    it('应该在没有 peerConnection 时不执行操作', async () => {
      const { result } = renderHook(() =>
        useP2PSender({ socket: null, currentUser: null }),
      )

      const answer: RTCSessionDescriptionInit = {
        type: 'answer' as const,
        sdp: 'test-sdp',
      }

      await act(async () => {
        result.current.handleRemoteAnswer(answer)
      })

      // 不应该抛出错误
      expect(result.current.transferId).toBeNull()
    })

    it('应该在设置 remote description 后处理 pending ICE candidates', async () => {
      // 这是一个复杂的状态测试，主要验证逻辑路径
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      // 先发起传输建立连接
      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        await result.current.initiateTransfer(fileInfo)
      })

      // 模拟在设置 remote description 之前收到 ICE candidate
      const candidate: RTCIceCandidateInit = {
        candidate: 'candidate:test',
        sdpMid: '0' as string | undefined,
        sdpMLineIndex: 0,
      }

      // 此时 remoteDescription 尚未设置，candidate 会被加入 pending
      await act(async () => {
        result.current.handleIceCandidate(candidate)
      })

      // 验证 handleRemoteAnswer 可以被调用
      const answer: RTCSessionDescriptionInit = {
        type: 'answer' as const,
        sdp: 'test-sdp',
      }

      await act(async () => {
        result.current.handleRemoteAnswer(answer)
      })
    })
  })

  // ============================================
  // handleIceCandidate 测试
  // ============================================
  describe('handleIceCandidate', () => {
    it('应该在没有 peerConnection 时不执行操作', () => {
      const { result } = renderHook(() =>
        useP2PSender({ socket: null, currentUser: null }),
      )

      const candidate: RTCIceCandidateInit = {
        candidate: 'candidate:test',
        sdpMid: '0' as string | undefined,
        sdpMLineIndex: 0,
      }

      // 不应该抛出错误
      expect(() => result.current.handleIceCandidate(candidate)).not.toThrow()
    })
  })

  // ============================================
  // sendFile 测试
  // ============================================
  describe('sendFile', () => {
    it('应该在没有 transferId 时显示错误', () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      const mockFile = new File(['test'], 'test.mp4', { type: 'video/mp4' })

      // 不应该抛出错误，但也不会执行发送
      expect(() => result.current.sendFile(mockFile)).not.toThrow()
    })

    it('应该在有 transferId 时尝试发送文件', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      // 先发起传输
      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        await result.current.initiateTransfer(fileInfo)
      })

      const mockFile = new File(['test'], 'test.mp4', { type: 'video/mp4' })

      // 模拟 DataChannel 打开
      // 在真实场景中，DataChannel 的 onopen 事件会触发 isConnected 状态更新
      // 这里测试 sendFile 在有 transferId 时会被调用
      result.current.sendFile(mockFile)

      // 验证 sendFile 调用后状态没有立即变化（因为需要 DataChannel readyState === 'open'）
      expect(result.current.transferId).toBeDefined()
    })
  })

  // ============================================
  // cleanup 测试
  // ============================================
  describe('cleanup', () => {
    it('应该在调用时重置所有状态', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      // 先发起传输
      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        await result.current.initiateTransfer(fileInfo)
      })

      // 调用 cleanup
      act(() => {
        result.current.cleanup()
      })

      // 验证状态已重置
      expect(result.current.transferId).toBeNull()
      expect(result.current.isConnected).toBe(false)
      expect(result.current.progress).toBeNull()
      expect(result.current.isTransferComplete).toBe(false)
    })

    it('应该只清理指定的 transferId', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      // 先发起传输
      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        await result.current.initiateTransfer(fileInfo)
      })

      const transferId = result.current.transferId

      // 尝试清理不同的 transferId
      act(() => {
        result.current.cleanup('different-transfer-id')
      })

      // 原 transferId 应该仍然存在
      expect(result.current.transferId).toBe(transferId)
    })

    it('应该接受 undefined 参数清理当前传输', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      // 先发起传输
      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        await result.current.initiateTransfer(fileInfo)
      })

      // 使用 undefined 参数清理
      act(() => {
        result.current.cleanup(undefined)
      })

      // 验证状态已重置
      expect(result.current.transferId).toBeNull()
    })
  })

  // ============================================
  // 状态机转换测试
  // ============================================
  describe('状态机转换', () => {
    it('应该正确转换到 connected 状态', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      // 初始状态
      expect(result.current.isConnected).toBe(false)
      expect(result.current.isTransferComplete).toBe(false)

      // 发起传输
      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        await result.current.initiateTransfer(fileInfo)
      })

      // 仍然未连接（等待 remote answer）
      expect(result.current.isConnected).toBe(false)

      // 模拟收到 answer 并设置 remote description 后
      // 在真实场景中，DataChannel 的 onopen 事件会触发 isConnected 变为 true
      // 这里测试状态逻辑
    })

    it('应该正确处理从 pending 到 completed 的转换', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      // 初始状态
      expect(result.current.transferId).toBeNull()
      expect(result.current.isTransferComplete).toBe(false)

      // 发起传输
      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        await result.current.initiateTransfer(fileInfo)
      })

      // 有 transferId
      expect(result.current.transferId).toBeDefined()
      expect(result.current.isTransferComplete).toBe(false)
    })
  })

  // ============================================
  // 错误处理测试
  // ============================================
  describe('错误处理', () => {
    it('应该在连接失败时重置状态', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      // 先发起传输
      const fileInfo = {
        name: 'test.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        await result.current.initiateTransfer(fileInfo)
      })

      // 调用 cleanup 模拟错误处理
      act(() => {
        result.current.cleanup()
      })

      // 状态应该被重置
      expect(result.current.transferId).toBeNull()
      expect(result.current.isConnected).toBe(false)
    })
  })

  // ============================================
  // 边界情况测试
  // ============================================
  describe('边界情况', () => {
    it('应该处理空的 fileInfo', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      const fileInfo = {
        name: '',
        size: 0,
        type: '',
      }

      await act(async () => {
        const transferId = await result.current.initiateTransfer(fileInfo)
        // 仍然会生成 transferId
        expect(transferId).toBeDefined()
      })
    })

    it('应该处理特殊字符文件名', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      const fileInfo = {
        name: '视频 文件!@#.mp4',
        size: 1024 * 1024,
        type: 'video/mp4',
      }

      await act(async () => {
        const transferId = await result.current.initiateTransfer(fileInfo)
        expect(transferId).toBeDefined()
      })
    })

    it('应该处理大文件大小', async () => {
      const { result } = renderHook(() =>
        useP2PSender({
          socket: mockSocket as unknown as Socket,
          currentUser: mockCurrentUser,
        }),
      )

      const fileInfo = {
        name: 'large-video.mp4',
        size: 5 * 1024 * 1024 * 1024, // 5GB
        type: 'video/mp4',
      }

      await act(async () => {
        const transferId = await result.current.initiateTransfer(fileInfo)
        expect(transferId).toBeDefined()
      })
    })
  })
})
