import { useRef, useState } from 'react'
import { scenes, getSceneIndex, selectScene } from './screeningScenes'

export function CinemaArtwork() {
  const [index, setIndex] = useState(getSceneIndex)
  const swipe = useRef<number | null>(null)
  const active = scenes[index]
  const choose = (next: number) => {
    selectScene(next)
    setIndex(next)
  }
  return (
    <figure className="scene-gallery" aria-label="候场画面">
      <div
        className="scene-window"
        onPointerDown={e => {
          if (e.isPrimary && e.button === 0) {
            swipe.current = e.clientX
            e.currentTarget.setPointerCapture(e.pointerId)
          }
        }}
        onPointerCancel={() => {
          swipe.current = null
        }}
        onPointerUp={e => {
          if (
            swipe.current !== null &&
            Math.abs(e.clientX - swipe.current) > 45
          ) {
            choose(
              (index + (e.clientX < swipe.current ? 1 : -1) + scenes.length) %
                scenes.length,
            )
          }
          swipe.current = null
        }}
      >
        <div
          className="scene-track"
          style={{ transform: `translateX(-${index * 100}%)` }}
        >
          {scenes.map(scene => (
            <img
              key={scene.id}
              src={scene.image}
              alt=""
              width="1024"
              height="512"
              draggable={false}
            />
          ))}
        </div>
        <div className="scene-caption" key={active.id}>
          <span>{active.name}</span>
          <strong lang="en">{active.title}</strong>
        </div>
      </div>
      <figcaption className="scene-nav">
        <div className="scene-index">
          <b>{String(index + 1).padStart(2, '0')}</b> /{' '}
          {String(scenes.length).padStart(2, '0')}
        </div>
        <span className="scene-label">候场画面</span>
        <div role="group" aria-label="选择候场画面" className="scene-choices">
          {scenes.map((scene, i) => (
            <button
              key={scene.id}
              type="button"
              title={scene.name}
              aria-label={`选择${scene.name}候场画面`}
              aria-pressed={index === i}
              onClick={() => choose(i)}
            >
              <img src={scene.image} alt="" width="54" height="32" />
            </button>
          ))}
        </div>
      </figcaption>
    </figure>
  )
}
