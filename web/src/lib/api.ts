import type { Ball, Bucket, Team } from '@shared/cricket'
import { toast } from 'sonner'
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

/** Waits between attempts. Together they outlast the few seconds a new release takes to come up. */
const RETRY_AFTER_MS = [400, 1200, 2500, 4000]

/** fetch, but a dropped connection or a gateway page (502-504 that isn't ours) is tried again before giving up. */
async function patientFetch(url: string, init: RequestInit): Promise<Response> {
  for (const wait of [...RETRY_AFTER_MS, null]) {
    try {
      const res = await fetch(url, init)
      const ours = res.headers.get('content-type')?.includes('json')
      if (res.status < 502 || ours || wait === null) return res
    } catch (e) {
      if (wait === null || init.signal?.aborted || !navigator.onLine) throw e
    }
    await new Promise((r) => setTimeout(r, wait))
  }
  throw new Error('unreachable')
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal; patient?: boolean } = {}): Promise<T> {
  const token = useAuth.getState().token
  let res: Response
  try {
    const method = init.method ?? (init.body ? 'POST' : 'GET')
    // reads are safe to repeat; a write only when the caller says so
    const send = (init.patient ?? method === 'GET') ? patientFetch : fetch
    res = await send(`${API_ORIGIN}/api${path}`, {
      method,
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: init.signal,
    })
  } catch {
    throw new ApiError(0, 'NETWORK', navigator.onLine ? 'Could not reach the server.' : 'You are offline.')
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    // several requests can come back like this at once: say it for the first one only
    if (res.status === 401 && data.code === 'UNAUTHORIZED' && token && token === useAuth.getState().token) {
      useAuth.getState().logout()
      toast('You have been signed out', { description: 'Your session ended. Sign in again to predict and chat.' })
    }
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
