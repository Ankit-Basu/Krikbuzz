import { ClipboardList } from 'lucide-react'
import { memo, useDeferredValue, useMemo, useState } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ordinal, useGameCard } from '@/lib/card'
import { useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { Ball } from '@shared/cricket'
import { Manhattan } from './Manhattan'

/**
 * The tables are the most expensive thing a new ball touches, so they update as deferred work: the score,
 * the feed and any tap go first, and React fills the card in right after.
 */
export function Scorecard({ className }: { className?: string }) {
  const derived = useDeferredValue(useGameCard())
  const balls = useDeferredValue(useMatch((s) => s.balls))
  return <ScorecardTables derived={derived} balls={balls} className={className} />
}

const ScorecardTables = memo(function ScorecardTables({ derived, balls, className }: { derived: ReturnType<typeof useGameCard>; balls: Ball[]; className?: string }) {
  const { card, teams } = derived
  const liveInnings = card?.innings.find((i) => !i.complete)?.innings ?? card?.innings.at(-1)?.innings ?? 1
  const [tab, setTab] = useState<string | null>(null)

  const wickets = useMemo(() => {
    const w: Record<number, number[]> = { 1: [], 2: [] }
    for (const b of balls) if (b.wicket) w[b.innings]![b.over] = (w[b.innings]![b.over] ?? 0) + 1
    return w
  }, [balls])

  if (!card) {
    return (
      <section className={cn('panel rounded-3xl p-5', className)} aria-busy="true">
        <Skeleton className="mb-3 h-6 w-40" />
        <Skeleton className="h-48 w-full" />
      </section>
    )
  }

  return (
    <section aria-labelledby="card-title" className={cn('panel rounded-3xl p-5', className)}>
      <h2 id="card-title" className="mb-3 flex items-center gap-2 text-base font-semibold tracking-tight">
        <ClipboardList className="size-4 text-four" aria-hidden /> Scorecard
      </h2>
      <Tabs value={tab ?? String(liveInnings)} onValueChange={setTab}>
        <TabsList className="mb-3">
          {card.innings.map((i) => (
            <TabsTrigger key={i.innings} value={String(i.innings)} className="gap-1.5">
              {teams[i.battingTeam]?.code ?? i.battingTeam} <span className="font-mono text-xs opacity-70">{i.runs}/{i.wickets}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        {card.innings.map((inn) => {
          const team = teams[inn.battingTeam]
          const played = inn.batting.filter((b) => b.status !== 'yet to bat')
          const yet = inn.batting.filter((b) => b.status === 'yet to bat')
          return (
            <TabsContent key={inn.innings} value={String(inn.innings)} className="space-y-5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <p className="text-sm text-muted-foreground">
                  {team?.name} · {ordinal(inn.innings)} innings{inn.target ? ` · target ${inn.target}` : ''}
                </p>
                <p className="font-display text-2xl font-black whitespace-nowrap">
                  {inn.runs}/{inn.wickets} <span className="font-mono text-sm font-normal text-muted-foreground">({inn.overs} ov, RR {inn.runRate.toFixed(2)})</span>
                </p>
              </div>

              <div className="-mx-2 overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">{team?.name} batting</caption>
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th scope="col" className="px-2 py-1.5 font-medium">Batter</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">R</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">B</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">4s</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">6s</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">SR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {played.map((b) => (
                      <tr key={b.id} className={cn('border-t border-white/5', b.status === 'batting' && 'bg-primary/5')}>
                        <th scope="row" className="px-2 py-1.5 text-left font-normal">
                          <span className="font-semibold">
                            {b.name}
                            {b.status === 'batting' && <span className="text-primary">{b.onStrike ? ' *' : ''}</span>}
                          </span>
                          <span className="block text-xs text-muted-foreground">{b.status === 'batting' ? 'not out' : b.dismissal}</span>
                        </th>
                        <td className="px-2 py-1.5 text-right font-mono font-bold tabular">{b.runs}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular text-muted-foreground">{b.balls}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular">{b.fours}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular">{b.sixes}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular text-muted-foreground">{b.strikeRate.toFixed(1)}</td>
                      </tr>
                    ))}
                    <tr className="border-t border-white/5 text-muted-foreground">
                      <th scope="row" className="px-2 py-1.5 text-left font-normal">
                        Extras <span className="text-xs">(wd {inn.extras.wides}, nb {inn.extras.noBalls}, b {inn.extras.byes}, lb {inn.extras.legByes})</span>
                      </th>
                      <td className="px-2 py-1.5 text-right font-mono tabular">{inn.extras.total}</td>
                      <td colSpan={4} />
                    </tr>
                  </tbody>
                </table>
              </div>
              {yet.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground/80">Yet to bat: </span>
                  {yet.map((b) => b.name).join(', ')}
                </p>
              )}
              {inn.fallOfWickets.length > 0 && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  <span className="font-semibold text-foreground/80">Fall of wickets: </span>
                  {inn.fallOfWickets.map((f) => `${f.runs}-${f.wicket} (${f.player}, ${f.overs})`).join(' · ')}
                </p>
              )}

              <div className="-mx-2 overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">Bowling</caption>
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th scope="col" className="px-2 py-1.5 font-medium">Bowler</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">O</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">M</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">R</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">W</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">Econ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inn.bowling.map((b) => (
                      <tr key={b.id} className={cn('border-t border-white/5', inn.currentBowlerId === b.id && 'bg-four/5')}>
                        <th scope="row" className="px-2 py-1.5 text-left font-semibold">
                          {b.name}
                        </th>
                        <td className="px-2 py-1.5 text-right font-mono tabular">{b.overs}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular">{b.maidens}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular">{b.runs}</td>
                        <td className="px-2 py-1.5 text-right font-mono font-bold tabular">{b.wickets}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular text-muted-foreground">{b.economy.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <Manhattan inn={inn} wicketsPerOver={wickets[inn.innings] ?? []} title={team?.name ?? inn.battingTeam} />
            </TabsContent>
          )
        })}
      </Tabs>
    </section>
  )
})
