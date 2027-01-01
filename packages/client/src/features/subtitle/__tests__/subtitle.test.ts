// @vitest-environment node
/**
 * subtitle 单元测试
 * 测试 SRT 格式转换和字幕 Blob URL 相关的纯函数
 */

import { describe, it, expect } from 'vitest'
import { readSubtitle, srtToVtt } from '../subtitle'
import { assToVtt } from '../assToVtt'

describe('srtToVtt', () => {
  // ============================================
  // 基本转换测试
  // ============================================
  describe('基本转换测试', () => {
    it('应在转换后添加 WEBVTT 头', () => {
      const input = '1\n00:00:01,000 --> 00:00:04,000\nHello World'
      const result = srtToVtt(input)

      expect(result.startsWith('WEBVTT\n\n')).toBe(true)
    })

    it('应保留原始字幕内容', () => {
      const input = '1\n00:00:01,000 --> 00:00:04,000\nHello World'
      const result = srtToVtt(input)

      expect(result).toContain('Hello World')
    })

    it('空输入应只返回 WEBVTT 头', () => {
      const result = srtToVtt('')

      expect(result).toBe('WEBVTT\n\n')
    })

    it('只有换行符的输入应正确处理', () => {
      const result = srtToVtt('\n\n')

      expect(result.startsWith('WEBVTT\n\n')).toBe(true)
    })
  })

  // ============================================
  // 时间戳格式转换测试
  // ============================================
  describe('时间戳格式转换测试', () => {
    it('应将 SRT 时间戳转换为 VTT 格式', () => {
      const input = '00:00:01,000 --> 00:00:04,000\nTest'
      const result = srtToVtt(input)

      expect(result).toContain('00:00:01.000 --> 00:00:04.000')
    })

    it('应将毫秒分隔符从逗号改为点', () => {
      const input = '00:00:01,500 --> 00:00:04,500\nTest'
      const result = srtToVtt(input)

      expect(result).toContain('00:00:01.500 --> 00:00:04.500')
      expect(result).not.toContain(',')
    })

    it('应处理多行时间戳', () => {
      const input = `1
00:00:01,000 --> 00:00:04,000
First line

2
00:00:05,000 --> 00:00:08,000
Second line`
      const result = srtToVtt(input)

      expect(result).toContain('00:00:01.000 --> 00:00:04.000')
      expect(result).toContain('00:00:05.000 --> 00:00:08.000')
    })

    it('应处理长视频时间戳（小时级别）', () => {
      const input = '01:30:45,000 --> 01:30:48,000\nTest'
      const result = srtToVtt(input)

      expect(result).toContain('01:30:45.000 --> 01:30:48.000')
    })
  })

  // ============================================
  // 换行符处理测试
  // ============================================
  describe('换行符处理测试', () => {
    it('应将 CRLF 转换为 LF', () => {
      const input = '00:00:01,000 --> 00:00:04,000\r\nHello\r\nWorld'
      const result = srtToVtt(input)

      expect(result).not.toContain('\r\n')
      expect(result).toContain('\n')
    })

    it('应保留正常的 LF 换行符', () => {
      const input = '00:00:01,000 --> 00:00:04,000\nHello\nWorld'
      const result = srtToVtt(input)

      // 正常换行符应保留
      expect(result).toContain('Hello\nWorld')
    })
  })

  // ============================================
  // VTT 格式合规性测试
  // ============================================
  describe('VTT 格式合规性测试', () => {
    it('输出应包含正确的 VTT 头格式', () => {
      const input = `1
00:00:01,000 --> 00:00:04,000
<Test>
      `
      const result = srtToVtt(input)

      // VTT 格式要求：WEBVTT 头 + 空行 + 时间戳 + 字幕内容
      const lines = result.split('\n')
      expect(lines[0]).toBe('WEBVTT')
      expect(lines[1]).toBe('')
    })

    it('应正确处理带 HTML 标签的字幕', () => {
      const input =
        '00:00:01,000 --> 00:00:04,000\n<b>Bold</b> and <i>Italic</i>'
      const result = srtToVtt(input)

      expect(result).toContain('<b>Bold</b>')
      expect(result).toContain('<i>Italic</i>')
    })

    it('应处理多语言字幕', () => {
      const input = `1
00:00:01,000 --> 00:00:04,000
English: Hello
Chinese: 你好
Japanese: こんにちは`
      const result = srtToVtt(input)

      expect(result).toContain('English: Hello')
      expect(result).toContain('Chinese: 你好')
      expect(result).toContain('Japanese: こんにちは')
    })
  })

  // ============================================
  // 边界情况测试
  // ============================================
  describe('边界情况测试', () => {
    it('应处理只有一个字幕块的输入', () => {
      const input = '00:00:00,500 --> 00:00:02,000\nTest'
      const result = srtToVtt(input)

      expect(result).toContain('Test')
      expect(result).toContain('00:00:00.500 --> 00:00:02.000')
    })

    it('应处理很长的时间戳间隔', () => {
      const input = '00:00:00,000 --> 01:30:00,000\nLong duration subtitle'
      const result = srtToVtt(input)

      expect(result).toContain('01:30:00.000')
    })

    it('应处理特殊字符', () => {
      const input = '00:00:01,000 --> 00:00:04,000\nSpecial: & < > " \' `'
      const result = srtToVtt(input)

      expect(result).toContain('Special: & < > " \' `')
    })

    it('应处理连续的时间戳', () => {
      const input = `1
00:00:01,000 --> 00:00:02,000
First subtitle

2
00:00:02,000 --> 00:00:03,000
Second subtitle`
      const result = srtToVtt(input)

      expect(result).toContain('First subtitle')
      expect(result).toContain('Second subtitle')
    })

    it('应处理没有序号的字幕块', () => {
      const input = '00:00:01,000 --> 00:00:04,000\nSubtitle without index'
      const result = srtToVtt(input)

      expect(result).toContain('Subtitle without index')
    })

    it('应处理包含数字序号的时间戳', () => {
      const input = '00:00:01,000 --> 00:00:04,000\nTimestamp 00:00:02,500'
      const result = srtToVtt(input)

      // 确保只替换时间戳格式，不替换内容中的时间
      expect(result).toContain('00:00:02,500') // 原始内容保持不变
    })
  })
})

describe('assToVtt', () => {
  it('读取字段顺序、样式对齐、小时、百分秒和含逗号的双语对白', () => {
    const source = String.raw`[V4+ Styles]
Format: Name, Alignment
Style: Upper,8
[Events]
Format: End, Start, Style, Text
Dialogue: 1:02:04.05,1:02:03.04,Upper,{\i1}你好, World\N2 < 3 & 4\h> 0`
    expect(assToVtt(source)).toBe(
      'WEBVTT\n\n01:02:03.040 --> 01:02:04.050 line:5%\n你好, World\n2 &lt; 3 &amp; 4\u00a0&gt; 0\n',
    )
  })
  it('跳过注释和矢量绘图，并保留同一行内的对白', () => {
    const source = String.raw`[Events]
Format: Start, End, Text
Comment: 0:00:00.00,0:00:03.00,hidden
Dialogue: 0:00:00.00,0:00:03.00,{\p1}m 0 0 l 25 25
Dialogue: 0:00:02.00,0:00:03.00,{\an9\p1}m 0 0{\p0}文字`
    expect(assToVtt(source)).toBe(
      'WEBVTT\n\n00:00:02.000 --> 00:00:03.000 line:5% align:end position:95%\n文字\n',
    )
  })
})

describe('P2-02 SRT 整轨导入', () => {
  it.each(['\r', '\n', '\r\n'])(
    'BOM 和换行 %j 保留全部对白及正文时间',
    newline => {
      const source = [
        '\uFEFF1',
        '00:00:01,000 --> 00:00:02,000',
        '第一句',
        '',
        '2',
        '00:00:03,000  -->  00:00:05,000',
        '第二句在 00:00:03,000',
      ].join(newline)
      const result = srtToVtt(source)
      expect(result).toContain('00:00:03.000 --> 00:00:05.000')
      expect(result).toContain('第二句在 00:00:03,000')
      expect(result).not.toMatch(/[\r\uFEFF]/)
    },
  )
  it.each([
    '错误的时段',
    '00:00:03,000 --> 00:00:02,000',
    '00:00:60,000 --> 00:01:12,000',
    '00:00:03,000 --> 00:00:05,00',
  ])('损坏第二句 %s 指出原始行号', line => {
    expect(() =>
      srtToVtt(
        '1\n00:00:01,000 --> 00:00:02,000\nGood\n\n2\n' + line + '\nBad',
      ),
    ).toThrow(/第 6 行/)
  })
})

it('P2-02 ASS 对白混合损坏时整轨拒绝并标记行号', () => {
  expect(() =>
    assToVtt(
      '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:00.00,0:00:02.00,first\nDialogue: invalid,0:00:03.00,bad',
    ),
  ).toThrow(/第 4 行/)
})
it('P2-02 VTT 混合损坏时整轨拒绝，保留原始行号', async () => {
  const text =
    'WEBVTT\n\nNOTE ignore\n\na\n00:00:01.000 --> 00:00:02.000\nGood\n\nb\n00:00:02.000 --> broken\nBad'
  await expect(readSubtitle(new File([text], 'x.vtt'), 'vtt')).rejects.toThrow(
    /第 10 行/,
  )
})
it.each([
  [2, 'WEBVTT'],
  [4, '\uFEFFWEBVTT - 说明\r\nLanguage: zh\r\ncue-1'],
  [5, 'WEBVTT\r\n\r\nNOTE 备注\r\n注释内容'],
] as const)(
  'VTT 头部或注释与首句之间缺少空行时指出原始第 %i 行',
  async (line, header) => {
    const text = [
      header,
      '00:00:xx.000 --> 00:00:03.000',
      '第一句',
      '',
      '00:00:04.000 --> 00:00:07.000',
      '第二句',
    ].join('\r\n')
    await expect(
      readSubtitle(new File([text], 'x.vtt'), 'vtt'),
    ).rejects.toThrow('字幕第 ' + line + ' 行前缺少空行')
  },
)
it('P2-02 SRT 转换后按 UTF-8 字节限制，中文和 WEBVTT 头均计入', async () => {
  const text = '1\n00:00:01,000 --> 00:00:02,000\n' + '字'.repeat(166655)
  const file = new File([text], 'x.srt')
  expect(file.size).toBeLessThan(500000)
  await expect(readSubtitle(file, 'srt')).rejects.toThrow(/超过 500 KB/)
})

it('ASS 行内对齐覆盖样式，空白行不截断双语对白，软换行保留为同一行', () => {
  const input = [
    '[V4+ Styles]',
    'Format: Name, Alignment',
    'Style: Left,4',
    '[Events]',
    'Format: Start, End, Style, Text',
    'Dialogue: 0:00:00.00,0:00:01.00,Left,中文\\N\\NSecond\\nline',
    'Dialogue: 0:00:01.00,0:00:02.00,Left,{\\an3}下句',
  ].join('\n')
  expect(assToVtt(input)).toBe(
    'WEBVTT\n\n00:00:00.000 --> 00:00:01.000 line:50% align:start position:5%\n中文\n\u00a0\nSecond line\n\n00:00:01.000 --> 00:00:02.000 align:end position:95%\n下句\n',
  )
})

it.each([
  ['Start, End, Text', '0:00:01.00,0:00:02.00'],
  ['Start, Text, End', '0:00:01.00,含,逗号,0:00:02.00'],
])('ASS 字段缺失或正文不在最后一列时按原行号拒绝整轨 %s', (format, line) => {
  const input = [
    '[Events]',
    'Format: Start, End, Text',
    'Dialogue: 0:00:00.00,0:00:01.00,完整',
    'Format: ' + format,
    'Dialogue: ' + line,
  ].join('\r\n')
  expect(() => assToVtt(input)).toThrow(/第 5 行的对白字段不完整/)
})
