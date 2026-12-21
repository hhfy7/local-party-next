import { afterEach, expect, it, vi } from 'vitest'
import { publicRequestOptions } from '../publicRequest'
import { needsBrowserFile } from '../browserMediaFile'
import { decodeFailure } from '@local-party/shared/videoLinks'

afterEach(() => vi.unstubAllGlobals())

it('通用文件在浏览器不能限制公网目标时拒绝，已有原生片源仍然可用', () => {
  vi.stubGlobal('Request', class {})
  const file = new URL('https://media.example.org/video.mp4')
  expect(needsBrowserFile(file.href)).toBe(true)
  expect(() => publicRequestOptions(file)).toThrow(decodeFailure)
  const legacy = new URL('https://media.w3.org/video.mp4')
  expect(needsBrowserFile(legacy.href)).toBe(false)
  expect(publicRequestOptions(legacy)).toEqual({})
})

it('通用来源实际发出的请求省略凭据、拒绝重定向并限定公网', () => {
  vi.stubGlobal(
    'Request',
    class {
      constructor(
        _url: URL,
        readonly options: { targetAddressSpace: string },
      ) {}
      get targetAddressSpace() {
        return this.options.targetAddressSpace
      }
    },
  )
  expect(
    publicRequestOptions(new URL('https://media.example.org/video.m3u8')),
  ).toEqual({
    targetAddressSpace: 'public',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  })
})
