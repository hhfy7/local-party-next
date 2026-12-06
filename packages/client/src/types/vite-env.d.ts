/// <reference types="vite/client" />

declare const __BUILD_INFO__: {
  commitHash: string
  buildTime: string
  dirty: boolean
}
interface Window {
  getAppVersion: () => typeof __BUILD_INFO__
}
