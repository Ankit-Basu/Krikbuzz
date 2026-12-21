import { Sparkles, Trophy } from 'lucide-react'
import { motion } from 'motion/react'
import { useMatch } from '@/lib/store'

/** G2: AI innings summary with 3 highlights, pushed over the socket the moment an innings ends. */
export function SummaryCards() {
  const summaries = useMatch((s) => s.summaries)
  const game = useMatch((s) => s.game?.game)
  const mine = summaries.filter((s) => s.game === game)
  if (!mine.length) return null
  return (
    <div className="mb-3 flex flex-col gap-2">
      {mine.map((s) => (
        <motion.article
          key={`${s.game}-${s.innings}`}
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary/15 via-white/4 to-transparent p-4 ring-1 ring-primary/25"
          aria-label={`Innings ${s.innings} summary`}
        >
          <div className="mb-1 flex items-center gap-2 text-xs font-bold tracking-wider text-primary uppercase">
            <Trophy className="size-3.5" aria-hidden /> Innings {s.innings} summary
            {s.source === 'ai' && (
              <span className="ml-auto flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 normal-case">
                <Sparkles className="size-3" aria-hidden /> AI · fact-checked
              </span>
            )}
          </div>
          <h3 className="font-display text-2xl font-black tracking-wide">{s.headline}</h3>
          <p className="mt-1 text-sm text-foreground/85">{s.summary}</p>
          <ol className="mt-3 grid gap-2 sm:grid-cols-3">
            {s.highlights.map((h, i) => (
              <li key={i} className="rounded-xl bg-black/25 p-3">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <span className="grid size-5 place-items-center rounded-full bg-primary text-[11px] font-black text-primary-foreground">{i + 1}</span>
                  {h.title}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{h.detail}</p>
              </li>
            ))}
          </ol>
        </motion.article>
      ))}
    </div>
  )
}
