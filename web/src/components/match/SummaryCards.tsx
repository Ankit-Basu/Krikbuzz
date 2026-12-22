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
          className="rounded-2xl bg-primary/8 p-4 ring-1 ring-primary/25"
          aria-label={`Innings ${s.innings} summary`}
        >
          <h3 className="font-display text-2xl leading-tight font-extrabold">{s.headline}</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-foreground/85">{s.summary}</p>
          <dl className="mt-3 grid gap-2.5 text-sm">
            {s.highlights.map((h, i) => (
              <div key={i}>
                <dt className="font-semibold">{h.title}</dt>
                <dd className="text-muted-foreground">{h.detail}</dd>
              </div>
            ))}
          </dl>
        </motion.article>
      ))}
    </div>
  )
}
