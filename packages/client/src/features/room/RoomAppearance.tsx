import { Appearance } from '@/components/ui/Appearance'
import { scenes, useScene } from './screeningScenes'

export function RoomAppearance() {
  const { scene, select } = useScene()
  return (
    <Appearance>
      <p className="flex items-center justify-between">
        候场背景<span className="text-muted text-xs">仅自己可见</span>
      </p>
      <div className="scene-choices" role="group" aria-label="选择候场画面">
        {scenes.map(item => (
          <button
            type="button"
            key={item.id}
            aria-pressed={scene === item}
            aria-label={'选择' + item.name + '候场画面'}
            onClick={() => select(item)}
          >
            <img src={item.image} alt="" />
            {item.name}
          </button>
        ))}
      </div>
    </Appearance>
  )
}
