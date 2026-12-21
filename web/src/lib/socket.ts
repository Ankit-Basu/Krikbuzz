import { useEffect } from 'react'
import type { Ball } from '@shared/cricket'
import { api, wsUrl, type ChatMessage, type InningsSummary, type LeaderRow, type OverResult, type Snapshot } from './api'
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
  | { type: 'sim_status'; paused: boolean }
  | { type: 'pong'; t: number }

export const matchEvents = new EventTarget() // over_result etc. for components that react to events

async function fetchSnapshot(matchId: string) {
  const snap = await api<Snapshot>(`/matches/${matchId}`)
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
 */
export function useMatchSocket(matchId: string) {
  useEffect(() => {
    const store = useMatch.getState()
    store.reset(matchId)
    let ws: WebSocket | null = null
    let retry = 0
    let timer: number | undefined
    let ping: number | undefined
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

    const onMessage = (ev: MessageEvent<string>) => {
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
            void fetchSnapshot(matchId).then(() => reconnect(0))
          }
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
          break
      }
    }

    const connect = () => {
      if (disposed) return
      const since = useMatch.getState().lastSeq
      useMatch.getState().set({ conn: retry === 0 ? 'connecting' : 'reconnecting' })
      ws = new WebSocket(wsUrl(`/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`))
      ws.onopen = () => {
        retry = 0
        useMatch.getState().set({ conn: 'live' })
        ping = window.setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), 20_000)
      }
      ws.onmessage = onMessage
      ws.onclose = () => {
        window.clearInterval(ping)
        if (disposed) return
        useMatch.getState().set({ conn: navigator.onLine ? 'reconnecting' : 'offline' })
        reconnect()
      }
      ws.onerror = () => ws?.close()
    }

    const reconnect = (delay?: number) => {
      window.clearTimeout(timer)
      const wait = delay ?? Math.min(15_000, 500 * 2 ** retry) * (0.6 + Math.random() * 0.8)
      retry++
      timer = window.setTimeout(() => {
        if (ws && ws.readyState <= WebSocket.OPEN) ws.close()
        connect()
      }, wait)
    }

    const onOnline = () => reconnect(0)
    const onOffline = () => useMatch.getState().set({ conn: 'offline' })
    const onVisible = () => {
      if (document.visibilityState === 'visible' && (!ws || ws.readyState === WebSocket.CLOSED)) reconnect(0)
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisible)

    // boot: snapshot first (or cached scorecard when offline), then the socket
    void (async () => {
      try {
        await fetchSnapshot(matchId)
      } catch {
        const cached = loadCachedSnapshot(matchId)
        if (cached) useMatch.getState().loadSnapshot(cached, true)
        else useMatch.getState().set({ conn: 'offline' })
      }
      api<{ messages: ChatMessage[] }>(`/matches/${matchId}/chat`)
        .then((r) => useMatch.getState().addChat(r.messages, true))
        .catch(() => {})
      api<{ leaderboard: LeaderRow[] }>(`/matches/${matchId}/leaderboard`)
        .then((r) => useMatch.getState().setLeaderboard(r.leaderboard))
        .catch(() => {})
      connect()
    })()

    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.clearInterval(ping)
      ws?.close()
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
