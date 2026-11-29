import { renderHook, act } from '@testing-library/react'
import { useVideoSync } from '../useVideoSync'
import { useAppStore } from '@/stores/useAppStore'
import { Socket } from 'socket.io-client'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

describe('useVideoSync', () => {
  let mockSocket: Partial<Socket>
  let mockVideo: Partial<HTMLVideoElement>
  let videoRef: { current: HTMLVideoElement | null }
  let eventListeners: Record<string, EventListener> = {}

  beforeEach(() => {
    vi.useFakeTimers()
    eventListeners = {}

    // Mock Socket
    mockSocket = {
      connected: true,
      emit: vi.fn(),
      off: vi.fn(),
    }
    mockSocket.on = vi.fn((event, handler) => {
      // @ts-ignore
      mockSocket[`_on_${event}`] = handler
      return mockSocket as Socket
    })

    // Mock Video Element
    mockVideo = {
      currentTime: 0,
      duration: 100,
      paused: true,
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn(),
      addEventListener: vi.fn((event, handler) => {
        eventListeners[event] = handler as EventListener
      }),
      removeEventListener: vi.fn(),
    }
    videoRef = { current: mockVideo as HTMLVideoElement }
  })

  afterEach(() => {
    useAppStore.setState(useAppStore.getInitialState(), true)
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  it('房主换片时停止旧视频，拒绝后续播放、心跳和手动同步', () => {
    const previous = { fileName: 'movie.mp4', fileSize: 100, fileHash: 'old' }
    const current = { ...previous, fileHash: 'new' }
    useAppStore.setState({ hostFile: previous })
    const { result } = renderHook(() =>
      useVideoSync(
        mockSocket as Socket,
        videoRef,
        { type: 'play', timestamp: 20 },
        'blob:old',
        false,
        Date.now(),
        previous,
      ),
    )
    // Socket.IO 的两个事件可以在 React 完成重渲染前连续到达。
    act(() => {
      useAppStore.setState({ hostFile: current })
      triggerSocketEvent('host_video_changed', current)
      triggerSocketEvent('receive_sync', { type: 'play', timestamp: 30 })
      triggerSocketEvent('receive_heartbeat', { paused: false, timestamp: 40 })
    })
    act(() => result.current.triggerResync())
    expect(mockVideo.pause).toHaveBeenCalled()
    expect(mockVideo.play).not.toHaveBeenCalled()
    expect(mockVideo.currentTime).toBe(0)
  })

  // Helper to trigger socket events
  const triggerSocketEvent = (event: string, ...args: any[]) => {
    // @ts-ignore
    const handler = mockSocket[`_on_${event}`]
    if (handler) {
      act(() => {
        handler(...args)
      })
    }
  }

  // Helper to trigger DOM events
  const triggerDomEvent = (event: string) => {
    const handler = eventListeners[event]
    if (handler) {
      act(() => {
        handler(new Event(event))
      })
    }
  }

  describe('初始同步 (Initial Sync)', () => {
    it('应该在视频加载后同步到初始状态', () => {
      const lastAction = { type: 'pause' as const, timestamp: 10 }
      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          lastAction,
          'blob:url',
          false, // isHost
          Date.now(),
        ),
      )

      act(() => {
        result.current.handleVideoLoaded()
      })

      expect(mockVideo.currentTime).toBe(10)
      expect(mockVideo.pause).toHaveBeenCalled()
    })

    it('应该在初始播放状态下计算时间补偿', () => {
      const now = Date.now()
      const lastActionAt = now - 5000 // 5 seconds ago
      const lastAction = { type: 'play' as const, timestamp: 10 }

      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          lastAction,
          'blob:url',
          false,
          lastActionAt,
        ),
      )

      act(() => {
        result.current.handleVideoLoaded()
      })

      // 10s (base) + 5s (elapsed) = 15s
      expect(mockVideo.currentTime).toBeCloseTo(15, 1)
      expect(mockVideo.play).toHaveBeenCalled()
    })
  })

  it('文件传完才挂载播放器时，自动播放受阻会提供手动追赶', async () => {
    videoRef.current = null
    const latest = { type: 'play' as const, timestamp: 28 }
    const observedAt = Date.now()
    const { result, rerender } = renderHook(
      ({ src }: { src: string | null }) =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          latest,
          src,
          false,
          observedAt,
        ),
      { initialProps: { src: null as string | null } },
    )
    mockVideo.play = vi
      .fn()
      .mockRejectedValue(new DOMException('Tap to play', 'NotAllowedError'))
    videoRef.current = mockVideo as HTMLVideoElement
    act(() => {
      vi.advanceTimersByTime(11000)
    })
    rerender({ src: 'blob:received' })
    await act(async () => {
      result.current.handleVideoLoaded()
    })
    expect(mockVideo.currentTime).toBe(39)
    expect(result.current.isManualPaused).toBe(true)
    mockVideo.play = vi.fn().mockResolvedValue(undefined)
    await act(async () => {
      result.current.triggerResync()
    })
    expect(mockVideo.play).toHaveBeenCalled()
  })

  it('房主重入时以仍在本地的播放器为准，成员重入时使用房间快照', () => {
    mockSocket.id = 'self'
    Object.defineProperty(mockVideo, 'readyState', { value: 4 })
    mockVideo.currentTime = 12
    renderHook(() =>
      useVideoSync(
        mockSocket as Socket,
        videoRef,
        null,
        'blob:movie',
        true,
        Date.now(),
      ),
    )
    const currentStatus = { type: 'play', timestamp: 48 }
    triggerSocketEvent('room_joined', { hostId: 'self', currentStatus })
    expect(mockSocket.emit).toHaveBeenCalledWith('send_sync', {
      type: 'pause',
      timestamp: 12,
    })
    expect(mockVideo.currentTime).toBe(12)
    triggerSocketEvent('room_joined', { hostId: 'other', currentStatus })
    expect(mockVideo.currentTime).toBe(48)
    expect(mockVideo.play).toHaveBeenCalled()
  })

  describe('接收同步指令 (Receive Sync)', () => {
    it('应该响应 Play 指令', () => {
      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      triggerSocketEvent('receive_sync', { type: 'play', timestamp: 10 })

      expect(mockVideo.currentTime).toBe(10)
      expect(mockVideo.play).toHaveBeenCalled()
    })

    it('应该响应 Pause 指令', () => {
      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      triggerSocketEvent('receive_sync', { type: 'pause', timestamp: 20 })

      expect(mockVideo.currentTime).toBe(20)
      expect(mockVideo.pause).toHaveBeenCalled()
    })

    it('应该忽略微小的时间差异 (< 0.5s)', () => {
      mockVideo.currentTime = 10.2
      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      triggerSocketEvent('receive_sync', { type: 'play', timestamp: 10.0 })

      // Should NOT update currentTime because diff is 0.2 < 0.5
      expect(mockVideo.currentTime).toBe(10.2)
    })
  })

  describe('心跳同步 (Heartbeat Sync)', () => {
    it('应该在误差 > 2.0s 时强制同步', () => {
      mockVideo.currentTime = 10
      Object.defineProperty(mockVideo, 'paused', { value: false }) // Must be playing to sync

      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      triggerSocketEvent('receive_heartbeat', { timestamp: 15, paused: false })

      // Diff is 5s > 2s, should sync
      expect(mockVideo.currentTime).toBe(15)
    })

    it('应该在本地暂停时忽略心跳同步', () => {
      mockVideo.currentTime = 10
      Object.defineProperty(mockVideo, 'paused', { value: true }) // Local paused

      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      triggerSocketEvent('receive_heartbeat', { timestamp: 15, paused: false })

      // Should NOT sync
      expect(mockVideo.currentTime).toBe(10)
    })
  })

  describe('发送指令 (Send Sync)', () => {
    it('房主操作应该发送同步指令', () => {
      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          true, // isHost = true
          Date.now(),
        ),
      )

      triggerDomEvent('play')

      expect(mockSocket.emit).toHaveBeenCalledWith('send_sync', {
        type: 'play',
        timestamp: 0,
      })
    })

    it('访客操作不应该发送同步指令', () => {
      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          false, // isHost = false
          Date.now(),
        ),
      )

      triggerDomEvent('play')

      expect(mockSocket.emit).not.toHaveBeenCalledWith(
        'send_sync',
        expect.anything(),
      )
    })

    it('应该对 Pause 操作进行防抖', () => {
      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          true,
          Date.now(),
        ),
      )

      triggerDomEvent('pause')

      // Should not emit immediately
      expect(mockSocket.emit).not.toHaveBeenCalled()

      // Fast forward 200ms
      act(() => {
        vi.advanceTimersByTime(200)
      })

      expect(mockSocket.emit).toHaveBeenCalledWith('send_sync', {
        type: 'pause',
        timestamp: 0,
      })
    })
  })

  describe('交互锁 (Interaction Lock)', () => {
    it('应该在接收远程指令时阻止本地发送', () => {
      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          true, // isHost
          Date.now(),
        ),
      )

      // 1. Receive remote sync
      triggerSocketEvent('receive_sync', { type: 'pause', timestamp: 10 })

      // 2. Trigger local event immediately (simulating the side effect of remote action)
      triggerDomEvent('pause')

      // 3. Should NOT emit send_sync
      expect(mockSocket.emit).not.toHaveBeenCalledWith(
        'send_sync',
        expect.anything(),
      )
    })

    it('应该在远程操作完成后恢复本地发送', () => {
      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          true, // isHost
          Date.now(),
        ),
      )

      // 1. Receive remote sync (Seek to 20s)
      triggerSocketEvent('receive_sync', {
        type: 'seek',
        timestamp: 20,
        paused: false,
      })

      // Update mock video time to reflect the seek
      mockVideo.currentTime = 20

      // 2. Wait for lock to expire (1200ms)
      act(() => {
        vi.advanceTimersByTime(1200)
      })

      // 3. Trigger local event (e.g., Play)
      triggerDomEvent('play')

      // 4. Should emit send_sync with CORRECT timestamp
      expect(mockSocket.emit).toHaveBeenCalledWith('send_sync', {
        type: 'play',
        timestamp: 20, // Should be 20, not 0
      })
    })
  })

  describe('房主心跳发送 (Host Heartbeat)', () => {
    it('应该在播放状态下每5秒发送一次心跳', () => {
      Object.defineProperty(mockVideo, 'paused', { value: false })
      mockVideo.currentTime = 10

      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          true, // isHost
          Date.now(),
        ),
      )

      // Should not emit immediately
      expect(mockSocket.emit).not.toHaveBeenCalled()

      // Advance to 5s - should emit first heartbeat
      act(() => {
        vi.advanceTimersByTime(5000)
      })

      expect(mockSocket.emit).toHaveBeenCalledWith('send_heartbeat', {
        timestamp: 10,
        paused: false,
      })

      // Advance another 5s - should emit second heartbeat
      act(() => {
        vi.advanceTimersByTime(5000)
      })

      expect(mockSocket.emit).toHaveBeenCalledWith('send_heartbeat', {
        timestamp: 10,
        paused: false,
      })
    })

    it('应该在暂停状态下不发送心跳', () => {
      // Video is paused
      Object.defineProperty(mockVideo, 'paused', { value: true })
      mockVideo.currentTime = 10

      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          true, // isHost
          Date.now(),
        ),
      )

      // Wait 10 seconds (2 heartbeat intervals)
      act(() => {
        vi.advanceTimersByTime(10000)
      })

      // Should NOT emit any heartbeats because video is paused
      expect(mockSocket.emit).not.toHaveBeenCalled()
    })

    it('访客不应该发送心跳', () => {
      Object.defineProperty(mockVideo, 'paused', { value: false })

      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          false, // isHost = false
          Date.now(),
        ),
      )

      // Wait 10 seconds
      act(() => {
        vi.advanceTimersByTime(10000)
      })

      // Should NOT emit heartbeats as guest
      expect(mockSocket.emit).not.toHaveBeenCalledWith(
        'send_heartbeat',
        expect.anything(),
      )
    })
  })

  describe('Seek 防抖 (Seek Debounce)', () => {
    it('应该对 Seek 操作进行防抖 (600ms)', () => {
      Object.defineProperty(mockVideo, 'paused', { value: false })

      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          true,
          Date.now(),
        ),
      )

      // Trigger seeking event
      triggerDomEvent('seeking')

      // Immediately trigger seeked (simulating quick seek)
      triggerDomEvent('seeked')

      // Should not emit immediately
      expect(mockSocket.emit).not.toHaveBeenCalled()

      // Advance 500ms - still within debounce
      act(() => {
        vi.advanceTimersByTime(500)
      })

      expect(mockSocket.emit).not.toHaveBeenCalled()

      // Advance past 600ms debounce
      act(() => {
        vi.advanceTimersByTime(200)
      })

      expect(mockSocket.emit).toHaveBeenCalledWith('send_sync', {
        type: 'seek',
        timestamp: 0,
        paused: false,
      })
    })

    it('Seek 应该取消 Pause 防抖', () => {
      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          true,
          Date.now(),
        ),
      )

      // Trigger pause
      triggerDomEvent('pause')

      // Immediately trigger seeking (user is seeking, not pausing)
      triggerDomEvent('seeking')

      // Advance past pause debounce (200ms)
      act(() => {
        vi.advanceTimersByTime(300)
      })

      // Should NOT emit pause because seeking canceled it
      expect(mockSocket.emit).not.toHaveBeenCalled()
    })
  })

  describe('初始同步边界情况 (Initial Sync Edge Cases)', () => {
    it('应该限制同步时间不超过视频总时长', () => {
      const now = Date.now()
      const lastActionAt = now - 10000 // 10 seconds ago
      const lastAction = { type: 'play' as const, timestamp: 90 }

      // Video duration is 100, so 90 + 10 = 100, which is within bounds
      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          lastAction,
          'blob:url',
          false,
          lastActionAt,
        ),
      )

      act(() => {
        result.current.handleVideoLoaded()
      })

      // Should cap at video duration (100)
      expect(mockVideo.currentTime).toBe(100)
    })

    it('应该在无 lastAction 时不进行同步', () => {
      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null, // No lastAction
          'blob:url',
          false,
          Date.now(),
        ),
      )

      act(() => {
        result.current.handleVideoLoaded()
      })

      // Should not change currentTime
      expect(mockVideo.currentTime).toBe(0)
    })

    it('应该在已同步过的情况下忽略重复同步', () => {
      const lastAction = { type: 'play' as const, timestamp: 10 }

      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          lastAction,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      // First sync
      act(() => {
        result.current.handleVideoLoaded()
      })

      expect(mockVideo.currentTime).toBe(10)

      // Change currentTime manually
      mockVideo.currentTime = 50

      // Try second sync
      act(() => {
        result.current.handleVideoLoaded()
      })

      // Should NOT change again because hasSyncedInitialState is true
      expect(mockVideo.currentTime).toBe(50)
    })
  })

  describe('访客心跳接收边界 (Guest Heartbeat Edge Cases)', () => {
    it('应该在误差 <= 2s 时忽略心跳', () => {
      mockVideo.currentTime = 10
      Object.defineProperty(mockVideo, 'paused', { value: false })

      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      // Diff is 1s <= 2s, should NOT sync
      triggerSocketEvent('receive_heartbeat', { timestamp: 11, paused: false })

      expect(mockVideo.currentTime).toBe(10)
    })

    it('应该在心跳同步后自动解锁', () => {
      mockVideo.currentTime = 10
      Object.defineProperty(mockVideo, 'paused', { value: false })

      // Use host to test send_sync functionality
      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          true, // isHost = true
          Date.now(),
        ),
      )

      // Trigger sync event (simulating remote action)
      triggerSocketEvent('receive_sync', {
        type: 'seek',
        timestamp: 20,
        paused: false,
      })
      mockVideo.currentTime = 20

      expect(result.current.isManualPaused).toBe(false)

      // Advance past unlock delay (1200ms for REMOTE_ACTION_LOCK_DURATION)
      act(() => {
        vi.advanceTimersByTime(1500)
      })

      // Now local play event should work
      triggerDomEvent('play')

      expect(mockSocket.emit).toHaveBeenCalledWith('send_sync', {
        type: 'play',
        timestamp: 20,
      })
    })
  })

  describe('手动掉队检测 (Lagging Detection)', () => {
    it('应该在房主播放而访客暂停时设置 isManualPaused', () => {
      // Setup: lastAction says host is playing
      const lastAction = { type: 'play' as const, timestamp: 10 }

      // Video is paused
      Object.defineProperty(mockVideo, 'paused', { value: true })

      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          lastAction,
          'blob:url',
          false, // isHost = false (guest)
          Date.now(),
        ),
      )

      // Advance past first status check interval (1000ms)
      act(() => {
        vi.advanceTimersByTime(1100)
      })

      // Initial check should set isManualPaused
      expect(result.current.isManualPaused).toBe(true)
    })

    it('应该在访客播放时取消 isManualPaused', () => {
      const lastAction = { type: 'play' as const, timestamp: 10 }
      Object.defineProperty(mockVideo, 'paused', { value: true })

      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          lastAction,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      // Advance to trigger initial status check
      act(() => {
        vi.advanceTimersByTime(1100)
      })

      expect(result.current.isManualPaused).toBe(true)

      // Update paused state BEFORE triggering play event
      Object.defineProperty(mockVideo, 'paused', { value: false })
      // Then trigger play event - this triggers checkStatus which sees paused=false
      triggerDomEvent('play')

      // Advance to let status check interval run (triggers checkStatus again)
      act(() => {
        vi.advanceTimersByTime(1100)
      })

      // isManualPaused should be false now (play event triggers checkStatus)
      expect(result.current.isManualPaused).toBe(false)
    })

    it('房主不应该有 isManualPaused 状态', () => {
      const lastAction = { type: 'play' as const, timestamp: 10 }
      Object.defineProperty(mockVideo, 'paused', { value: true })

      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          lastAction,
          'blob:url',
          true, // isHost = true
          Date.now(),
        ),
      )

      // Advance past first status check
      act(() => {
        vi.advanceTimersByTime(1100)
      })

      // Host should never have isManualPaused
      expect(result.current.isManualPaused).toBe(false)
    })

    it('应该在房主暂停时取消 isManualPaused', () => {
      // First test: play action should set isManualPaused
      const playAction = { type: 'play' as const, timestamp: 10 }
      Object.defineProperty(mockVideo, 'paused', { value: true })

      const { result: result1 } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          playAction,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      // Advance to trigger initial status check
      act(() => {
        vi.advanceTimersByTime(1100)
      })

      expect(result1.current.isManualPaused).toBe(true)

      // Second test: pause action should not set isManualPaused
      const pauseAction = { type: 'pause' as const, timestamp: 10 }

      const { result: result2 } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          pauseAction,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      // Advance to trigger initial status check
      act(() => {
        vi.advanceTimersByTime(1100)
      })

      // Should not be manual paused (host paused, not playing)
      expect(result2.current.isManualPaused).toBe(false)
    })
  })

  describe('手动追赶 (triggerResync)', () => {
    it('应该同步到房主当前进度', () => {
      const now = Date.now()
      const lastActionAt = now - 5000 // 5 seconds ago
      const lastAction = { type: 'play' as const, timestamp: 10 }

      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          lastAction,
          'blob:url',
          false,
          lastActionAt,
        ),
      )

      act(() => {
        result.current.triggerResync()
      })

      // 10 + 5 = 15
      expect(mockVideo.currentTime).toBeCloseTo(15, 1)
      expect(mockVideo.play).toHaveBeenCalled()
    })

    it('应该在无 lastAction 时不执行', () => {
      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null, // No lastAction
          'blob:url',
          false,
          Date.now(),
        ),
      )

      act(() => {
        result.current.triggerResync()
      })

      // Should not change anything
      expect(mockVideo.currentTime).toBe(0)
      expect(mockVideo.play).not.toHaveBeenCalled()
    })

    it('应该在 lastAction 为 pause 时暂停视频', () => {
      const lastAction = { type: 'pause' as const, timestamp: 20 }

      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          lastAction,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      act(() => {
        result.current.triggerResync()
      })

      expect(mockVideo.currentTime).toBe(20)
      expect(mockVideo.pause).toHaveBeenCalled()
    })

    it('应该在追赶时设置交互锁', () => {
      const lastAction = { type: 'play' as const, timestamp: 10 }

      const { result } = renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          lastAction,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      // Trigger resync
      act(() => {
        result.current.triggerResync()
      })

      // Should block local events during sync
      triggerDomEvent('pause')

      act(() => {
        vi.advanceTimersByTime(200)
      })

      expect(mockSocket.emit).not.toHaveBeenCalled()
    })

    it('应该在视频URL变化时重置同步状态', () => {
      const lastAction = { type: 'play' as const, timestamp: 10 }

      const { result, rerender } = renderHook(
        ({ url }) =>
          useVideoSync(
            mockSocket as Socket,
            videoRef,
            lastAction,
            url,
            false,
            Date.now(),
          ),
        { initialProps: { url: 'blob:url1' } },
      )

      // First sync
      act(() => {
        result.current.handleVideoLoaded()
      })

      expect(mockVideo.currentTime).toBe(10)

      // Change URL
      rerender({ url: 'blob:url2' })

      // Sync should work again
      mockVideo.currentTime = 0

      act(() => {
        result.current.handleVideoLoaded()
      })

      expect(mockVideo.currentTime).toBe(10)
    })
  })

  it('拖动结束后立刻点击暂停，仍发送房主的暂停指令', () => {
    renderHook(() =>
      useVideoSync(
        mockSocket as Socket,
        videoRef,
        null,
        'blob:movie',
        true,
        Date.now(),
      ),
    )
    triggerDomEvent('seeking')
    triggerDomEvent('seeked')
    triggerDomEvent('pause')
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(mockSocket.emit).toHaveBeenCalledWith('send_sync', {
      type: 'pause',
      timestamp: 0,
    })
  })

  describe('接收同步时的权限处理', () => {
    it('房主应该忽略心跳', () => {
      Object.defineProperty(mockVideo, 'paused', { value: false })
      mockVideo.currentTime = 10

      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          true, // isHost
          Date.now(),
        ),
      )

      // Receive heartbeat
      triggerSocketEvent('receive_heartbeat', { timestamp: 20, paused: false })

      // Host should ignore heartbeat, no sync
      expect(mockVideo.currentTime).toBe(10)
    })

    it('应该处理接收同步时的播放失败', () => {
      // Make play fail
      mockVideo.play = vi.fn().mockRejectedValue(new Error('Autoplay blocked'))

      renderHook(() =>
        useVideoSync(
          mockSocket as Socket,
          videoRef,
          null,
          'blob:url',
          false,
          Date.now(),
        ),
      )

      // Should not throw
      expect(() => {
        triggerSocketEvent('receive_sync', { type: 'play', timestamp: 10 })
      }).not.toThrow()
    })
  })
})
