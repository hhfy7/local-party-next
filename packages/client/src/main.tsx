import '@/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { printVersionInfo } from '@/utils/version'
import { initializeTheme } from '@/components/ui/theme'

initializeTheme()
printVersionInfo()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
