import { useImperativeHandle, useRef, useSyncExternalStore, type CSSProperties, type ReactNode, type Ref } from 'react'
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
import { breaksStumps, CAMERAS, flightOf, momentOf, PORTRAIT, project, screenBox, type Camera, type Moment, type Point } from '@/lib/stadium'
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

const TRAIL = 340 // ms of path left glowing behind the ball
const COLOUR = { four: '#3fd8f5', six: '#f7c440', wicket: '#ff4b45' } as const

/**
 * The ground, seen from behind the stumps. One picture does the work; on top of it sit the live score on the big
 * screen, a canvas for the ball, and layers that only ever fade: LED boards lit, stumps lit, and the same picture
 * out of focus for when the page is scrolled down to `reading`.
 */
export function Stadium({ screen, reading, ref }: { screen: ReactNode; reading: boolean; ref: Ref<StadiumHandle> }) {
  const tall = useSyncExternalStore(onShape, () => portrait!.matches)
  const cam = tall ? CAMERAS.phone : CAMERAS.hero
  const canvas = useRef<HTMLCanvasElement>(null)
  const boards = useRef<HTMLDivElement>(null)
  const zing = useRef<HTMLImageElement>(null)
  const stop = useRef<(() => void) | null>(null)

  useImperativeHandle(ref, () => ({
    play(ball) {
      const moment = momentOf(ball)
      stop.current?.()
      const el = canvas.current
      if (!el || reading || document.hidden || prefersReducedMotion()) return Promise.resolve(moment)
      return new Promise((resolve) => {
        stop.current = animate(el, cam, ball, () => {
          if (moment && boards.current) {
            boards.current.style.background = COLOUR[moment]
            boards.current.animate({ opacity: [0, 1, 0.25, 1, 0.25, 1, 0] }, { duration: 1900, easing: 'ease-out' })
          }
          if (breaksStumps(ball)) zing.current?.animate({ opacity: [0, 1, 0.2, 1, 0.2, 1, 1, 0] }, { duration: 1900, easing: 'ease-out' })
          resolve(moment)
        })
      })
    },
  }))

  const light = tall ? phoneBoards : heroBoards
  return (
    <div className="stadium" aria-hidden>
      <div className="stage" style={{ '--aspect': cam.aspect, '--ax': cam.vx } as CSSProperties}>
        <picture>
          <source media={PORTRAIT} srcSet={phone} />
          <img src={hero} srcSet={`${heroSmall} 1280w, ${hero} 2240w`} sizes="max(100vw, 178vh)" alt="" fetchPriority="high" decoding="async" />
        </picture>
        <div ref={boards} className="stage-light" style={{ maskImage: `url(${light})`, WebkitMaskImage: `url(${light})` }} />
        <div className="big-screen" style={screenBox(cam)}>
          {screen}
        </div>
        <canvas ref={canvas} />
        <img ref={zing} src={tall ? phoneZing : heroZing} alt="" className="stage-light" />
        <img src={tall ? phoneSoft : soft} alt="" className={reading ? 'stage-soft on' : 'stage-soft'} />
      </div>
    </div>
  )
}

/** Draws one delivery and calls `done` when the result is known. Returns a function that ends it early. */
function animate(el: HTMLCanvasElement, cam: Camera, ball: Ball, done: () => void) {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
  const w = (el.width = Math.round(el.clientWidth * dpr))
  const h = (el.height = Math.round(el.clientHeight * dpr))
  const g = el.getContext('2d')!
  const flight = flightOf(ball, cam)
  const moment = momentOf(ball)
  const colour = moment ? COLOUR[moment] : '#ffffff'
  const flashes = moment ? cameraFlashes(cam) : []
  const life = flight.end + (moment ? 1500 : TRAIL)
  const to = (p: Point) => {
    const s = project(cam, p)
    return { x: s.x * w, y: s.y * h, r: Math.max(2.6 * dpr, 0.036 * s.k * w) }
  }
  const stumps = stumpShapes(cam, w, h)
  let told = false
  let raf = 0
  let dirty: [number, number, number, number] | null = null
  const tell = () => {
    if (told) return
    told = true
    done()
  }

  const start = performance.now()
  const frame = (now: number) => {
    const t = now - start
    if (dirty) g.clearRect(...dirty)
    dirty = null
    if (t >= flight.outcomeAt) tell()
    if (t > life) return
    raf = requestAnimationFrame(frame)

    let x0 = w, y0 = h, x1 = 0, y1 = 0
    const mark = (x: number, y: number, r: number) => {
      x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r)
    }

    // the path it has just taken, thinner and fainter towards the hand
    const from = Math.max(0, t - TRAIL)
    const until = Math.min(t, flight.end)
    let prev: ReturnType<typeof to> | null = null
    g.lineCap = 'round'
    g.strokeStyle = colour
    for (let s = from; s <= until; s += 14) {
      const p = flight.at(s)
      if (!p) break
      const q = to(p)
      if (prev) {
        const age = 1 - (t - s) / TRAIL
        g.globalAlpha = age * 0.75
        g.lineWidth = Math.max(1.8 * dpr, q.r * 1.3 * age)
        g.beginPath()
        g.moveTo(prev.x, prev.y)
        g.lineTo(q.x, q.y)
        g.stroke()
      }
      mark(q.x, q.y, q.r * 2 + 4)
      prev = q
    }

    const here = flight.at(t)
    if (here) {
      const q = to(here)
      const under = to([here[0], here[1], 0.01])
      g.globalAlpha = 0.35 / (1 + here[2] * 0.6)
      g.fillStyle = '#000'
      g.beginPath()
      g.ellipse(under.x, under.y, q.r * 1.3, q.r * 0.45, 0, 0, 7)
      g.fill()
      mark(under.x, under.y, q.r * 2)
      g.globalAlpha = 1
      const shade = g.createRadialGradient(q.x - q.r * 0.35, q.y - q.r * 0.4, 0, q.x, q.y, q.r)
      shade.addColorStop(0, '#fff')
      shade.addColorStop(0.7, '#e9e9e4')
      shade.addColorStop(1, '#a9aba6')
      g.fillStyle = shade
      g.beginPath()
      g.arc(q.x, q.y, q.r, 0, 7)
      g.fill()
      mark(q.x, q.y, q.r + 2)
      // the near stumps are in the picture, in front of the ball until it passes them
      if (here[1] > 0) {
        g.globalCompositeOperation = 'destination-out'
        for (const s of stumps) g.fillRect(...s)
        g.globalCompositeOperation = 'source-over'
      }
    }

    if (t > flight.outcomeAt) {
      g.fillStyle = '#fff'
      for (const f of flashes) {
        const k = 1 - Math.abs(t - flight.outcomeAt - f.at) / 70
        if (k <= 0) continue
        g.globalAlpha = k
        g.beginPath()
        g.arc(f.x * w, f.y * h, f.r * dpr * (0.6 + k * 0.6), 0, 7)
        g.fill()
        mark(f.x * w, f.y * h, 6 * dpr)
      }
    }
    g.globalAlpha = 1
    if (x1 > x0) dirty = [x0 - 2, y0 - 2, x1 - x0 + 4, y1 - y0 + 4]
  }
  raf = requestAnimationFrame(frame)
  // a tab put in the background stops drawing; the score must still move on
  const late = window.setTimeout(tell, flight.outcomeAt + 700)

  return () => {
    cancelAnimationFrame(raf)
    window.clearTimeout(late)
    g.clearRect(0, 0, w, h)
    tell()
  }
}

/** People taking pictures: points in the two tiers of the far stand. */
function cameraFlashes(cam: Camera) {
  return Array.from({ length: 70 }, () => {
    const x = Math.random() * 130 - 80
    const upper = Math.random() < 0.45
    const p = project(cam, [x, 92 - (x * x) / 260 + (upper ? 10 : 0), upper ? 12.5 + Math.random() * 6 : 3.4 + Math.random() * 5])
    return { x: p.x, y: p.y, r: 0.9 + Math.random() * 1.5, at: Math.random() * 1300 }
  })
}

function stumpShapes(cam: Camera, w: number, h: number) {
  const rect = (x: number, half: number, z0: number, z1: number): [number, number, number, number] => {
    const a = project(cam, [x - half, 0, z1])
    const b = project(cam, [x + half, 0, z0])
    return [a.x * w, a.y * h, (b.x - a.x) * w, (b.y - a.y) * h]
  }
  return [...[-0.0953, 0, 0.0953].map((x) => rect(x, 0.019, 0, 0.711)), rect(0, 0.105, 0.708, 0.725)]
}
