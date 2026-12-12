import { useId, useState } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { getTheme, setTheme } from '@/components/ui/theme'
import { scenes, useScene } from './screeningScenes'

const modes = [
  ['system', '自动'],
  ['light', '日场'],
  ['dark', '夜场'],
] as const

export function Appearance({ showScenes = true }: { showScenes?: boolean }) {
  const id = useId()
  const [theme, changeTheme] = useState(getTheme)
  const { scene, select } = useScene()
  return (
    <>
      <button
        type="button"
        className="header-icon appearance-button"
        aria-label="外观"
        popoverTarget={id}
      >
        <ControlIcon name={theme === 'dark' ? 'moon' : 'sun'} />
        <span>外观</span>
      </button>
      <div
        id={id}
        className="appearance-panel"
        popover="auto"
        aria-label="外观设置"
      >
        <strong>外观</strong>
        <div className="appearance-modes" role="group" aria-label="放映室主题">
          {modes.map(([value, name]) => (
            <button
              type="button"
              key={value}
              aria-pressed={theme === value}
              onClick={() => {
                setTheme(value)
                changeTheme(value)
              }}
            >
              {name}
            </button>
          ))}
        </div>
        {showScenes && (
          <>
            <p className="flex items-center justify-between">
              候场背景<span className="text-muted text-xs">仅自己可见</span>
            </p>
            <div
              className="scene-choices"
              role="group"
              aria-label="选择候场画面"
            >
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
          </>
        )}
      </div>
    </>
  )
}
