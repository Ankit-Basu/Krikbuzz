import { useEffect } from 'react'
import type { Ball } from '@shared/cricket'
import { api, ApiError, wsUrl, type ChatMessage, type InningsSummary, type LeaderRow, type OverResult, type Snapshot } from './api'
import { loadCachedSnapshot, saveSnapshot } from './offline'
import { useMatch } from './store'

type ServerMessage =
  | ({ type: 'ball'; replay?: boolean } & Ball)
  | { type: 'hello'; latestSeq: number; serverTime: number }
  | { type: 'replay_done'; lastSeq: number }
  | { type: 'commentary'; seq: number; text: string; source: 'ai' | 'template' }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'leaderboard'; leaderboard: LeaderRow[] }
  | ({ type: 'over_result' } & OverResult)
  | { type: 'innings_summary'; summary: InningsSummary }
  | { type: 'presence'; viewers: number }
  | { type: 'game_start'; game: number }
  | { type: 'sim_status'; paused: boolean; pausedUntil: number | null }
  | { type: 'pong'; t: number }

export const matchEvents = new EventTarget() // over_result etc. for components that react to events

// A phone can lose its network without the socket ever closing. With a ball every few seconds, this much silence
// (and no answer to a ping) means the line is dead.
const SILENT_MS = 12_000

/** An answer can arrive after the fan has moved on to another match. */
const isOpen = (matchId: string) => useMatch.getState().matchId === matchId

async function fetchSnapshot(matchId: string) {
  const snap = await api<Snapshot>(`/matches/${matchId}`)
  if (!isOpen(matchId)) return snap
  useMatch.getState().loadSnapshot(snap)
  saveSnapshot(matchId, snap)
  return snap
}

/**
 * Live connection for one match.
 * - first paint: REST snapshot (or the offline cache), then WS with ?since=<lastSeq>
 * - reconnect: exponential backoff + jitter, always resuming from the last seq we applied, so the
 *   server replays every missed ball in order before live ones (dedupe by seq makes it idempotent)
 * - a detected gap is backfilled over REST
 * - a line that has gone quiet is replaced, even if the browser still calls it open
 */
export function useMatchSocket(matchId: string) {
  useEffect(() => {
    const store = useMatch.getState()
    store.reset(matchId)
    let ws: WebSocket | null = null
    let retry = 0
    let timer: number | undefined
    let pauseTimer: number | undefined
    let heardAt = 0
    let disposed = false
    let backfilling = false

    const backfill = async () => {
      if (backfilling) return
      backfilling = true
      try {
        const from = useMatch.getState().lastSeq
        const { balls } = await api<{ balls: Ball[] }>(`/matches/${matchId}/balls?since=${from}`)
        if (balls.length && balls[0]!.seq > from + 1) {
          // the server pruned that old history (retention): jump to the current game's snapshot
          await fetchSnapshot(matchId)
          return
        }
        useMatch.getState().applyBalls(balls, { replay: true })
      } catch {
        /* the reconnect path will catch up */
      } finally {
        backfilling = false
      }
    }

    const loadExtras = () => {
      api<{ messages: ChatMessage[] }>(`/matches/${matchId}/chat`)
        .then((r) => isOpen(matchId) && useMatch.getState().addChat(r.messages, true))
        .catch(() => {})
      api<{ leaderboard: LeaderRow[] }>(`/matches/${matchId}/leaderboard`)
        .then((r) => isOpen(matchId) && useMatch.getState().setLeaderboard(r.leaderboard))
        .catch(() => {})
    }

    const onMessage = (ev: MessageEvent<string>) => {
      heardAt = Date.now()
      const msg = JSON.parse(ev.data) as ServerMessage
      const st = useMatch.getState()
      switch (msg.type) {
        case 'ball': {
          const { gap } = st.applyBalls([msg], { replay: !!msg.replay })
          if (!msg.replay) st.set({ latencyMs: Math.max(0, Date.now() - Date.parse(msg.ts)) })
          if (gap) void backfill()
          if (useMatch.getState().needsSnapshot) void fetchSnapshot(matchId).catch(() => {})
          if (msg.events.includes('OVER_END')) saveSnapshotFromStore(matchId)
          break
        }
        case 'hello':
          // the server's history is shorter than ours (database was reset): start clean
          if (msg.latestSeq < st.lastSeq) {
            st.reset(matchId)
            void fetchSnapshot(matchId).then(() => reconnect(0)).catch(() => reconnect())
            loadExtras()
          }
          break
        case 'replay_done':
          // caught up: whatever we started from, this is the live match now
          st.set({ fromCache: false })
          break
        case 'commentary':
          st.setCommentary(msg.seq, msg.text, msg.source)
          break
        case 'chat':
          st.addChat([msg.message])
          break
        case 'leaderboard':
          st.setLeaderboard(msg.leaderboard)
          break
        case 'over_result':
          st.addOverResult(msg)
          matchEvents.dispatchEvent(new CustomEvent('over_result', { detail: msg }))
          break
        case 'innings_summary':
          st.addSummary(msg.summary)
          break
        case 'presence':
          st.set({ viewers: msg.viewers })
          break
        case 'game_start':
          void fetchSnapshot(matchId).catch(() => {})
          break
        case 'sim_status':
          st.set({ simPaused: msg.paused })
          // a pause runs out by itself, and the server doesn't announce that
          window.clearTimeout(pauseTimer)
          if (msg.pausedUntil) pauseTimer = window.setTimeout(() => useMatch.getState().set({ simPaused: false }), Math.max(0, msg.pausedUntil - Date.now()))
          break
      }
    }

    const connect = () => {
      if (disposed) return
      const since = useMatch.getState().lastSeq
      useMatch.getState().set({ conn: retry === 0 ? 'connecting' : 'reconnecting' })
      const socket = (ws = new WebSocket(wsUrl(`/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`)))
      heardAt = Date.now()
      socket.onopen = () => {
        retry = 0
        useMatch.getState().set({ conn: 'live' })
      }
      socket.onmessage = onMessage
      socket.onclose = () => {
        ws = null
        useMatch.getState().set({ conn: navigator.onLine ? 'reconnecting' : 'offline' })
        reconnect()
      }
    }

    /** Lets go of the current socket. Its close event must not start another reconnect, or the two would chase each other. */
    const drop = () => {
      if (!ws) return
      ws.onopen = ws.onmessage = ws.onclose = null
      ws.close()
      ws = null
    }

    const reconnect = (delay?: number) => {
      window.clearTimeout(timer)
      const wait = delay ?? Math.min(15_000, 500 * 2 ** retry) * (0.6 + Math.random() * 0.8)
      retry++
      timer = window.setTimeout(() => {
        drop()
        connect()
      }, wait)
    }

    const watchdog = window.setInterval(() => {
      if (!ws || document.visibilityState !== 'visible') return
      const quiet = Date.now() - heardAt
      if (quiet > SILENT_MS) {
        useMatch.getState().set({ conn: navigator.onLine ? 'reconnecting' : 'offline' })
        reconnect(0)
      } else if (quiet > SILENT_MS / 3 && ws.readyState === WebSocket.OPEN) ws.send('{"type":"ping"}')
    }, 3000)

    const onOnline = () => reconnect(0)
    const onOffline = () => useMatch.getState().set({ conn: 'offline' })
    const onVisible = () => {
      if (document.visibilityState === 'visible' && (!ws || Date.now() - heardAt > SILENT_MS)) reconnect(0)
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisible)

    // boot: snapshot first (or cached scorecard when offline), then the socket
    void (async () => {
      try {
        await fetchSnapshot(matchId)
      } catch (e) {
        if (disposed) return
        if (e instanceof ApiError && e.status === 404) return useMatch.getState().set({ missing: true })
        const cached = loadCachedSnapshot(matchId)
        if (cached) useMatch.getState().loadSnapshot(cached, true)
        else useMatch.getState().set({ conn: 'offline' })
      }
      loadExtras()
      connect()
    })()

    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.clearTimeout(pauseTimer)
      window.clearInterval(watchdog)
      drop()
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [matchId])
}

function saveSnapshotFromStore(matchId: string) {
  const s = useMatch.getState()
  if (!s.game) return
  saveSnapshot(matchId, {
    match: { id: matchId, title: s.title, status: 'live' },
    game: s.game,
    balls: s.balls.map((b) => ({ ...b, commentary: s.commentary[b.seq]?.text ?? b.commentary })),
    latestSeq: s.lastSeq,
    window: { game: s.game.game, startedInnings: 1, startedOver: -1, next: null },
    summaries: s.summaries,
    viewers: s.viewers,
  })
}
