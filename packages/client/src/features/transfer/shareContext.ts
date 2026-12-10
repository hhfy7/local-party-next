import { createContext } from 'react'
import type { useP2PManager } from './useP2PManager'

export const ShareContext = createContext<{
  p2p: ReturnType<typeof useP2PManager>
  matchesVideo: boolean
  retry: (peerId: string) => void
  showMessage: (id: string) => void
} | null>(null)
