export type ThemePreference = 'system' | 'light' | 'dark'
const KEY = 'lp_theme'
let activePreference: ThemePreference | undefined

export function getTheme(): ThemePreference {
  if (activePreference) return activePreference
  try {
    const value = localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

export function applyTheme(preference: ThemePreference) {
  const dark =
    preference === 'dark' ||
    (preference === 'system' &&
      matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
}

export function setTheme(preference: ThemePreference) {
  activePreference = preference
  try {
    localStorage.setItem(KEY, preference)
  } catch {
    /* preference remains active on this page */
  }
  applyTheme(preference)
}

export function initializeTheme() {
  applyTheme(getTheme())
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (getTheme() === 'system') applyTheme('system')
  })
}
