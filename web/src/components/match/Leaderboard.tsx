import { Crown, Medal, Trophy } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { initials } from '@/components/layout/Header'
import { api, type LeaderRow } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { matchEvents } from '@/lib/socket'
import { useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'

export function Leaderboard({ matchId, className }: { matchId: string; className?: string }) {
  const rows = useMatch((s) => s.leaderboard)
  const user = useAuth((s) => s.user)
  const [me, setMe] = useState<LeaderRow | null>(null)

  useEffect(() => {
    const load = () =>
      api<{ me: LeaderRow | null; leaderboard: LeaderRow[] }>(`/matches/${matchId}/leaderboard`)
        .then((r) => {
          setMe(r.me)
          useMatch.getState().setLeaderboard(r.leaderboard)
        })
        .catch(() => {})
    void load()
    const onResult = () => window.setTimeout(load, 600) // let the server finish scoring
    matchEvents.addEventListener('over_result', onResult)
    return () => matchEvents.removeEventListener('over_result', onResult)
  }, [matchId, user?.id])

  const meInTop = me && rows.some((r) => r.userId === me.userId)

  return (
    <section aria-labelledby="lb-title" className={cn('panel rounded-3xl p-5', className)}>
      <h2 id="lb-title" className="mb-3 flex items-center gap-2 text-base font-semibold tracking-tight">
        <Trophy className="size-4 text-six" aria-hidden /> Leaderboard
      </h2>
      {rows.length === 0 ? (
        <div>
          <p className="text-sm text-muted-foreground">Nobody has scored in this match yet. First place is open.</p>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
            {[
              [10, 'right range'],
              [3, 'one range off'],
              [0, 'anything else'],
            ].map(([points, what]) => (
              <div key={what} className="flex flex-col rounded-xl bg-white/5 px-2 py-2.5">
                <dt className="order-2 text-[11px] text-muted-foreground">{what}</dt>
                <dd className="font-display text-2xl leading-tight font-black">{points}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <ol className="flex flex-col gap-1.5" aria-label="Top fans by points">
          <AnimatePresence initial={false}>
            {rows.slice(0, 10).map((r) => (
              <motion.li
                key={r.userId}
                layout
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                className={cn('flex items-center gap-3 rounded-xl px-3 py-2', r.userId === user?.id ? 'bg-primary/12 ring-1 ring-primary/35' : 'bg-white/5')}
              >
                <span className="w-6 text-center font-display text-lg font-black tabular" aria-label={`Rank ${r.rank}`}>
                  {r.rank === 1 ? <Crown className="mx-auto size-4 text-six" aria-hidden /> : r.rank <= 3 ? <Medal className={cn('mx-auto size-4', r.rank === 2 ? 'text-slate-300' : 'text-amber-600')} aria-hidden /> : r.rank}
                  {r.rank <= 3 && <span className="sr-only">{r.rank}</span>}
                </span>
                <span className="grid size-7 place-items-center rounded-full bg-secondary text-[10px] font-bold" aria-hidden>
                  {initials(r.name)}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {r.name}
                  {r.userId === user?.id && <span className="ml-1 text-xs text-primary">(you)</span>}
                </span>
                <span className="hidden text-xs text-muted-foreground sm:inline lg:max-xl:hidden" title="Predictions with the right range, and one range off">
                  {r.correct} exact, {r.close} close
                </span>
                <span className="font-mono text-sm font-bold tabular">{r.points}</span>
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>
      )}
      {me && !meInTop && (
        <div className="mt-2 flex items-center justify-between rounded-xl bg-primary/10 px-3 py-2 text-sm ring-1 ring-primary/25">
          <span>
            You are <strong>#{me.rank}</strong>
          </span>
          <span className="font-mono font-bold">{me.points} pts</span>
        </div>
      )}
    </section>
  )
}
