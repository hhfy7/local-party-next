import { create } from 'zustand'

type ThemePreference = 'system' | 'light' | 'dark'
const KEY = 'lp_theme'
export const useTheme = create<{ preference: ThemePreference; dark: boolean }>(
  () => ({
    preference: 'system',
    dark: false,
  }),
)

export function useDarkTheme() {
  return useTheme(s => s.dark)
}

function savedTheme(): ThemePreference {
  try {
    const value = localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

function applyTheme(preference: ThemePreference) {
  const dark =
    preference === 'dark' ||
    (preference === 'system' &&
      matchMedia('(prefers-color-scheme: dark)').matches)
  useTheme.setState({ preference, dark })
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
}

export function setTheme(preference: ThemePreference) {
  try {
    localStorage.setItem(KEY, preference)
  } catch {
    /* preference remains active on this page */
  }
  applyTheme(preference)
}

export function initializeTheme() {
  applyTheme(savedTheme())
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (useTheme.getState().preference === 'system') applyTheme('system')
  })
}
