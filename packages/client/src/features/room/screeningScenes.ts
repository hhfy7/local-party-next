import { useDarkTheme } from '@/components/ui/theme'
import day from '@/assets/stills/day.webp'
export { default as twilight } from '@/assets/stills/dusk.webp'
import night from '@/assets/stills/night.webp'

export const dayScene = { id: 'day', image: day } as const
export const nightScene = { id: 'night', image: night } as const
export type Scene = typeof dayScene | typeof nightScene

export function useScreeningScene() {
  return useDarkTheme() ? nightScene : dayScene
}
