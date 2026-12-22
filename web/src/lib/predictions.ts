import confetti from 'canvas-confetti'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
import { pointsFor, type Bucket } from '@shared/cricket'
import { api, ApiError, type OverResult, type Prediction } from './api'
import { useAuth } from './auth'
import { matchEvents } from './socket'

export const overKey = (game: number, innings: number, over: number) => `${game}:${innings}:${over}`
const keyOf = (p: Pick<Prediction, 'game' | 'innings' | 'over'>) => overKey(p.game, p.innings, p.over)
export const rangeLabel = (b: Bucket) => b.replace('-', '–')

/** This fan's predictions. Not kept in the panel: a pick has to be scored even while another tab is open. */
export const usePredictions = create<{ mine: Record<string, Prediction> }>()(() => ({ mine: {} }))
const put = (p: Prediction) => usePredictions.setState((s) => ({ mine: { ...s.mine, [keyOf(p)]: p } }))

async function loadMine(matchId: string) {
  try {
    const r = await api<{ predictions: Prediction[] }>(`/matches/${matchId}/predictions/me`)
    // merged, not replaced: a pick made while this was loading may not be in the answer
    usePredictions.setState((s) => ({ mine: { ...s.mine, ...Object.fromEntries(r.predictions.map((p) => [keyOf(p), p])) } }))
  } catch {
    /* the picks show up again on the next load */
  }
}

export async function predict(matchId: string, at: { innings: number; over: number }, bucket: Bucket) {
  try {
    const r = await api<{ prediction: Prediction }>(`/matches/${matchId}/predictions`, { body: { innings: at.innings, over: at.over, bucket } })
    put(r.prediction)
  } catch (e) {
    const err = e as ApiError
    toast.error(err.code === 'PREDICTION_LOCKED' ? `Too late, over ${at.over + 1} has started.` : err.message)
    if (err.code === 'ALREADY_PREDICTED') void loadMine(matchId)
  }
}

/** Mounted once by the match page: loads the picks for whoever is signed in, and scores them as overs end. */
export function useMyPredictions(matchId: string) {
  const userId = useAuth((s) => s.user?.id)
  useEffect(() => {
    usePredictions.setState({ mine: {} })
    if (userId) void loadMine(matchId)
  }, [matchId, userId])

  // the same 10 / 3 / 0 rule the server applies, so the answer shows the instant the over ends
  useEffect(() => {
    const onResult = (e: Event) => {
      const r = (e as CustomEvent<OverResult>).detail
      const p = usePredictions.getState().mine[keyOf(r)]
      if (!p || p.status !== 'pending') return
      const points = pointsFor(p.bucket, r.bucket)
      const went = `Over ${r.over + 1} went for ${r.runs}. You called ${rangeLabel(p.bucket)}.`
      if (points === 10) {
        toast.success('Bullseye! +10 points', { description: went })
        void confetti({ particleCount: 140, spread: 75, origin: { y: 0.75 }, colors: ['#d7ff5e', '#ffffff', '#5bd8f5', '#ffc53d'], disableForReducedMotion: true })
      } else if (points === 3) toast('Close call: +3 points', { description: went })
      else toast('No points this time', { description: went })
      put({ ...p, points, status: points === 10 ? 'won' : points === 3 ? 'close' : 'miss' })
    }
    matchEvents.addEventListener('over_result', onResult)
    return () => matchEvents.removeEventListener('over_result', onResult)
  }, [])
}
