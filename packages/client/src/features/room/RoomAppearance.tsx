import { Appearance } from '@/components/ui/Appearance'
import { useAppStore } from '@/stores/useAppStore'
import { useControlsBelow } from '@/features/player/controlPlacement'
import { useScenePaused } from './sceneMotion'

export function RoomAppearance() {
  const paused = useScenePaused()
  const native = useAppStore(s => {
    const source = s.media.source
    return source?.kind === 'file' || source?.player === 'native'
  })
  const below = useControlsBelow()
  return (
    <Appearance>
      <button
        type="button"
        className="appearance-switch scene-motion"
        aria-pressed={!paused}
        onClick={() => useScenePaused.setState(!paused)}
      >
        场景动效
        <span aria-hidden="true" />
      </button>
      <p className="scene-reduced text-muted text-xs">已跟随系统减少动效</p>
      {native && (
        <button
          type="button"
          className="appearance-switch"
          aria-pressed={below}
          onClick={() => useControlsBelow.setState(!below)}
        >
          播放控件固定在画面下方
          <span aria-hidden="true" />
        </button>
      )}
    </Appearance>
  )
}
