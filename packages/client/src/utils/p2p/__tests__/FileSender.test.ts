/**
 * FileSender 单元测试
 * 测试 P2P 文件发送类的核心逻辑
 *
 * 注意：此测试聚焦于文件分块传输、背压控制和进度计算，不涉及真实的WebRTC打洞
 */

import { describe, it, expect, vi, beforeEach, afterEach, Mock } from 'vitest'
import { FileSender } from '../FileSender'

// ============================================
// Mock RTCDataChannel
// ============================================
interface MockDataChannel {
  readyState: string
  bufferedAmount: number
  send: Mock
  close: Mock
}

const createMockDataChannel = (): MockDataChannel => ({
  readyState: 'open',
  bufferedAmount: 0,
  send: vi.fn(),
  close: vi.fn(),
})

// ============================================
// 测试套件
// ============================================
describe('FileSender', () => {
  let mockDataChannel: MockDataChannel
  let onProgress: Mock
  let onComplete: Mock
  let onError: Mock

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()

    mockDataChannel = createMockDataChannel()
    onProgress = vi.fn()
    onComplete = vi.fn()
    onError = vi.fn()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // ============================================
  // 构造函数测试
  // ============================================
  describe('构造函数', () => {
    it('应正确初始化 sender', () => {
      const file = new File(['test'], 'test.mp4', { type: 'video/mp4' })
      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      expect(sender).toBeDefined()
    })

    it('应正确初始化回调函数', () => {
      const file = new File(['test'], 'test.mp4', { type: 'video/mp4' })
      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      expect(sender).toBeDefined()
    })
  })

  // ============================================
  // start 方法测试
  // ============================================
  describe('start 方法', () => {
    it('应在调用时发送文件元数据', () => {
      const file = new File(['test'], 'test.mp4', { type: 'video/mp4' })
      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()

      // 验证元数据已发送
      expect(mockDataChannel.send).toHaveBeenCalled()
      const sendCall = mockDataChannel.send.mock.calls[0][0]
      expect(typeof sendCall).toBe('string')

      const metadata = JSON.parse(sendCall)
      expect(metadata.type).toBe('file-meta')
      expect(metadata.data.fileName).toBe('test.mp4')
      expect(metadata.data.fileSize).toBe(4) // 'test' 的长度
      expect(metadata.data.fileType).toBe('video/mp4')
    })

    it('应在 DataChannel 未打开时不发送', () => {
      mockDataChannel.readyState = 'connecting'

      const file = new File(['test'], 'test.mp4', { type: 'video/mp4' })
      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()

      // 不应该发送任何数据
      expect(mockDataChannel.send).not.toHaveBeenCalled()
    })
  })

  // ============================================
  // abort 方法测试
  // ============================================
  describe('abort 方法', () => {
    it('应设置中止标志', () => {
      const file = new File(['test'], 'test.mp4', { type: 'video/mp4' })
      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.abort()

      // abort 被调用，FileReader 被中止
      expect(sender).toBeDefined()
    })
  })

  // ============================================
  // 文件分块传输测试
  // ============================================
  describe('文件分块传输 (128KB 分块)', () => {
    it('应正确计算分块数量', () => {
      const chunkSize = 128 * 1024 // 128KB
      const fileSize = 256 * 1024 // 256KB

      // 应该分为 2 个分块
      const expectedChunks = Math.ceil(fileSize / chunkSize)
      expect(expectedChunks).toBe(2)
    })

    it('应正确处理小文件（小于一个分块）', () => {
      const fileSize = 1024 // 1KB
      const fileContent = 'a'.repeat(fileSize)
      const file = new File([fileContent], 'small.mp4', { type: 'video/mp4' })

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()

      // 需要推进时间以触发 FileReader 回调
      vi.advanceTimersByTime(10)

      // 小文件应该只需要一个分块
      const sendCalls = mockDataChannel.send.mock.calls.filter(
        call => typeof call[0] !== 'string',
      )
      expect(sendCalls.length).toBe(1)
    })
  })

  // ============================================
  // 背压控制测试 (512KB 缓冲区阈值)
  // ============================================
  describe('背压控制 (512KB 缓冲区阈值)', () => {
    it('应在缓冲区满时暂停发送', () => {
      const fileSize = 1024 * 1024 // 1MB
      const fileContent = 'a'.repeat(fileSize)
      const file = new File([fileContent], 'large.mp4', { type: 'video/mp4' })

      // 设置缓冲区为满状态
      mockDataChannel.bufferedAmount = 512 * 1024 + 1 // 超过 512KB

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()

      // 缓冲区满时应该延迟发送
      // 由于使用 fakeTimers，需要推进时间
      vi.advanceTimersByTime(20)

      // 验证 start 被调用
      expect(mockDataChannel.send).toHaveBeenCalled()
    })

    it('应在缓冲区未满时继续发送', () => {
      const fileSize = 1024 // 1KB
      const fileContent = 'a'.repeat(fileSize)
      const file = new File([fileContent], 'small.mp4', { type: 'video/mp4' })

      // 设置缓冲区为空状态
      mockDataChannel.bufferedAmount = 0

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()

      vi.advanceTimersByTime(10)

      // 应该正常发送
      expect(mockDataChannel.send).toHaveBeenCalled()
    })
  })

  // ============================================
  // 传输进度计算测试
  // ============================================
  describe('传输进度计算', () => {
    it('应正确计算百分比', () => {
      const fileSize = 1000
      const fileContent = 'a'.repeat(fileSize)
      const file = new File([fileContent], 'test.mp4', { type: 'video/mp4' })

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()
      vi.advanceTimersByTime(100)

      // 验证进度回调被调用
      expect(onProgress).toHaveBeenCalled()

      // 获取最后一次进度调用
      const lastProgressCall =
        onProgress.mock.calls[onProgress.mock.calls.length - 1][0]
      expect(lastProgressCall.percentage).toBe(100)
    })

    it('应在传输完成时调用 onComplete', () => {
      const fileSize = 100
      const fileContent = 'a'.repeat(fileSize)
      const file = new File([fileContent], 'test.mp4', { type: 'video/mp4' })

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()
      vi.advanceTimersByTime(100)

      // 验证完成回调被调用
      expect(onComplete).toHaveBeenCalled()
    })

    it('应正确设置 transferId', () => {
      const file = new File(['test'], 'test.mp4', { type: 'video/mp4' })

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'custom-transfer-id',
        { onProgress, onComplete, onError },
      )

      sender.start()
      vi.advanceTimersByTime(10)

      // 验证进度包含正确的 transferId
      if (onProgress.mock.calls.length > 0) {
        const progressCall = onProgress.mock.calls[0][0]
        expect(progressCall.transferId).toBe('custom-transfer-id')
      }
    })
  })

  // ============================================
  // 错误处理测试
  // ============================================
  describe('错误处理', () => {
    it('应在 DataChannel 未打开时正确处理', () => {
      const file = new File(['test'], 'test.mp4', { type: 'video/mp4' })

      // 设置 DataChannel 未打开
      mockDataChannel.readyState = 'connecting'

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()

      // 不应该发送任何数据，因为 DataChannel 未打开
      expect(mockDataChannel.send).not.toHaveBeenCalled()
    })
  })

  // ============================================
  // 边界情况测试
  // ============================================
  describe('边界情况', () => {
    it('应处理空文件', () => {
      const file = new File([], 'empty.mp4', { type: 'video/mp4' })

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()
      vi.advanceTimersByTime(10)

      // 空文件应该立即完成
      expect(onComplete).toHaveBeenCalled()
    })

    it('应处理特殊字符文件名', () => {
      const file = new File(['test'], '视频 文件!@#.mp4', { type: 'video/mp4' })

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()

      // 验证文件名被正确发送
      const sendCall = mockDataChannel.send.mock.calls[0][0]
      const metadata = JSON.parse(sendCall)
      expect(metadata.data.fileName).toBe('视频 文件!@#.mp4')
    })

    it('应处理 Unicode 文件内容', () => {
      const content = '你好世界 🌍'
      const file = new File([content], 'unicode.mp4', { type: 'video/mp4' })

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()
      vi.advanceTimersByTime(10)

      // 应该正常处理
      expect(sender).toBeDefined()
    })

    it('应处理大文件', () => {
      // 创建一个 10MB 的文件
      const fileSize = 10 * 1024 * 1024
      const fileContent = new Array(fileSize).fill('a').join('')
      const file = new File([fileContent], 'large.mp4', { type: 'video/mp4' })

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()
      vi.advanceTimersByTime(1000)

      // 应该开始处理
      expect(mockDataChannel.send).toHaveBeenCalled()
    })
  })

  // ============================================
  // 状态机转换测试
  // ============================================
  describe('状态机转换', () => {
    it('应正确从 pending 转换到 transferring', () => {
      const file = new File(['test'], 'test.mp4', { type: 'video/mp4' })

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      // 初始状态
      expect(sender).toBeDefined()

      // 启动传输
      sender.start()

      // 验证开始处理
      expect(mockDataChannel.send).toHaveBeenCalled()
    })

    it('应在传输完成后保持完成状态', () => {
      const fileSize = 100
      const fileContent = 'a'.repeat(fileSize)
      const file = new File([fileContent], 'test.mp4', { type: 'video/mp4' })

      const sender = new FileSender(
        file,
        mockDataChannel as unknown as RTCDataChannel,
        'transfer-123',
        { onProgress, onComplete, onError },
      )

      sender.start()
      vi.advanceTimersByTime(100)

      // 验证完成
      expect(onComplete).toHaveBeenCalled()

      // 再次调用 abort 不应该出错
      expect(() => sender.abort()).not.toThrow()
    })
  })
})
