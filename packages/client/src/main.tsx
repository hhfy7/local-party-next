import { startResumeCleanup } from '@/features/transfer/resumeStore'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { printVersionInfo } from '@/utils/version'
import '@/index.css'
import { initializeTheme } from '@/components/ui/theme'

startResumeCleanup()
initializeTheme()
printVersionInfo()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
