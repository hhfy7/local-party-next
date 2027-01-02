// Each CI worker runs one Playwright process. Keep the expensive real ICE,
// file and resume scenarios on separate machines, with short suites alongside.
export const groups: Record<string, [files: string, ...filters: string[]]> = {
  network: ['p2p-network|transfer-limits'],
  ice: [
    'p2p|kick-ban|lifecycle|performance|video-controls',
    '--grep-invert',
    '^(?!.*@ice).*@files',
  ],
  files: [
    'p2p|admin',
    '--grep',
    '@files|admin\\.spec\\.ts',
    '--grep-invert',
    '@ice',
  ],
  resume: [
    'resume-.+|transfer-resume|screening-transfer|online-video\\.(admin|chat)',
  ],
  room: ['auth-security|multiplayer|room-.+|subtitle'],
  online: ['online-video\\.(?!(admin|chat)\\.).+'],
  screening: ['cinema|mobile-.+|screening-(?!transfer).+'],
}

const temporaryStorage = [
  'indexedStorage.test.ts',
  'resumeDisk.worker.test.ts',
  'temporaryFiles.test.ts',
  'TemporaryStorage.test.tsx',
]
const resume = {
  client: [
    'resume.test.ts',
    'resumeCleanup.test.ts',
    'ResumeActions.test.tsx',
    ...temporaryStorage,
    'ShareCard.test.tsx',
    'TransferSession.test.ts',
  ],
  fast: /resume-(storage|cancel|cleanup)\.spec/,
  slow: /transfer-resume\.spec/,
  large: /transfer-resume\.spec.*@large/,
}
const bilibili = {
  client: [
    'PlaybackController.test.ts',
    'PlaybackClock.test.ts',
    'continuity.test.ts',
    'RoomPanel.test.tsx',
  ],
  server: [
    'sourceHandler.test.ts',
    'history.test.ts',
    'syncHandler.test.ts',
    'media.test.ts',
  ],
  fast: /出错端刷新|双端首播失败|单片首帧连续/,
  slow: /哔哩哔哩网络/,
}

interface UnitSuites {
  client?: string[]
  server?: string[]
}

interface EdgeSuite extends UnitSuites {
  fast: RegExp
  slow: RegExp
  large?: RegExp
}

export const edges: Record<string, EdgeSuite> = {
  resume,
  storage: {
    client: ['FileReceiver.test.ts', 'FileSender.test.ts', ...temporaryStorage],
    fast: /transfer-limits\.spec|resume-storage\.spec/,
    slow: /p2p\.spec\.ts.*@files/,
    large: /p2p\.spec.*@large/,
  },
  network: {
    client: [
      'DirectConnection.test.ts',
      'iceTrace.test.ts',
      'ShareCard.test.tsx',
      'TransferEvidence.test.tsx',
      'TransferSession.test.ts',
      'useP2PManager.test.ts',
      'transferSamples.test.ts',
    ],
    server: ['p2pHandler.test.ts'],
    fast: /浏览器拒绝错误候选|原生 DataChannel UDP/,
    slow: /@ice|p2p-network\.spec/,
  },
  room: {
    client: ['roomRequests.test.ts', 'RoomPanel.test.tsx'],
    server: ['authHandler.test.ts'],
    fast: /@quick P1-04/,
    slow: /下行延迟 8\.45 秒|1\.75倍速稳定跟随|P2P 两人接收一人排队|screening-transfer\.spec|(?:mobile-safe-area|room-recovery)\.spec\.ts.*P2P/,
  },
  bilibili,
}

export function plan(argv: string[]) {
  const args = argv.filter(x => !x.startsWith('-'))
  const flags = argv.filter(x => x.startsWith('-'))
  const [mode = 'local', name] = args
  const list = flags.includes('--list')
  const large = flags.includes('--large')
  const slow = flags.includes('--slow')
  const allowed = ['--list']
  if (mode === 'release') allowed.push('--install-browser')
  if (mode === 'edge') allowed.push('--slow')
  if (mode === 'edge' || mode === 'full') allowed.push('--large')
  if (
    flags.some(x => !allowed.includes(x)) ||
    args.length > 2 ||
    (name && !['ci', 'edge', 'webkit'].includes(mode))
  )
    throw new Error('参数无效，请用 pnpm verify --list 查看可选项')
  const commands: string[][] = []
  const browser = (...selectors: string[]) =>
    commands.push([
      'exec',
      'playwright',
      'test',
      '--workers=1',
      ...selectors,
      ...(list ? ['--list'] : []),
    ])
  function units(suites: UnitSuites[]) {
    for (const pkg of ['client', 'server'] as const) {
      const files = [...new Set(suites.flatMap(s => s[pkg] ?? []))]
      if (files.length)
        commands.push([
          '--filter',
          '@local-party/' + pkg,
          'exec',
          'vitest',
          'run',
          ...files,
        ])
    }
  }
  switch (mode) {
    case 'local':
      commands.push(['lint'], list ? ['test', '--list'] : ['test'])
      break
    case 'release':
    case 'quick':
    case 'full':
      commands.push(['lint'], ['test:unit'])
      if (flags.includes('--install-browser'))
        commands.push(['test:install', '--no-shell'])
      if (mode === 'full') browser()
      else browser('--grep', '@' + mode)
      if (mode !== 'quick') commands.push(['build'], ['smoke', 'production'])
      break
    case 'edge': {
      const edge = name && Object.hasOwn(edges, name) ? edges[name] : undefined
      if (name && !edge) throw new Error('未知边界分组 ' + name)
      const suites = edge ? [edge] : Object.values(edges)
      units(suites)
      if (large && edge && !edge.large) throw new Error('该分组没有大文件档位')
      const filters = suites.flatMap(s => [
        s.fast.source,
        ...(slow ? [s.slow.source] : []),
        ...(large && s.large ? [s.large.source] : []),
      ])
      browser('--grep', filters.join('|'))
      break
    }
    case 'bilibili':
      units([bilibili])
      browser('online-video', '--grep-invert', 'YouTube')
      break
    case 'webkit':
      if (name && name !== 'diagnostics')
        throw new Error('未知 WebKit 验证范围')
      browser(
        '--config=playwright.webkit.config.ts',
        name ? '--project=webkit-diagnostics' : '--project=webkit',
      )
      break
    case 'ci': {
      if (!name || !Object.hasOwn(groups, name) || !groups[name])
        throw new Error('未知 CI 分组 ' + name)
      const [files, ...filters] = groups[name]
      browser('/(' + files + ')\\.spec\\.ts$', ...filters)
      break
    }
    default:
      throw new Error('未知验证模式 ' + mode)
  }
  return { commands, list, large }
}
