import type { Snapshot } from './api'

/** Last known scorecard per match, so the PWA can show it with no network. */
const key = (matchId: string) => `kb-snapshot:${matchId}`

export function saveSnapshot(matchId: string, snap: Snapshot) {
  const write = () => {
    try {
      localStorage.setItem(key(matchId), JSON.stringify({ savedAt: Date.now(), snap }))
    } catch {
      /* quota exceeded: the service worker cache still has the last API response */
    }
  }
  // a full card is a big write, so do it when the browser has nothing better to do (Safari has no idle callback)
  if ('requestIdleCallback' in window) window.requestIdleCallback(write, { timeout: 2000 })
  else setTimeout(write, 200)
}

export function loadCachedSnapshot(matchId: string): Snapshot | null {
  try {
    const raw = localStorage.getItem(key(matchId))
    return raw ? (JSON.parse(raw) as { snap: Snapshot }).snap : null
  } catch {
    return null
  }
}

export function cachedAt(matchId: string): number | null {
  try {
    const raw = localStorage.getItem(key(matchId))
    return raw ? (JSON.parse(raw) as { savedAt: number }).savedAt : null
  } catch {
    return null
  }
}
