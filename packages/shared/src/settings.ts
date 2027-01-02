export const defaultSettings = {
  hostRecoverySeconds: 60,
  emptyRoomMinutes: 5,
  inviteMinutes: 3,
  createsPerMinute: 5,
  joinsPerMinute: 30,
  failuresPerMinute: 5,
  cooldownSeconds: 60,
  banIpMinutes: 5,
  banNameMinutes: 5,
}

export type Settings = typeof defaultSettings
export type SettingKey = keyof Settings
export interface SettingsSnapshot {
  revision: number
  values: Settings
}

export const settingRanges: Record<SettingKey, [number, number]> = {
  hostRecoverySeconds: [1, 3600],
  emptyRoomMinutes: [1, 1440],
  inviteMinutes: [1, 1440],
  createsPerMinute: [1, 600],
  joinsPerMinute: [1, 600],
  failuresPerMinute: [1, 100],
  cooldownSeconds: [1, 3600],
  banIpMinutes: [0, 1440],
  banNameMinutes: [0, 1440],
}

export function validSettings(input: unknown): input is Settings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false
  const entries = Object.entries(settingRanges)
  if (Object.keys(input).length !== entries.length) return false
  const values = input as Settings
  return (
    entries.every(([key, [min, max]]) => {
      const n = values[key as SettingKey]
      return Number.isSafeInteger(n) && n >= min && n <= max
    }) && values.hostRecoverySeconds <= values.emptyRoomMinutes * 60
  )
}
