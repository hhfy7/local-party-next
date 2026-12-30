import { useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Brand } from '@/components/ui/CinemaUI'
import { ThemeSwitch } from '@/components/ui/ThemeSwitch'
import { observeEclipse } from '@/components/ui/eclipse'
import { useTheme, setTheme } from '@/components/ui/theme'
import { ScreeningArt } from '@/features/room/ScreeningArt'
import { useSceneMotion } from '@/features/room/sceneMotion'
import { mountWings } from './wings'
import '@/index.css'
import '@/features/room/entry.css'
import './study.css'

function Study() {
  const [wings, choose] = useState(true)
  const scene = useRef(null)
  const timeline = useRef(null)
  const label = useRef(null)
  const moving = useSceneMotion()
  const dark = useTheme(s => s.dark)
  const [night, showNight] = useState(false)

  useLayoutEffect(() => {
    if (!moving) {
      window.sky.settle(dark)
      return
    }
    const slider = timeline.current
    function display(p, _, active) {
      const v = Math.round(p * 100)
      slider.value = String(v)
      label.current.value = v + '%'
      showNight(p === 1 && !active)
    }
    display(window.sky.position, 0, false)
    return observeEclipse(display)
  }, [moving, dark])

  useLayoutEffect(() => {
    if (wings && moving) return mountWings(scene.current)
  }, [wings, moving])

  function select(p) {
    if (p > 0 && p < 1) window.sky.drag(p)
    else if (Boolean(p) === dark) window.sky.settle(dark)
    else setTheme(p ? 'dark' : 'light')
  }

  return (
    <main className="cinema-home">
      <header className="cinema-topbar">
        <Brand />
        <nav aria-label="对比版本">
          <button aria-pressed={!wings} onClick={() => choose(false)}>
            原版
          </button>
          <button aria-pressed={wings} onClick={() => choose(true)}>
            星鸥
          </button>
        </nav>
        <ThemeSwitch />
      </header>
      <section ref={scene} className="entry-art">
        <ScreeningArt entry />
        <div className="entry-title">
          <h1>
            和朋友一起看<span>。</span>
          </h1>
          <p>
            {!moving
              ? '已关闭动效，日月开关仍可切换。'
              : night && wings
                ? '轻点夜空，看星星再一次展翅。'
                : '点按右上角的日月，或拖动下方时间轴。'}
          </p>
        </div>
      </section>
      {moving && (
        <footer>
          <button onClick={() => select(0)}>日场</button>
          <div className="track">
            <input
              type="range"
              min="0"
              max="100"
              aria-label="日夜进度"
              ref={timeline}
              onInput={e => {
                const p = +e.currentTarget.value / 100
                window.sky.drag(p)
                if (p === 0 || p === 1) select(p)
              }}
            />
          </div>
          <button onClick={() => select(1)}>夜场</button>
          <output ref={label} aria-live="off" />
          <div className="marks">
            <button onClick={() => select(0.5)}>暮色 · 50%</button>
            <button onClick={() => select(0.76)}>入夜 · 76%</button>
          </div>
        </footer>
      )}
    </main>
  )
}

createRoot(document.getElementById('root')).render(<Study />)
