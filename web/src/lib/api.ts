import type { Ball, Bucket, Team } from '@shared/cricket'
import { useAuth } from './auth'

/**
 * Empty = same origin (the Render service serves the web app itself). Set VITE_API_ORIGIN when the
 * web app is hosted elsewhere (e.g. Vercel) and the API + WebSocket stay on Render.
 */
export const API_ORIGIN = String(import.meta.env.VITE_API_ORIGIN ?? '').replace(/\/$/, '')

export function wsUrl(path: string) {
  const base = API_ORIGIN ? new URL(API_ORIGIN) : new URL(location.href)
  return `${base.protocol === 'https:' ? 'wss' : 'ws'}://${base.host}${path}`
}

export class ApiError extends Error {
  status: number
  code: string
  data: Record<string, unknown>
  constructor(status: number, code: string, message: string, data: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.code = code
    this.data = data
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const token = useAuth.getState().token
  let res: Response
  try {
    res = await fetch(`${API_ORIGIN}/api${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: init.signal,
    })
  } catch {
    throw new ApiError(0, 'NETWORK', navigator.onLine ? 'Could not reach the server. Retrying might help.' : 'You are offline.')
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    if (res.status === 401 && token && data.code === 'UNAUTHORIZED') useAuth.getState().logout()
    throw new ApiError(res.status, String(data.code ?? 'ERROR'), String(data.error ?? `Request failed (${res.status})`), data)
  }
  return data as T
}

// ---------------------------------------------------------------- response types
export interface User {
  id: string
  email: string
  name: string
  role: 'fan' | 'admin'
}

export interface GameInfo {
  game: number
  venue: string
  status: 'live' | 'complete'
  result: string | null
  team1: Team
  team2: Team
}

export interface PredictionWindow {
  game: number
  startedInnings: number
  startedOver: number
  next: { innings: number; over: number } | null
}

export interface InningsSummary {
  matchId: string
  game: number
  innings: number
  headline: string
  summary: string
  highlights: { title: string; detail: string }[]
  source: 'ai' | 'template'
}

export interface Snapshot {
  match: { id: string; title: string; status: string }
  game: GameInfo | null
  balls: Ball[]
  latestSeq: number
  window: PredictionWindow
  summaries: InningsSummary[]
  viewers: number
}

export interface MatchListItem {
  id: string
  title: string
  status: string
  game: number | null
  venue: string | null
  result: string | null
  teams: { code: string; name: string; color: string }[]
  latestSeq: number
  live: { innings: number; battingTeam: string; score: Ball['score']; label: string } | null
}

export interface ChatMessage {
  id: string
  matchId: string
  userId: string
  name: string
  text: string
  createdAt: string
}

export interface LeaderRow {
  rank: number
  userId: string
  name: string
  points: number
  correct: number
  close: number
  played: number
}

export interface Prediction {
  id: string
  game: number
  innings: number
  over: number
  bucket: Bucket
  status: 'pending' | 'won' | 'close' | 'miss' | 'void'
  points: number | null
  createdAt: string
}

export interface OverResult {
  game: number
  innings: number
  over: number
  runs: number
  wickets: number
  bucket: Bucket
  scored: number
}

export interface AskResponse {
  answer: string
  grounded: boolean
  source: 'rules' | 'llm' | 'refusal'
  intent: string
  facts: string[]
}
