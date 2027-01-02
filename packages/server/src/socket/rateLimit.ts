// Keep independent sliding windows for server-wide addresses and in-room
// members. Entries are ordered by last use, so cleanup visits only stale keys.
export function rateLimit<Scope extends object>(
  defaultLimit: number,
  windowMs = 60_000,
) {
  const scopes = new WeakMap<Scope, Map<string, number[]>>()
  return (scope: Scope, key: string, limit = defaultLimit) => {
    const now = Date.now()
    let keys = scopes.get(scope)
    if (!keys) {
      keys = new Map()
      scopes.set(scope, keys)
    }
    for (const [id, times] of keys) {
      if (times.at(-1)! > now - windowMs) break
      keys.delete(id)
    }
    const recent = keys.get(key)?.filter(t => t > now - windowMs) ?? []
    if (recent.length >= limit)
      return recent[recent.length - limit]! + windowMs - now
    keys.delete(key)
    if (keys.size >= 4096) keys.delete(keys.keys().next().value!)
    recent.push(now)
    keys.set(key, recent)
    return 0
  }
}
