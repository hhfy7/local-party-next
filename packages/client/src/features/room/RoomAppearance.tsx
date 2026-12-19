import { Appearance } from '@/components/ui/Appearance'
import { scenes, useScene } from './screeningScenes'

export function RoomAppearance() {
  const { scene, select, paused, toggleMotion } = useScene()
  return (
    <Appearance>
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
        className="scene-motion"
        aria-pressed={!paused}
        onClick={toggleMotion}
      >
        场景动效
        <span aria-hidden="true" />
      </button>
      <p className="scene-reduced text-muted text-xs">已跟随系统减少动效</p>
    </Appearance>
  )
}
