import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { InningsCard } from '@shared/cricket'

/**
 * Manhattan chart: runs per over for ONE innings (small multiples, one series → one validated hue).
 * Bar colour #82ad22 passed the dataviz validator on the dark card surface (L 0.48–0.70, ≥3:1).
 * Wickets are an annotation: red marker + "W" glyph, so identity is never colour alone.
 */
const BAR = '#82ad22'
const PAD = { l: 26, r: 4, t: 22, b: 20 }
const OVERS = 20

export function Manhattan({ inn, wicketsPerOver, title }: { inn: InningsCard; wicketsPerOver: number[]; title: string }) {
  const [active, setActive] = useState<number | null>(null)
  const id = useId()
  // drawn at its real size, so text and bars are the same size on a phone and on a wide screen
  const figure = useRef<HTMLElement>(null)
  const [W, setW] = useState(320)
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e!.contentRect.width))))
    ro.observe(figure.current!)
    return () => ro.disconnect()
  }, [])
  const H = W > 520 ? 200 : 160
  const runs = Array.from({ length: OVERS }, (_, i) => inn.overRuns[i])
  const max = Math.max(12, ...runs.map((r) => r ?? 0))
  const top = Math.ceil(max / 6) * 6
  const plotW = W - PAD.l - PAD.r
  const plotH = H - PAD.t - PAD.b
  const slot = plotW / OVERS
  const gap = W > 520 ? 6 : 2
  const barW = slot - gap
  const y = (v: number) => PAD.t + plotH - (v / top) * plotH
  const ticks = Array.from({ length: top / 6 + 1 }, (_, i) => i * 6)
  const bowled = runs.filter((r) => r != null).length

  function onKey(e: KeyboardEvent<SVGSVGElement>) {
    if (!bowled) return
    if (e.key === 'ArrowRight') setActive((a) => Math.min(bowled - 1, (a ?? -1) + 1))
    else if (e.key === 'ArrowLeft') setActive((a) => Math.max(0, (a ?? bowled) - 1))
    else if (e.key === 'Escape') setActive(null)
    else return
    e.preventDefault()
  }

  const tip = active != null && runs[active] != null ? { over: active, runs: runs[active]!, w: wicketsPerOver[active] ?? 0 } : null

  return (
    <figure ref={figure} className="relative">
      <figcaption id={`${id}-cap`} className="mb-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
        {title} · runs per over
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full overflow-visible rounded-xl focus-visible:outline-2"
        role="img"
        aria-labelledby={`${id}-cap`}
        aria-describedby={`${id}-help`}
        tabIndex={0}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        onMouseLeave={() => setActive(null)}
      >
        {/* recessive grid + y labels */}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="currentColor" className="text-white/8" strokeWidth={1} />
            <text x={PAD.l - 5} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground font-mono text-[10px]">
              {t}
            </text>
          </g>
        ))}
        {runs.map((r, i) => {
          const x = PAD.l + i * slot + gap / 2
          const h = r != null ? Math.max(r > 0 ? 2 : 0, plotH - (y(r) - PAD.t)) : 0
          const top4 = Math.min(4, h)
          const yTop = PAD.t + plotH - h
          return (
            <g key={i}>
              {r != null && h > 0 && (
                <path
                  d={`M${x},${PAD.t + plotH} V${yTop + top4} Q${x},${yTop} ${x + top4},${yTop} H${x + barW - top4} Q${x + barW},${yTop} ${x + barW},${yTop + top4} V${PAD.t + plotH} Z`}
                  fill={BAR}
                  opacity={active == null || active === i ? 1 : 0.45}
                />
              )}
              {r == null && <line x1={x} x2={x + barW} y1={PAD.t + plotH} y2={PAD.t + plotH} stroke="currentColor" className="text-white/15" strokeDasharray="2 2" />}
              {Array.from({ length: wicketsPerOver[i] ?? 0 }, (_, k) => (
                <g key={k} transform={`translate(${x + barW / 2}, ${yTop - 10 - k * 16})`}>
                  <circle r={7.5} fill="var(--wicket)" />
                  <text textAnchor="middle" dy="0.34em" className="fill-white font-sans text-[9px] font-bold">
                    W
                  </text>
                </g>
              ))}
              {/* hit target: full slot height, bigger than the mark */}
              {r != null && <rect x={PAD.l + i * slot} y={PAD.t - 12} width={slot} height={plotH + 12} fill="transparent" onMouseEnter={() => setActive(i)} onClick={() => setActive(i)} />}
              {(i === 0 || (i + 1) % 5 === 0) && (
                <text x={x + barW / 2} y={H - 6} textAnchor="middle" className="fill-muted-foreground font-mono text-[10px]">
                  {i + 1}
                </text>
              )}
            </g>
          )
        })}
        <line x1={PAD.l} x2={W - PAD.r} y1={PAD.t + plotH} y2={PAD.t + plotH} stroke="currentColor" className="text-white/25" />
      </svg>
      {tip && (
        <div
          role="status"
          className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg bg-popover px-2.5 py-1.5 text-xs shadow-lg ring-1 ring-white/10"
          style={{ left: `${((PAD.l + tip.over * slot + slot / 2) / W) * 100}%`, top: 0 }}
        >
          <div className="font-semibold">Over {tip.over + 1}</div>
          <div className="text-muted-foreground">
            {tip.runs} run{tip.runs === 1 ? '' : 's'}
            {tip.w ? ` · ${tip.w} wicket${tip.w > 1 ? 's' : ''}` : ''}
          </div>
        </div>
      )}
      <p id={`${id}-help`} className="sr-only">
        Use left and right arrow keys to read each over.
      </p>
      <details className="mt-1 text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none">View as table</summary>
        <table className="mt-2 w-full text-left font-mono">
          <thead>
            <tr>
              <th className="font-medium">Over</th>
              <th className="font-medium">Runs</th>
              <th className="font-medium">Wickets</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r, i) =>
              r == null ? null : (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{r}</td>
                  <td>{wicketsPerOver[i] ?? 0}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </details>
    </figure>
  )
}
