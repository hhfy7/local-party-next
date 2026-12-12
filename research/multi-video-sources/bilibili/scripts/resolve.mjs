// Node.js 22+   node resolve.mjs BV1B7411m7LV
import { pathToFileURL } from 'node:url'
async function api(path, params) {
  const res = await fetch(
    'https://api.bilibili.com/x/' + path + '?' + new URLSearchParams(params),
    { signal: AbortSignal.timeout(10000), redirect: 'error' },
  )
  if (!res.ok) throw Error('HTTP ' + res.status)
  const { code, message, data } = await res.json()
  if (code !== 0 || !data) throw Error(code + ' ' + message)
  return data
}
export async function resolve(input) {
  let id = input.trim(),
    p = 1
  if (/^https?:\/\//i.test(id)) {
    const link = new URL(id)
    if (
      !['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'].includes(
        link.hostname,
      )
    )
      throw Error('非 B 站视频链接')
    id = link.pathname.match(/^\/video\/(BV[0-9a-zA-Z]{10})\/?$/)?.[1]
    p = Number(link.searchParams.get('p') ?? 1)
  }
  if (!/^BV[0-9a-zA-Z]{10}$/.test(id) || !Number.isSafeInteger(p) || p < 1)
    throw Error('无效 BV 或分 P')
  const { aid, pages } = await api('web-interface/view', { bvid: id })
  const cid = pages.find(x => x.page === p)?.cid
  if (!cid) throw Error('分 P 不存在')
  const d = await api('player/playurl', {
    avid: aid,
    cid,
    qn: 80,
    platform: 'html5',
    high_quality: 1,
    fnval: 1,
  })
  if (d.format !== 'mp4' || d.durl?.length !== 1) throw Error('未返回单段 MP4')
  const url = d.durl[0].url
  const u = new URL(url)
  if (
    u.protocol !== 'https:' ||
    !/\.(bilivideo\.com|akamaized\.net)$/.test(u.hostname)
  )
    throw Error('未验证的 CDN')
  return {
    bvid: id,
    p,
    aid,
    cid,
    quality: d.quality,
    deadline: Number(u.searchParams.get('deadline')) || null,
    url,
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { url, ...info } = await resolve(process.argv[2] ?? '')
  console.log(
    JSON.stringify({
      ...info,
      host: new URL(url).hostname,
      file: new URL(url).pathname.split('/').pop(),
    }),
  )
}
