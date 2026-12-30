import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { isIPv4 } from 'node:net'
import { resolve } from 'node:path'

function deploymentBase(address) {
  if (!URL.canParse(address)) throw new Error('需要完整的部署目录网址')
  const url = new URL(address)
  const host = url.hostname
  const local =
    host === 'localhost' ||
    host === '[::1]' ||
    (isIPv4(host) &&
      /^(?:127|10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(host))
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    throw new Error('公网地址请使用 HTTPS，HTTP 仅供本机或局域网 IP 试用')
  if (url.username || url.password || url.search || url.hash)
    throw new Error('部署目录不能包含身份凭据、查询参数或片段')
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url
}

const [address, output] = process.argv.slice(2)
if (!output || process.argv.length !== 4)
  throw new Error('用法  node export.mjs <部署目录网址> <新输出目录>')
const base = deploymentBase(address)
const invitation = new URL('preview.html?invite=PA2V7', base)
const image = new URL('cover.jpg', base)
const htmlURL = url =>
  url.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
const metadata = `<title>来一起看电影吧 · Local Party</title>
    <meta name="description" content="打开 Local Party，和朋友同步播放，边看边聊。" />
    <meta property="og:title" content="来一起看电影吧" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${htmlURL(invitation)}" />
    <meta property="og:description" content="打开 Local Party，和朋友同步播放，边看边聊。" />
    <meta property="og:site_name" content="Local Party" />
    <meta property="og:locale" content="zh_CN" />
    <meta property="og:image" content="${htmlURL(image)}" />
    <meta property="og:image:type" content="image/jpeg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="晴空下的海岸与灯塔" />`

function read(name) {
  const path = resolve(import.meta.dirname, name)
  if (!lstatSync(path).isFile()) throw new Error(`请检查原型文件 ${name}`)
  return readFileSync(path)
}

// 只带出两个网页实际引用的同目录脚本、样式和指定图片。
const files = new Map()
const stills = '../../../../packages/client/src/assets/stills/'
const archived = '../../../assets/stills/'
const preview = read('preview.html')
  .toString()
  .replaceAll(stills, '')
  .replaceAll(archived, '')
  .replace('<html ', '<html prefix="og: https://ogp.me/ns#" ')
const share = read('share.html').toString()
const title = /<title>[^<]*<\/title>/
if (!title.test(preview))
  throw new Error('原型首页缺少标题，无法写入邀请元数据')
files.set(
  'preview.html',
  preview.replace(title, () => metadata),
)
files.set('share.html', share)
files.set('cover.jpg', read('cover.jpg'))
for (const name of ['day.webp', 'night.webp'])
  files.set(name, read(stills + name))
for (const name of ['first-light.webp', 'afterglow.webp', 'dune.webp'])
  files.set(name, read(archived + name))
for (const [, name] of (preview + share).matchAll(
  /<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi,
)) {
  if (!/^[\w-]+\.(?:js|css)$/.test(name))
    throw new Error(`原型只支持同目录的脚本和样式，请检查 ${name}`)
  files.set(name, read(name))
}

mkdirSync(output, { recursive: true })
if (!lstatSync(output).isDirectory() || readdirSync(output).length)
  throw new Error('请选择新的目录或空目录，已有文件不会被覆盖')
for (const [name, contents] of files)
  writeFileSync(resolve(output, name), contents, { flag: 'wx' })
console.log(`已导出 ${files.size} 个文件到 ${resolve(output)}`)
console.log(`部署后用这条模拟邀请测试分享  ${invitation.href}`)
