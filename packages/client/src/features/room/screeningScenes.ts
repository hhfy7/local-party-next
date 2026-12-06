import coast from '@/assets/stills/afterglow.webp'
import dune from '@/assets/stills/dune.webp'
import mountains from '@/assets/stills/first-light.webp'

export const scenes = [
  { id: 'coast', name: '海岸', title: 'Afterglow', image: coast },
  { id: 'dune', name: '沙丘', title: 'Dune Study', image: dune },
  { id: 'mountains', name: '山林', title: 'First Light', image: mountains },
] as const

let selection = 0
export function getSceneIndex() {
  try {
    const saved = sessionStorage.getItem('lp_lobby_scene')
    const index = scenes.findIndex(scene => scene.id === saved)
    if (index !== -1) selection = index
  } catch {
    /* The choice still lasts for this page. */
  }
  return selection
}

export function selectScene(index: number) {
  selection = index
  try {
    sessionStorage.setItem('lp_lobby_scene', scenes[index].id)
  } catch {
    /* Storage is optional. */
  }
}
