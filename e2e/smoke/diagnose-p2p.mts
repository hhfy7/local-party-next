// Each server gets its own gathering pass. Browsers can deduplicate candidates
// when several servers see the same mapping on one connection.
import { chromium } from '@playwright/test'
import { RTC_CONFIG } from '../../packages/client/src/features/transfer/rtcConfig.ts'

const urls = (RTC_CONFIG.iceServers ?? [])
  .flatMap(server => server.urls)
  .filter(url => url.startsWith('stun:'))
const browser = await chromium.launch({ channel: 'chromium' })
try {
  const page = await browser.newPage()
  console.log('用 Chromium 检查当前网络的 STUN 地址发现，最多等待 30 秒。')
  const results = await page.evaluate(async urls => {
    async function gather(url: string) {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: url }] })
      const types = new Set<RTCIceCandidateType>()
      const errors = new Set<number>()
      let timer: number | undefined
      try {
        const complete = new Promise<boolean>(resolve => {
          timer = window.setTimeout(() => resolve(false), 30_000)
          pc.onicecandidate = ({ candidate }) => {
            if (!candidate) resolve(true)
            else if (candidate.type) types.add(candidate.type)
          }
          pc.onicecandidateerror = ({ errorCode }) => errors.add(errorCode)
        })
        pc.createDataChannel('check')
        await pc.setLocalDescription(await pc.createOffer())
        const finished = await complete
        return {
          host: types.has('host'),
          mapped: types.has('srflx'),
          finished,
          codes: [...errors],
        }
      } finally {
        clearTimeout(timer)
        pc.close()
      }
    }
    return Promise.all(urls.map(gather))
  }, urls)
  results.forEach(({ host, mapped, finished, codes }, index) =>
    console.log(
      urls[index],
      'host=' + Number(host),
      'srflx=' + Number(mapped),
      finished ? '收集结束' : '等待超时',
      '错误码=' + (codes.join(',') || '无'),
    ),
  )
  console.log(
    results.some(result => result.mapped)
      ? '本机发现了映射地址。能否与指定设备直连仍需双端验证。'
      : '本机未发现映射地址。请换网络对照结果，检查 STUN 服务和 UDP 可达性。仅凭这一项无法判定直连失败。',
  )
} finally {
  await browser.close()
}
