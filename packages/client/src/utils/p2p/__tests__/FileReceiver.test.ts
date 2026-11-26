import { describe, expect, it } from 'vitest'
import { FileReceiver } from '../FileReceiver'

describe('FileReceiver', () => {
  it('使用邀请中的文件信息，在收齐实际字节后交付文件', async () => {
    const receiver = new FileReceiver({
      size: 3,
      type: 'video/mp4',
      name: '视频.mp4',
    })
    expect(receiver.append(Uint8Array.of(9).buffer)).toBeUndefined()
    expect(receiver.bytesReceived).toBe(1)
    const file = receiver.append(Uint8Array.of(8, 7).buffer)
    expect(file).toBeInstanceOf(File)
    expect(file?.name).toBe('视频.mp4')
    expect(file?.type).toBe('video/mp4')
    expect(file?.size).toBe(3)
    const contents = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = reject
      reader.readAsArrayBuffer(file!)
    })
    expect([...new Uint8Array(contents)]).toEqual([9, 8, 7])
  })
  it('拒绝超出邀请大小的分片', () => {
    const receiver = new FileReceiver({ size: 1, name: 'a', type: '' })
    expect(() => receiver.append(new ArrayBuffer(2))).toThrow('文件大小')
  })
})
