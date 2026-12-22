import { Check, Loader2, Lock, Target } from 'lucide-react'
import { useState } from 'react'
import { BUCKETS, type Ball, type Bucket } from '@shared/cricket'
import ClickSpark from '@/components/bits/ClickSpark'
import StatusMark from '@/components/bits/StatusMark'
import { Skeleton } from '@/components/ui/skeleton'
import type { Prediction } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { thisOver } from '@/lib/card'
import { overKey, predict, rangeLabel, usePredictions } from '@/lib/predictions'
import { nextPredictable, useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'

const HINT: Record<Bucket, string> = { '0-5': 'Tight over', '6-10': 'Par over', '11+': 'Big over' }

export function PredictPanel({ matchId, className }: { matchId: string; className?: string }) {
  const balls = useMatch((s) => s.balls)
  const game = useMatch((s) => s.game)
  const latest = useMatch((s) => s.overResults.at(-1))
  const mine = usePredictions((s) => s.mine)
  const { user, openDialog } = useAuth()
  const [busy, setBusy] = useState<Bucket | null>(null)

  if (!game)
    return (
      <section className={cn('panel rounded-3xl p-5', className)} aria-busy="true" aria-label="Loading predictions">
        <Skeleton className="h-6 w-44" />
        <Skeleton className="mt-5 h-2 w-full rounded-full" />
        <Skeleton className="mt-4 h-20 w-full rounded-xl" />
      </section>
    )

  const target = nextPredictable(balls)
  const current = target ? mine[overKey(game.game, target.innings, target.over)] : undefined
  const closing = !!target && target.ballsToLock <= 1

  async function pick(bucket: Bucket) {
    if (!target) return
    const run = async () => {
      setBusy(bucket)
      await predict(matchId, target, bucket)
      setBusy(null)
    }
    // signed out: remember the pick and lock it in as soon as they have an account
    if (!user) return openDialog(`Sign in to lock in ${rangeLabel(bucket)} runs for over ${target.over + 1}.`, () => void run())
    await run()
  }

  // the over being bowled right now, and what this fan called for it
  const over = thisOver(balls)
  const call = over.length ? mine[overKey(game.game, over[0]!.innings, over[0]!.over)] : undefined
  const history = Object.values(mine)
    .filter((p) => p.game === game.game && p !== call && p !== current)
    .sort((a, b) => b.innings - a.innings || b.over - a.over)
    .slice(0, 6)

  return (
    <section aria-labelledby="predict-title" className={cn('panel relative overflow-hidden rounded-3xl p-5', className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="predict-title" className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <Target className="size-4 text-primary" aria-hidden /> Predict the over
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {target ? (
              <>
                Runs in <strong className="text-foreground">over {target.over + 1}</strong>
                {target.innings === 2 ? ' of the chase' : ''}?
              </>
            ) : (
              'The next game is about to begin.'
            )}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-white/8 px-2.5 py-1 text-[11px] font-semibold text-foreground/80" title="10 points for the right range, 3 for the one next to it">
          10 exact · 3 next
        </span>
      </div>

      <div className={cn('mt-3', !target && 'invisible')}>
        <p className={cn('mb-1.5 flex items-center gap-1 text-xs font-semibold', closing ? 'text-wicket-soft' : 'text-muted-foreground')}>
          <Lock className="size-3" aria-hidden />
          {!target?.ballsToLock ? 'Locks on the next ball' : `Locks in ${target.ballsToLock} ball${target.ballsToLock === 1 ? '' : 's'}`}
        </p>
        <div className="h-1.5 overflow-hidden rounded-full bg-white/8" role="progressbar" aria-label="Balls left to predict" aria-valuemin={0} aria-valuemax={6} aria-valuenow={target?.ballsToLock ?? 0}>
          <div
            className={cn('h-full rounded-full transition-[transform,background-color] duration-300 ease-out', closing ? 'bg-wicket' : 'bg-primary')}
            style={{ transform: `translateX(${(Math.max(0.04, (target?.ballsToLock ?? 0) / 6) - 1) * 100}%)` }}
          />
        </div>
      </div>

      <ClickSpark sparkColor={['#d7ff5e', '#ffffff']} sparkCount={10} sparkRadius={28} className="mt-4" style={{ height: 'auto' }}>
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Runs in the over">
          {BUCKETS.map((b) => {
            const picked = current?.bucket === b
            return (
              <button
                key={b}
                type="button"
                onClick={() => pick(b)}
                disabled={!target || !!current || busy !== null}
                aria-pressed={picked}
                className={cn(
                  'flex h-[4.75rem] w-full flex-col items-center justify-center gap-1 rounded-xl border transition-[background-color,border-color,transform] active:scale-[0.97]',
                  picked
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-white/14 bg-white/6 enabled:hover:border-primary/60 enabled:hover:bg-primary/12 disabled:opacity-45',
                )}
              >
                {busy === b ? <Loader2 className="size-[1.875rem] animate-spin" aria-label="Locking in" /> : <span className="font-display text-3xl leading-none font-black">{rangeLabel(b)}</span>}
                <span className={cn('flex items-center gap-1 text-[11px] font-medium', picked ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
                  {picked && <Check className="size-3" aria-hidden />}
                  {picked ? 'Locked in' : HINT[b]}
                </span>
              </button>
            )
          })}
        </div>
      </ClickSpark>

      {/* one row that is always there, so the panels below don't jump up and down as overs come and go */}
      <div className="mt-3 flex h-14 items-center gap-3 rounded-xl bg-white/5 px-3 text-sm">
        {call && call.status !== 'void' ? (
          <CallTracker call={call} over={over} />
        ) : latest && latest.game === game.game ? (
          <>
            <p className="min-w-0 flex-1 text-muted-foreground">
              Over {latest.over + 1} went for <strong className="text-foreground">{latest.runs}</strong>
            </p>
            <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-xs font-bold text-primary">{rangeLabel(latest.bucket)}</span>
          </>
        ) : (
          <p className="text-xs leading-snug text-muted-foreground">{user ? 'Your pick is tracked here, ball by ball, once its over begins.' : 'Pick a range to play. A guest pass takes one tap.'}</p>
        )}
      </div>

      {history.length > 0 && (
        <ol className="mt-3 flex flex-wrap gap-1.5" aria-label="Your recent predictions">
          {history.map((p) => (
            <li
              key={p.id}
              className={cn(
                'rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold',
                p.status === 'won' && 'bg-primary/20 text-primary',
                p.status === 'close' && 'bg-four/15 text-four',
                (p.status === 'miss' || p.status === 'void') && 'bg-white/8 text-muted-foreground',
                p.status === 'pending' && 'bg-six/15 text-six',
              )}
              title={`Innings ${p.innings}, over ${p.over + 1}: ${rangeLabel(p.bucket)} (${p.status})`}
            >
              Ov {p.over + 1} · {rangeLabel(p.bucket)} {p.status === 'void' ? 'void' : p.points != null ? `+${p.points}` : ''}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

/** Follows this fan's pick through the over it was made for: the ring fills ball by ball, then shows the outcome. */
function CallTracker({ call, over }: { call: Prediction; over: Ball[] }) {
  const runs = over.reduce((n, b) => n + b.totalRuns, 0)
  const legal = over.filter((b) => b.isLegal).length
  const pending = call.status === 'pending'
  return (
    <>
      <StatusMark status={call.status === 'pending' || call.status === 'void' ? 'running' : call.status} progress={legal / 6} />
      <p className="min-w-0 flex-1 leading-tight">
        <span className="block truncate font-semibold">
          You called {rangeLabel(call.bucket)} for over {call.over + 1}
        </span>
        <span className="block text-xs text-muted-foreground">
          {runs} run{runs === 1 ? '' : 's'} {pending ? `after ${legal} of 6 balls` : 'in the over'}
        </span>
      </p>
      {!pending && <span className="font-mono font-bold tabular">+{call.points ?? 0}</span>}
    </>
  )
}
