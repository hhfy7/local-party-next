import { describe, expect, it } from 'vitest'
import { FileReceiver } from '../FileReceiver'
import { sha256 } from 'hash-wasm'

describe('FileReceiver', () => {
  it('按实际字节校验完整视频并交付已验证身份', async () => {
    const bytes = Uint8Array.of(9, 8, 7)
    const receiver = await FileReceiver.open(
      {
        size: 3,
        type: 'video/mp4',
        name: '视频.mp4',
        sha256: await sha256(bytes),
      },
      'test',
    )
    expect(await receiver.append(bytes.slice(0, 1).buffer)).toBeUndefined()
    const received = await receiver.append(bytes.slice(1).buffer)
    expect(received?.file.name).toBe('视频.mp4')
    expect(received?.file.size).toBe(3)
    expect(received?.identity.fileHash).toBe(await sha256(bytes))
    await received?.release()
  })
  it('拒绝超出约定大小或校验结果不符的文件', async () => {
    const receiver = await FileReceiver.open(
      { size: 1, name: 'a', type: '', sha256: await sha256('a') },
      'test',
    )
    await expect(receiver.append(new ArrayBuffer(0))).rejects.toThrow('空分片')
    expect(receiver.bytesReceived).toBe(0)
    await expect(receiver.append(new ArrayBuffer(2))).rejects.toThrow(
      '文件大小',
    )
    await expect(receiver.append(new ArrayBuffer(1))).rejects.toThrow(
      '校验失败',
    )
    await receiver.dispose()
  })
})
