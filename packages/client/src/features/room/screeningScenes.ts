import { create } from 'zustand'
import { useDarkTheme } from '@/components/ui/theme'
import day from '@/assets/stills/day.webp'
import night from '@/assets/stills/night.webp'
import coast from '@/assets/stills/afterglow.webp'
import dune from '@/assets/stills/dune.webp'
import mountains from '@/assets/stills/first-light.webp'

export const scenes = [
  { id: 'day', name: '晴海', image: day },
  { id: 'night', name: '星蚀', image: night },
  { id: 'coast', name: '海岸', image: coast },
  { id: 'dune', name: '沙丘', image: dune },
  { id: 'mountains', name: '山林', image: mountains },
] as const

export type Scene = (typeof scenes)[number]
const key = 'lp_lobby_scene'
function initialScene() {
  try {
    const saved = sessionStorage.getItem(key)
    return scenes.find(scene => scene.id === saved) ?? null
  } catch {
    return null
  }
}

export const useScene = create<{
  scene: Scene | null
  paused: boolean
  toggleMotion: () => void
  select: (scene: Scene | null) => void
}>(set => ({
  scene: initialScene(),
  paused: false,
  toggleMotion: () => set(state => ({ paused: !state.paused })),
  select: scene => {
    set({ scene })
    try {
      if (scene) sessionStorage.setItem(key, scene.id)
      else sessionStorage.removeItem(key)
    } catch {
      // The current tab still has the in-memory selection.
    }
  },
}))

export function useScreeningScene() {
  const selected = useScene(s => s.scene)
  const dark = useDarkTheme()
  return selected ?? scenes[dark ? 1 : 0]
}
