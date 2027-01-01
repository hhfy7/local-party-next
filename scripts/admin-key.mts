import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'

async function readPassword() {
  if (!process.stdin.isTTY) {
    let input = ''
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) input += chunk
    return input.replace(/\r?\n$/, '')
  }
  // Readline handles pasting and editing, but never echoes the credential.
  const prompt = createInterface({
    input: process.stdin,
    output: new Writable({ write: (_chunk, _encoding, done) => done() }),
    terminal: true,
  })
  try {
    process.stderr.write('输入管理口令（不回显） ')
    return await prompt.question('')
  } finally {
    prompt.close()
    process.stderr.write('\n')
  }
}

export function hash(password: string) {
  const salt = randomBytes(16)
  return (
    salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex')
  )
}

async function main() {
  const [, , action, ...args] = process.argv
  if (args.length) throw Error('请勿在命令参数中传入口令')
  if (action === 'generate') {
    if (!process.stdout.isTTY)
      throw Error('生成口令需要交互终端，请勿重定向到日志')
    const password = 'lp_' + randomBytes(32).toString('base64url')
    console.log('管理口令仅显示一次，请保存在密码管理器中')
    console.log(password)
    console.log('\n仅将以下配置写入服务端环境')
    console.log('LP_ADMIN_HASH=' + hash(password))
    return
  }
  if (action === 'hash') {
    const password = await readPassword()
    if (password.length < 24 || password.length > 256)
      throw Error('自备管理口令需要 24 至 256 个字符')
    console.log(hash(password))
    return
  }
  if (action === 'verify') {
    const config = process.env.LP_ADMIN_HASH?.match(
      /^([0-9a-f]{32}):([0-9a-f]{128})$/,
    )
    if (!config?.[1] || !config[2]) throw Error('请先配置有效的 LP_ADMIN_HASH')
    const password = await readPassword()
    if (
      !password ||
      password.length > 256 ||
      !timingSafeEqual(
        scryptSync(password, Buffer.from(config[1], 'hex'), 64),
        Buffer.from(config[2], 'hex'),
      )
    )
      throw Error('口令不匹配')
    console.log('管理口令与 LP_ADMIN_HASH 匹配')
    return
  }
  throw Error('用法 node scripts/admin-key.mts generate | hash | verify')
}

if (import.meta.main)
  await main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
