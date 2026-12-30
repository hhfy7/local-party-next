import { useRef, useState, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { Brand, Button } from '@/components/ui/CinemaUI'
import { ThemeSwitch } from '@/components/ui/ThemeSwitch'
import { observeEclipse } from '@/components/ui/eclipse'
import { useTheme } from '@/components/ui/theme'
import { useSceneMotion, ArrivalContext } from '@/features/room/sceneMotion'
import { Gull, GullSeat } from '@/features/room/GullSeat'
import { Seascape } from '@/features/room/ScreeningArt'
import day from '@/assets/stills/day.webp'
import { illuminate, ramp } from './light'
import '@/index.css'
import '@/features/room/entry.css'
import './study.css'

const find = sel => document.querySelector(sel)
// Twilight crosses the text polarity once. Keep labels near black or white
// in the middle; never tween ink through the same grey as its own background.
function palette(node, p) {
  const t = ramp(0.1, 0.9, p),
    k = t < 0.5 ? 0 : 1
  const ink = ramp(0.025, 0.41, k ? 1 - t : t)
  const rgb = (a, b, f) =>
    'rgb(' + a.map((v, i) => Math.round(v + (b[i] - v) * f)).join(' ') + ')'
  const handle = (name, a, b) =>
    node.style.setProperty('--' + name, rgb(a, b, 2 * t - k))
  const center = [110, 118, 131]
  handle('page', k ? center : [245, 249, 255], k ? [16, 25, 41] : center)
  handle('panel', k ? center : [255, 255, 255], k ? [25, 37, 59] : center)
  const bold = k ? [255, 255, 255] : [0, 0, 0]
  node.style.setProperty(
    '--body',
    rgb(k ? [244, 247, 252] : [21, 43, 69], bold, ink),
  )
  node.style.setProperty(
    '--muted',
    rgb(k ? [185, 198, 220] : [82, 102, 129], bold, ink),
  )
}
const views = ['首页', '候场', '纯景']
function settle(dark) {
  window.frozen = false
  if (useTheme.getState().dark === dark) window.sky.settle(dark)
  else useTheme.setState({ dark })
}
function Study() {
  const [view, choose] = useState(0),
    [friend, invite] = useState(false)
  const [loaded, ready] = useState(false)
  const moving = useSceneMotion()
  const idle = useRef(null)
  function wake() {
    const art = find('.screening-art')
    art.removeAttribute('data-resting')
    clearTimeout(idle.current)
    idle.current = setTimeout(() => art.setAttribute('data-resting', ''), 16000)
  }
  useLayoutEffect(() => {
    const img = find('.lobby-still')
    async function setup() {
      const start = performance.now()
      if (window.passes) {
        await Promise.all(
          ['#evening', '#midnight', '#sea'].map(async (id, i) => {
            const layer = new Image()
            layer.src = window.passes[i]
            await layer.decode()
            find(id).getContext('2d').drawImage(layer, 0, 0)
          }),
        )
      } else illuminate(img, find('#evening'), find('#midnight'), find('#sea'))
      document.body.dataset.prepare = String(
        Math.round(performance.now() - start),
      )
      ready(true)
    }
    if (img.naturalWidth) setup()
    else img.onload = setup
  }, [])
  useLayoutEffect(() => {
    const home = find('main'),
      art = find('.screening-art')
    const [dusk, night, sea, flock, glare, beam, waves, lamp, meteor] = [
      '#evening',
      '#midnight',
      '#sea',
      '.sky-lead',
      '.flare',
      '.beacon span',
      '.wave-light',
      '.lantern',
      '.sky-meteor',
    ].map(find)
    const scrub = find('#time')
    let prev = -1
    function paint(p, flash = 0) {
      if (!moving) p = Number(useTheme.getState().dark)
      glare.style.opacity = String(flash * 0.78)
      if (p === prev) return
      prev = p
      if (moving) wake()
      home.dataset.skyTheme = p >= 0.5 ? 'dark' : 'light'
      palette(home, p)
      find('.comet').style.opacity = ramp(0.71, 0.97, p)
      find('.comet').style.display = p > 0.68 && moving ? 'block' : 'none'
      art.dataset.position = String(p)
      scrub.value = String(Math.round(1000 * p))
      scrub.setAttribute('aria-valuetext', Math.round(p * 100) + '%')
      dusk.style.opacity = ramp(0.015, 0.5, p)
      night.style.opacity = ramp(0.43, 0.99, p)
      sea.style.opacity = ramp(0.62, 0.985, p)
      flock.style.opacity = 1 - ramp(0.31, 0.74, p)
      lamp.style.opacity = ramp(0.27, 0.79, p)
      beam.style.opacity = 0.45 - 0.21 * ramp(0.2, 0.92, p)
      waves.style.opacity = 1 - 0.9 * ramp(0.22, 0.94, p)
      meteor.style.opacity = 1 - ramp(0.01, 0.46, p)
      find('.boat').style.opacity = ramp(0.55, 0.87, p)
    }
    paint(Number(useTheme.getState().dark))
    const sub = observeEclipse(paint)
    if (!moving) {
      window.frozen = false
      window.sky?.settle(useTheme.getState().dark)
    }
    const off = useTheme.subscribe(({ dark }) => {
      if (!moving) paint(Number(dark))
    })
    return () => {
      clearTimeout(idle.current)
      sub()
      off()
    }
  }, [moving])
  function steer(e) {
    if (!moving) return
    wake()
    const box = e.currentTarget.getBoundingClientRect(),
      lamp = find('.beacon').getBoundingClientRect()
    const x = Math.min(0.82, Math.max(0.12, (e.clientX - box.left) / box.width))
    const y = Math.min(0.57, Math.max(0.16, (e.clientY - box.top) / box.height))
    const bird = find('.sky-lead'),
      beam = find('.beacon span')
    bird.style.transform = 'translate(' + x * 100 + 'cqw,' + y * 100 + 'cqh)'
    const h = lamp.left + lamp.width / 2 - box.left - x * box.width,
      v = lamp.top + lamp.height / 2 - box.top - y * box.height
    beam.style.rotate =
      Math.max(-0.37, Math.min(0.44, Math.atan2(v, Math.max(95, h)))) + 'rad'
    clearTimeout(beam.timer)
    beam.timer = setTimeout(() => {
      bird.style.transform = ''
      beam.style.rotate = ''
    }, 1300)
  }
  return (
    <main className="cinema-home" data-view={view}>
      <header className="cinema-topbar">
        <Brand />
        <nav>
          {views.map((v, i) => (
            <button
              key={i}
              aria-pressed={view === i}
              onClick={() => {
                choose(i)
                wake()
              }}
            >
              {v}
            </button>
          ))}
        </nav>
        <div inert={!loaded}>
          <ThemeSwitch />
        </div>
      </header>
      <div className="home-split">
        <section
          className={view === 1 ? 'empty-cinema' : 'entry-art'}
          onPointerMove={steer}
        >
          <div
            className="screening-art"
            data-scene="day"
            data-motion={moving}
            aria-hidden="true"
          >
            <div className="scene-plane">
              <img className="lobby-still" src={day} alt="" />
              <canvas id="evening" width={1200} height={800} />
              <canvas id="midnight" width={1200} height={800} />
              <canvas id="sea" width={1200} height={800} />
              <Seascape />
              <div className="comet">
                <span className="night-meteor" />
              </div>
              <div className="lantern">
                <i />
              </div>
              <div className="flare" />
              <div className="boat">{friend && view === 1 && <i />}</div>
            </div>
            <div className="sky-lead">
              <div className="sky-flock">
                <div className="sky-sprite">
                  <Gull />
                </div>
                <ArrivalContext.Provider
                  value={{
                    count: Number(friend && view === 1),
                    arrivals: friend ? [1] : [],
                  }}
                >
                  <GullSeat seat={1} moving={moving} wake={wake} />
                </ArrivalContext.Provider>
              </div>
            </div>
          </div>
          {view === 0 && (
            <div className="entry-title" inert>
              <h1>
                和朋友一起看<span>。</span>
              </h1>
              <div className="entry-paste">
                <span>把本地影片拖到这里，或</span>
                <button className="min-h-11 font-semibold underline underline-offset-4">
                  粘贴链接
                </button>
                <kbd className="font-sans text-sm">⌘ / Ctrl + V</kbd>
              </div>
              <p className="entry-description">可以先建房，再选片。</p>
            </div>
          )}
          {view === 1 && (
            <div className="lobby-content" data-file="false" inert>
              <h2 className="lobby-question" data-shift="">
                今晚<span>{friend ? '一起' : ''}</span>
                <span>看什么？</span>
              </h2>
              <div className="source-choices mt-6 flex gap-3">
                <Button>粘贴选片</Button>
                <Button>打开本地视频</Button>
              </div>
            </div>
          )}
        </section>
        {view === 0 && (
          <section className="home-content" inert>
            <div className="home-form">
              <div className="entry-tabs">
                <button aria-pressed="true">创建房间</button>
                <button>加入房间</button>
              </div>
              <label>
                你的昵称
                <input
                  readOnly
                  className="cinema-field"
                  placeholder="输入昵称，让朋友认出你"
                />
              </label>
              <Button className="entry-mobile-paste">粘贴链接</Button>
              <button className="entry-more">
                〉 房间名和密码 <small>可选</small>
              </button>
              <Button variant="primary" disabled>
                创建并进入　→
              </Button>
              <button className="text-muted text-sm">
                ⓘ　入房后会自动上报什么？
              </button>
            </div>
          </section>
        )}
      </div>
      <footer>
        <strong>晴海入夜</strong>
        <div className="scrub">
          <button onClick={() => settle(false)} disabled={!loaded}>
            日场
          </button>
          <input
            type="range"
            id="time"
            aria-label="停在任意时刻"
            min="0"
            max="1000"
            step="1"
            defaultValue="0"
            disabled={!loaded || !moving}
            onInput={e => {
              window.frozen = true
              window.sky.drag(+e.currentTarget.value / 1000)
            }}
          />
          <button onClick={() => settle(true)} disabled={!loaded}>
            夜场
          </button>
        </div>
        {view === 1 ? (
          <button
            className="guest"
            onClick={() => {
              invite(!friend)
              wake()
            }}
          >
            {friend ? '朋友离开' : '朋友加入'}
          </button>
        ) : (
          <small>
            {loaded
              ? moving
                ? '点按日月切换，拖动进度可停帧'
                : '已开启减少动效'
              : '准备光影中…'}
          </small>
        )}
      </footer>
    </main>
  )
}
createRoot(find('#root')).render(<Study />)
