import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { emptyMedia, type OnlineVideo } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { VideoActions } from '../VideoActions'

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function episode(revision: number, index: number, startRevision = 1) {
  const source: OnlineVideo = {
    kind: 'online',
    player: 'native',
    provider: { id: 'bilibili', name: '哔哩哔哩' },
    videoId: 'BV1WJyFzvEzD',
    title: ['序章', '山间的来信', '归途'][index]!,
    series: { startRevision, index, total: 3 },
    part: { id: String(index), label: '分集', durationSeconds: 30 },
    stream: { version: 1, url: 'https://test.bilivideo.com/video.mp4' },
  }
  act(() =>
    useAppStore.setState({ media: { ...emptyMedia(revision), source } }),
  )
}

it('同一连播只交接变化的标题和集序，详情立即更新，后台和新的连播不重放', () => {
  const cues: string[] = []
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
    new DOMRect(0, 0, 100, 24),
  ] as unknown as DOMRectList)
  const original = Element.prototype.animate
  Element.prototype.animate = (_frames, options) => {
    if (typeof options === 'object' && options.id) cues.push(options.id)
    return { cancel: vi.fn() } as unknown as Animation
  }
  try {
    episode(1, 0)
    render(
      <VideoActions
        file={null}
        canShare={false}
        received={false}
        subtitleName={null}
        onRemoveSubtitle={vi.fn()}
        onSubtitle={vi.fn()}
        onSave={vi.fn()}
        onChange={vi.fn()}
        onShare={vi.fn()}
      />,
    )
    expect(cues).toEqual([])
    episode(2, 1)
    expect(screen.getByRole('heading')).toHaveTextContent('山间的来信')
    expect(screen.getByText('哔哩哔哩 · 第 2 / 3 集')).toBeVisible()
    expect(cues).toEqual(['episode-title-in', 'episode-source-in'])
    cues.length = 0
    episode(3, 0, 3)
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    episode(4, 1, 3)
    expect(cues).toEqual([])
  } finally {
    Element.prototype.animate = original
  }
})
