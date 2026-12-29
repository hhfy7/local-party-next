import { Appearance } from '@/components/ui/Appearance'
import { useAppStore } from '@/stores/useAppStore'
import { useControlsBelow } from '@/features/player/controlPlacement'
import { scenes, useScene } from './screeningScenes'

export function RoomAppearance({
  quickSwitch = false,
}: {
  quickSwitch?: boolean
}) {
  const { scene, select, paused, toggleMotion } = useScene()
  const native = useAppStore(s => {
    const source = s.media.source
    return source?.kind === 'file' || source?.player === 'native'
  })
  const below = useControlsBelow()
  return (
    <Appearance quickSwitch={quickSwitch}>
      <p className="flex items-center justify-between">
        候场背景<span className="text-muted text-xs">仅自己可见</span>
      </p>
      <div className="scene-choices" role="group" aria-label="选择候场画面">
        <button
          type="button"
          aria-pressed={!scene}
          onClick={() => select(null)}
        >
          <span className="scene-auto" aria-hidden="true" />
          随主题
        </button>
        {scenes.map(item => (
          <button
            type="button"
            key={item.id}
            aria-pressed={scene === item}
            aria-label={'选择' + item.name + '候场画面'}
            onClick={() => select(item)}
          >
            <img loading="lazy" src={item.image} alt="" />
            {item.name}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="appearance-switch scene-motion"
        aria-pressed={!paused}
        onClick={toggleMotion}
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
