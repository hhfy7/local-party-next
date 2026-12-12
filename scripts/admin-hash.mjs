import { randomBytes, scryptSync } from 'node:crypto'
import { stdin } from 'node:process'

if (stdin.isTTY) throw Error('请通过标准输入传入口令，参见部署说明')
let input = ''
stdin.setEncoding('utf8')
for await (const chunk of stdin) input += chunk
const password = input.replace(/\r?\n$/, '')
if (!password || password.length > 256) throw Error('口令需要 1 至 256 个字符')
const salt = randomBytes(16)
console.log(
  salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex'),
)
