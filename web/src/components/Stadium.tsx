import { useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type Ref } from 'react'
import hero from '@/assets/stadium/hero.webp'
import heroBoards from '@/assets/stadium/hero-boards.webp'
import heroSmall from '@/assets/stadium/hero-small.webp'
import heroZing from '@/assets/stadium/hero-zing.webp'
import phone from '@/assets/stadium/phone.webp'
import phoneBoards from '@/assets/stadium/phone-boards.webp'
import phoneSoft from '@/assets/stadium/phone-soft.webp'
import phoneZing from '@/assets/stadium/phone-zing.webp'
import soft from '@/assets/stadium/soft.webp'
import { prefersReducedMotion } from '@/lib/device'
import { COLOUR, Ground } from '@/lib/ground'
import { Players, type Kits } from '@/lib/players'
import { breaksStumps, CAMERAS, momentOf, PORTRAIT, screenBox, type Moment } from '@/lib/stadium'
import type { Ball } from '@shared/cricket'

const portrait = typeof window === 'undefined' ? null : window.matchMedia(PORTRAIT)
const onShape = (cb: () => void) => {
  portrait?.addEventListener('change', cb)
  return () => portrait?.removeEventListener('change', cb)
}

export interface StadiumHandle {
  /** Bowls one ball. Resolves when its result is known, with what to celebrate. */
  play(ball: Ball): Promise<Moment>
}

/** The players' pictures come after everything else, and not at all on a connection that asks to save data. */
const saveData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true

/**
 * The ground, seen from behind the stumps. One picture does the work; on top of it sit the live score on the big
 * screen, two canvases with the players and the ball (lib/ground.ts), and layers that only ever fade: LED boards lit,
 * stumps lit, and the same picture out of focus for when the page is scrolled down to `reading`.
 */
export function Stadium({ screen, reading, kits, ref }: { screen: ReactNode; reading: boolean; kits: Kits | null; ref: Ref<StadiumHandle> }) {
  const tall = useSyncExternalStore(onShape, () => portrait!.matches)
  const cam = tall ? CAMERAS.phone : CAMERAS.hero
  const still = useRef<HTMLCanvasElement>(null)
  const moving = useRef<HTMLCanvasElement>(null)
  const boards = useRef<HTMLDivElement>(null)
  const zing = useRef<HTMLImageElement>(null)
  const ground = useRef<Ground | null>(null)
  const [arrived, setArrived] = useState(false) // the picture of the ground is there
  const { batting, bowling } = kits ?? {}

  useEffect(() => {
    const g = (ground.current = new Ground(still.current!, moving.current!, cam))
    const size = new ResizeObserver(() => g.fit())
    size.observe(moving.current!)
    return () => {
      size.disconnect()
      g.stop()
    }
  }, [cam])

  useEffect(() => {
    if (batting && bowling) ground.current!.dress({ batting, bowling })
  }, [cam, batting, bowling])

  useEffect(() => {
    if (!arrived || saveData()) return
    let gone = false
    // without them the ball is still bowled, so a failed download needs no message
    Players.load(tall).then((p) => !gone && ground.current?.field(p), () => {})
    return () => {
      gone = true
    }
  }, [arrived, tall])

  useImperativeHandle(ref, () => ({
    async play(ball) {
      const g = ground.current
      if (!g || reading || document.hidden || prefersReducedMotion()) {
        g?.stop()
        return momentOf(ball)
      }
      const moment = await g.play(ball)
      if (moment && boards.current) {
        boards.current.style.background = COLOUR[moment]
        boards.current.animate({ opacity: [0, 1, 0.25, 1, 0.25, 1, 0] }, { duration: 1900, easing: 'ease-out' })
      }
      if (breaksStumps(ball)) zing.current?.animate({ opacity: [0, 1, 0.2, 1, 0.2, 1, 1, 0] }, { duration: 1900, easing: 'ease-out' })
      return moment
    },
  }))

  const light = tall ? phoneBoards : heroBoards
  return (
    <div className="stadium" aria-hidden>
      <div className="stage" style={{ '--aspect': cam.aspect, '--ax': cam.vx } as CSSProperties}>
        <picture>
          <source media={PORTRAIT} srcSet={phone} />
          <img src={hero} srcSet={`${heroSmall} 1280w, ${hero} 2240w`} sizes="max(100vw, 178vh)" alt="" fetchPriority="high" decoding="async" onLoad={() => setArrived(true)} />
        </picture>
        <div ref={boards} className="stage-light" style={{ maskImage: `url(${light})`, WebkitMaskImage: `url(${light})` }} />
        <div className="big-screen" style={screenBox(cam)}>
          {screen}
        </div>
        <canvas ref={still} />
        <canvas ref={moving} />
        <img ref={zing} src={tall ? phoneZing : heroZing} alt="" className="stage-light" />
        <img src={tall ? phoneSoft : soft} alt="" className={reading ? 'stage-soft on' : 'stage-soft'} />
      </div>
    </div>
  )
}
