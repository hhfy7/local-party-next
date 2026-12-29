import { useLayoutEffect, useRef, useState } from 'react'
import { observeEclipse } from '@/components/ui/eclipse'
import type { Scene } from './screeningScenes'

export function useSkyTransition(enabled: boolean, scene: Scene, shown: Scene) {
  const previous = useRef<HTMLImageElement>(null)
  const glow = useRef<HTMLDivElement>(null)
  const [blending, setBlending] = useState(false)
  const state = useRef({ position: 0, active: false, ready: true })
  if (!enabled && blending) setBlending(false)

  // 松手后两幅图的上下顺序会交换。按同一个遮挡率计算互补透明度。
  function paint() {
    const layer = previous.current
    const { position, active, ready } = state.current
    if (!layer || !active) return
    if (!ready) {
      layer.style.opacity = '1'
      return
    }
    const night = position * position * (3 - 2 * position)
    layer.style.opacity = String(
      layer.dataset.scene === 'night' ? night : 1 - night,
    )
  }

  useLayoutEffect(() => {
    if (!enabled) {
      state.current.active = false
      return
    }
    const light = glow.current!
    const home = light.closest<HTMLElement>('.cinema-home')
    let lastFlash = 0
    const unsubscribe = observeEclipse((position, flash, active) => {
      const current = state.current
      // 余下的星轨只在开关里播放，画面静止后不再写样式。
      if (
        position === current.position &&
        active === current.active &&
        flash === lastFlash
      )
        return
      lastFlash = flash
      if (active !== current.active) {
        current.active = active
        setBlending(active)
      }
      if (home) {
        // 在中点一起换文字和底色，拖动只预览，不提前保存主题。
        const palette = position >= 0.5 ? 'dark' : 'light'
        if (active && home.dataset.skyTheme !== palette)
          home.dataset.skyTheme = palette
        if (!active) delete home.dataset.skyTheme
      }
      if (current.position !== position) {
        current.position = position
        paint()
      }
      const dawn = 4 * position * (1 - position)
      light.style.setProperty(
        '--strength',
        String(Math.min(1, flash + dawn * 0.72)),
      )
      light.style.setProperty('--arc', position * 60 - 41 + 'deg')
      light.style.setProperty('--flash', String(flash))
    })
    return () => {
      unsubscribe()
      if (home) delete home.dataset.skyTheme
    }
  }, [enabled])

  useLayoutEffect(() => {
    state.current.ready = scene === shown
    paint()
  }, [blending, scene, shown])

  return { previous, glow, blending: enabled && blending }
}
