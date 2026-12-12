import { create } from 'zustand'
import coast from '@/assets/stills/afterglow.webp'
import dune from '@/assets/stills/dune.webp'
import mountains from '@/assets/stills/first-light.webp'

export const scenes = [
  { id: 'coast', name: '海岸', image: coast },
  { id: 'dune', name: '沙丘', image: dune },
  { id: 'mountains', name: '山林', image: mountains },
] as const

type Scene = (typeof scenes)[number]
const key = 'lp_lobby_scene'
function initialScene() {
  try {
    const saved = sessionStorage.getItem(key)
    return scenes.find(scene => scene.id === saved) ?? scenes[2]
  } catch {
    return scenes[2]
  }
}

export const useScene = create<{
  scene: Scene
  select: (scene: Scene) => void
}>(set => ({
  scene: initialScene(),
  select: scene => {
    set({ scene })
    try {
      sessionStorage.setItem(key, scene.id)
    } catch {
      // The current tab still has the in-memory selection.
    }
  },
}))
