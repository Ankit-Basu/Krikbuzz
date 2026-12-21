import { create } from 'zustand'
import type { Ball, BallEvent } from '@shared/cricket'
import type { ChatMessage, GameInfo, InningsSummary, LeaderRow, OverResult, Snapshot } from './api'

export type ConnStatus = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'offline'

export interface Highlight {
  id: number
  kind: Extract<BallEvent, 'FOUR' | 'SIX' | 'WICKET' | 'FIFTY' | 'HUNDRED' | 'INNINGS_END' | 'MATCH_END'>
  ball: Ball
}

interface MatchState {
  matchId: string | null
  title: string
  game: GameInfo | null
  balls: Ball[] // current game, ascending seq
  lastSeq: number
  commentary: Record<number, { text: string; source: 'ai' | 'template' }>
  chat: ChatMessage[]
  leaderboard: LeaderRow[]
  overResults: OverResult[]
  summaries: InningsSummary[]
  viewers: number
  conn: ConnStatus
  latencyMs: number | null
  highlight: Highlight | null
  fromCache: boolean
  needsSnapshot: boolean
  simPaused: boolean

  reset(matchId: string): void
  loadSnapshot(s: Snapshot, fromCache?: boolean): void
  applyBalls(balls: Ball[], opts: { replay: boolean }): { gap: boolean }
  setCommentary(seq: number, text: string, source: 'ai' | 'template'): void
  addChat(msgs: ChatMessage[], replace?: boolean): void
  setLeaderboard(rows: LeaderRow[]): void
  addOverResult(r: OverResult): void
  addSummary(s: InningsSummary): void
  set(p: Partial<MatchState>): void
}

const HIGHLIGHT_ORDER: Highlight['kind'][] = ['MATCH_END', 'INNINGS_END', 'WICKET', 'HUNDRED', 'FIFTY', 'SIX', 'FOUR']
let highlightId = 0

export const useMatch = create<MatchState>()((set, get) => ({
  matchId: null,
  title: '',
  game: null,
  balls: [],
  lastSeq: 0,
  commentary: {},
  chat: [],
  leaderboard: [],
  overResults: [],
  summaries: [],
  viewers: 0,
  conn: 'idle',
  latencyMs: null,
  highlight: null,
  fromCache: false,
  needsSnapshot: false,
  simPaused: false,

  reset: (matchId) =>
    set({
      matchId,
      title: '',
      game: null,
      balls: [],
      lastSeq: 0,
      commentary: {},
      chat: [],
      leaderboard: [],
      overResults: [],
      summaries: [],
      viewers: 0,
      conn: 'idle',
      highlight: null,
      fromCache: false,
      needsSnapshot: false,
    }),

  loadSnapshot: (s, fromCache = false) => {
    const commentary: MatchState['commentary'] = {}
    for (const b of s.balls) if (b.commentary) commentary[b.seq] = { text: b.commentary, source: b.commentarySource ?? 'template' }
    set({
      title: s.match.title,
      game: s.game,
      balls: s.balls,
      lastSeq: Math.max(s.latestSeq, s.balls.at(-1)?.seq ?? 0),
      commentary,
      summaries: s.summaries,
      viewers: s.viewers,
      fromCache,
      needsSnapshot: false,
    })
  },

  /**
   * Idempotent ball application: anything at or below lastSeq is a duplicate and ignored,
   * a jump (seq > lastSeq + 1) is reported as a gap so the caller can backfill over REST.
   */
  applyBalls: (incoming, { replay }) => {
    const st = get()
    let { lastSeq, balls, game } = st
    const commentary = { ...st.commentary }
    let gap = false
    let needsSnapshot = st.needsSnapshot
    let highlight: Highlight | null = null
    const fresh: Ball[] = []
    for (const b of incoming) {
      if (b.seq <= lastSeq) continue
      if (lastSeq > 0 && b.seq !== lastSeq + 1) {
        // never skip ahead: stop here and let the caller backfill from lastSeq
        gap = true
        break
      }
      lastSeq = b.seq
      if (game && b.game !== game.game) {
        // a new game in the forever-looping demo: start a fresh card and fetch team sheets
        if (b.game > game.game) {
          balls = []
          needsSnapshot = true
          game = { ...game, game: b.game, status: 'live', result: null }
        } else continue
      }
      fresh.push(b)
      if (b.commentary) commentary[b.seq] = { text: b.commentary, source: b.commentarySource ?? 'template' }
      if (!replay) {
        const kind = HIGHLIGHT_ORDER.find((k) => b.events.includes(k))
        if (kind) highlight = { id: ++highlightId, kind, ball: b }
      }
    }
    if (!fresh.length && lastSeq === st.lastSeq) return { gap }
    const merged = balls.concat(fresh)
    set({
      balls: merged,
      lastSeq,
      commentary,
      needsSnapshot,
      game: game && fresh.at(-1)?.result ? { ...game, result: fresh.at(-1)!.result, status: 'complete' } : game,
      ...(highlight ? { highlight } : {}),
    })
    return { gap }
  },

  setCommentary: (seq, text, source) => set((s) => ({ commentary: { ...s.commentary, [seq]: { text, source } } })),
  addChat: (msgs, replace) =>
    set((s) => {
      const base = replace ? [] : s.chat
      const seen = new Set(base.map((m) => m.id))
      return { chat: [...base, ...msgs.filter((m) => !seen.has(m.id))].slice(-150) }
    }),
  setLeaderboard: (rows) => set({ leaderboard: rows }),
  addOverResult: (r) => set((s) => ({ overResults: [...s.overResults.filter((x) => !(x.game === r.game && x.innings === r.innings && x.over === r.over)), r].slice(-40) })),
  addSummary: (sum) => set((s) => ({ summaries: [sum, ...s.summaries.filter((x) => !(x.game === sum.game && x.innings === sum.innings))] })),
  set: (p) => set(p),
}))

// ---------------------------------------------------------------- derived selectors
export function currentBall(balls: Ball[]): Ball | null {
  return balls.at(-1) ?? null
}

/** The over fans should predict now (0-based index), mirroring the server's lock rule. */
export function nextPredictable(balls: Ball[]): { innings: number; over: number; ballsToLock: number } | null {
  const last = balls.at(-1)
  if (!last) return { innings: 1, over: 0, ballsToLock: 0 }
  if (last.events.includes('MATCH_END')) return null
  if (last.events.includes('INNINGS_END')) return { innings: 2, over: 0, ballsToLock: 0 }
  const overDone = last.events.includes('OVER_END')
  const legalInOver = overDone ? 6 : balls.filter((b) => b.innings === last.innings && b.over === last.over && b.isLegal).length
  const ballsToLock = 6 - legalInOver // legal balls left before the next over starts
  if (last.over + 1 < 20) return { innings: last.innings, over: last.over + 1, ballsToLock }
  // last over of the innings is on: the first over of the chase is next
  return last.innings === 1 ? { innings: 2, over: 0, ballsToLock } : null
}
