import { afterEach, expect, it, vi } from 'vitest'
import { publicRequestOptions } from '../publicRequest'
import { probeFailures } from '@local-party/shared/videoLinks'

afterEach(() => vi.unstubAllGlobals())

it('通用文件在浏览器不能限制公网目标时拒绝，托管的公开端点仍然匿名访问', () => {
  vi.stubGlobal('Request', class {})
  const file = new URL('https://media.example.org/video.mp4')
  expect(() => publicRequestOptions(file)).toThrow(probeFailures.capability)
  for (const host of [
    'films.oss-cn-hangzhou.aliyuncs.com',
    'films-123.cos.ap-shanghai.myqcloud.com',
    'films.github.io',
    'films.cloudfront.net',
    'films.b-cdn.net',
    'films.r2.dev',
  ]) {
    const url = new URL('https://' + host + '/movie.mp4')
    expect(publicRequestOptions(url)).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
    })
    expect(() =>
      publicRequestOptions(new URL('https://' + host + '.evil.org/movie.mp4')),
    ).toThrow(probeFailures.capability)
  }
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
