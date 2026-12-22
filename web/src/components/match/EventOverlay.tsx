import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { useEffect, useRef, useState } from 'react'
import { dismissalText } from '@shared/cricket'
import { prefersReducedMotion, vibrate } from '@/lib/device'
import { useMatch, type Highlight } from '@/lib/store'

const COPY: Record<Highlight['kind'], { word: string; color: string; ink: string }> = {
  FOUR: { word: 'FOUR', color: 'var(--four)', ink: '#04121a' },
  SIX: { word: 'SIX', color: 'var(--six)', ink: '#1a1200' },
  WICKET: { word: 'WICKET', color: 'var(--wicket)', ink: '#fff' },
  FIFTY: { word: 'FIFTY', color: 'var(--pitch)', ink: '#0f1a00' },
  HUNDRED: { word: 'CENTURY', color: 'var(--pitch)', ink: '#0f1a00' },
  INNINGS_END: { word: 'INNINGS BREAK', color: 'var(--pitch)', ink: '#0f1a00' },
  MATCH_END: { word: 'MATCH OVER', color: 'var(--pitch)', ink: '#0f1a00' },
}

/**
 * Typographic-maximalism moments over the match centre (GSAP timelines).
 * Decorative only: aria-hidden, pointer-events-none, skipped for reduced motion.
 * `quiet` is for screens where it would be in the way; the scoreboard still flashes and names the event.
 */
export function EventOverlay({ quiet = false }: { quiet?: boolean }) {
  const highlight = useMatch((s) => s.highlight)
  const [shown, setShown] = useState<Highlight | null>(null)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!highlight) return
    if (highlight.kind === 'WICKET') vibrate([90, 50, 140])
    else if (highlight.kind === 'SIX') vibrate(60)
    const typing = document.activeElement?.matches('input, textarea') || !!document.querySelector('[role=dialog], [role=menu]')
    if (!quiet && !typing && !prefersReducedMotion() && document.visibilityState === 'visible') setShown(highlight)
  }, [highlight?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (quiet) setShown(null)
  }, [quiet])

  useGSAP(
    () => {
      if (!shown || !root.current) return
      const q = gsap.utils.selector(root)
      // read every element's transform once, before anything is written: otherwise each letter forces its own reflow
      q('*').forEach((el) => gsap.getProperty(el, 'x'))
      const done = () => setShown((now) => (now === shown ? null : now))
      const tl = gsap.timeline({ onComplete: done })
      gsap.set(root.current, { autoAlpha: 1 })

      if (shown.kind === 'FOUR') {
        tl.fromTo(q('.band'), { scaleX: 0, transformOrigin: 'left center' }, { scaleX: 1, duration: 0.32, ease: 'power4.out' })
          .from(q('.char'), { yPercent: 120, rotate: 8, stagger: 0.05, duration: 0.45, ease: 'back.out(2)' }, '-=0.15')
          .from(q('.sub'), { opacity: 0, y: 12, duration: 0.3 }, '-=0.25')
          .to({}, { duration: 0.75 })
          .to(q('.band'), { xPercent: 110, duration: 0.4, ease: 'power3.in' })
          .to(q('.word, .sub'), { xPercent: 60, opacity: 0, duration: 0.35, ease: 'power3.in' }, '<')
      } else if (shown.kind === 'SIX') {
        tl.fromTo(q('.dim'), { opacity: 0 }, { opacity: 1, duration: 0.2 })
          .fromTo(q('.word'), { scale: 2.2, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: 'expo.out' }, '<')
          .fromTo(q('.burst-ring'), { scale: 0.06, opacity: 0.9 }, { scale: 1, opacity: 0, duration: 1.1, stagger: 0.12, ease: 'power2.out' }, '<0.1')
          .fromTo(
            q('.spark'),
            { x: 0, y: 0, opacity: 1, scale: 1 },
            {
              x: () => gsap.utils.random(-420, 420),
              y: () => gsap.utils.random(-320, 260),
              rotate: () => gsap.utils.random(-180, 180),
              opacity: 0,
              scale: 0.4,
              duration: 1.1,
              ease: 'power3.out',
              stagger: 0.008,
            },
            '<',
          )
          .from(q('.sub'), { opacity: 0, y: 14, duration: 0.3 }, '-=0.8')
          .to({}, { duration: 0.45 })
          .to(q('.word, .sub'), { scale: 1.12, opacity: 0, duration: 0.35, ease: 'power2.in' })
          .to(q('.dim'), { opacity: 0, duration: 0.3 }, '<')
      } else if (shown.kind === 'WICKET') {
        tl.fromTo(q('.flash'), { opacity: 0 }, { opacity: 0.55, duration: 0.08 })
          .to(q('.flash'), { opacity: 0.18, duration: 0.5 })
          .from(q('.char'), { yPercent: -160, rotate: () => gsap.utils.random(-25, 25), stagger: 0.045, duration: 0.6, ease: 'bounce.out' }, 0.05)
          .to(q('.word'), { x: 6, duration: 0.04, repeat: 5, yoyo: true, ease: 'none' }, '-=0.1')
          .from(q('.sub'), { opacity: 0, y: 14, duration: 0.3 }, '<')
          .to({}, { duration: 0.9 })
          .to(q('.word, .sub'), { y: 40, opacity: 0, duration: 0.35, ease: 'power2.in' })
          .to(q('.flash'), { opacity: 0, duration: 0.35 }, '<')
      } else {
        tl.fromTo(q('.card'), { y: 40, opacity: 0, scale: 0.92 }, { y: 0, opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(1.6)' })
          .from(q('.char'), { opacity: 0, y: 30, stagger: 0.03, duration: 0.35 }, '-=0.3')
          .to({}, { duration: shown.kind === 'MATCH_END' || shown.kind === 'INNINGS_END' ? 1.9 : 1.1 })
          .to(q('.card'), { y: -30, opacity: 0, duration: 0.35, ease: 'power2.in' })
      }
      tl.set(root.current, { autoAlpha: 0 })
    },
    // a four can be followed by a wicket before its graphic is done: the old timeline has to go, or it ends the new one
    { dependencies: [shown?.id], scope: root, revertOnUpdate: true },
  )

  if (!shown) return null
  const c = COPY[shown.kind]
  const b = shown.ball
  const sub =
    shown.kind === 'WICKET' && b.wicket
      ? `${b.wicket.playerOut} · ${dismissalText(b.wicket, b.bowler)}`
      : shown.kind === 'FIFTY' || shown.kind === 'HUNDRED'
        ? `${b.batter} brings it up`
        : shown.kind === 'MATCH_END'
          ? (b.result ?? '')
          : shown.kind === 'INNINGS_END'
            ? `${b.battingTeam} ${b.score.runs}/${b.score.wickets} · target ${b.score.runs + 1}`
            : `${b.batter} off ${b.bowler}`
  const chars = c.word.split('')

  return (
    <div key={shown.id} ref={root} aria-hidden className="pointer-events-none fixed inset-0 z-[45] grid place-items-center overflow-hidden" style={{ visibility: 'hidden' }}>
      {shown.kind === 'FOUR' && (
        // broadcast lower-third: loud but never covers the score
        <div className="absolute inset-x-0 bottom-[12vh] lg:bottom-[6vh]">
          <div className="band absolute inset-x-[-10%] top-1/2 h-[22vmin] -translate-y-1/2 -skew-y-3" style={{ background: c.color }} />
          <div className="relative flex items-center justify-center gap-4 px-4">
            <div className="word flex overflow-hidden pr-[0.14em] font-display text-[16vmin] leading-[0.9] font-black italic" style={{ color: c.ink }}>
              {chars.map((ch, i) => (
                <span key={i} className="char inline-block">
                  {ch}
                </span>
              ))}
            </div>
            <div className="sub max-w-[40vw] font-display text-[3.6vmin] leading-tight font-bold tracking-widest uppercase" style={{ color: c.ink }}>
              {sub}
            </div>
          </div>
        </div>
      )}

      {shown.kind === 'SIX' && (
        <>
          <div className="dim absolute inset-0 bg-background/80" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="burst-ring absolute size-[128vmin] rounded-full border-[12px] will-change-transform" style={{ borderColor: c.color }} />
          ))}
          {Array.from({ length: 14 }, (_, i) => (
            <span key={i} className="spark absolute h-2 w-5 rounded-full" style={{ background: i % 3 ? c.color : '#fff' }} />
          ))}
          <div className="relative flex flex-col items-center">
            <div className="word font-display text-[42vmin] leading-[0.8] font-black will-change-transform" style={{ color: c.color }}>
              {c.word}
            </div>
            <div className="sub font-display text-[5vmin] font-bold tracking-widest text-white uppercase">{sub}</div>
          </div>
        </>
      )}

      {shown.kind === 'WICKET' && (
        <>
          <div className="flash absolute inset-0" style={{ background: 'radial-gradient(circle, transparent 20%, var(--wicket) 120%)' }} />
          <div className="relative flex flex-col items-center px-4">
            <div className="word flex font-display text-[19vmin] leading-none font-black tracking-tight text-white [text-shadow:0_6px_0_var(--wicket)]">
              {chars.map((ch, i) => (
                <span key={i} className="char inline-block">
                  {ch}
                </span>
              ))}
            </div>
            <div className="sub mt-3 rounded-full bg-black/60 px-4 py-1.5 text-center font-display text-[4.2vmin] font-bold tracking-wide text-white uppercase">{sub}</div>
          </div>
        </>
      )}

      {(shown.kind === 'FIFTY' || shown.kind === 'HUNDRED' || shown.kind === 'INNINGS_END' || shown.kind === 'MATCH_END') && (
        <div className="card panel panel-over flex max-w-[90vw] flex-col items-center rounded-2xl border-t-4 px-8 py-6 text-center" style={{ borderTopColor: c.color }}>
          <div className="flex font-display text-[12vmin] leading-none font-black" style={{ color: c.color }}>
            {chars.map((ch, i) => (
              <span key={i} className="char inline-block whitespace-pre">
                {ch}
              </span>
            ))}
          </div>
          <div className="mt-2 text-lg font-semibold text-foreground">{sub}</div>
        </div>
      )}
    </div>
  )
}
