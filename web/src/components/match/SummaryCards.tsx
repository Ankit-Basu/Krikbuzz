import { Bot } from 'lucide-react'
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
          className="relative overflow-hidden rounded-xl border-l-2 border-primary bg-white/6 p-4"
          aria-label={`Innings ${s.innings} summary`}
        >
          <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-primary">
            Innings {s.innings} summary
            {s.source === 'ai' && (
              <span className="ml-auto flex items-center gap-1 font-normal text-muted-foreground">
                <Bot className="size-3.5" aria-hidden /> AI, fact-checked
              </span>
            )}
          </div>
          <h3 className="text-lg font-semibold tracking-tight">{s.headline}</h3>
          <p className="mt-1 text-sm text-foreground/85">{s.summary}</p>
          <ol className="mt-3 divide-y divide-border overflow-hidden rounded-lg border border-border">
            {s.highlights.map((h, i) => (
              <li key={i} className="flex gap-3 px-3 py-2.5">
                <span className="font-mono text-xs text-muted-foreground">{i + 1}</span>
                <div className="min-w-0">
                  <div className="text-sm font-medium">{h.title}</div>
                  <p className="text-xs text-muted-foreground">{h.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </motion.article>
      ))}
    </div>
  )
}
