import type { Ball } from '@shared/cricket'
import { Players, type Kits } from './players'
import { DELIVERY, FIELDERS, flightOf, momentOf, project, type Camera, type Flight, type Moment, type Point } from './stadium'

/**
 * Plays the match on the stadium picture: the bowler runs in, the batter plays the shot, the ball goes where the feed
 * says it went. Two canvases: people who stand still are drawn once, everything that moves is on the other one, and
 * only the parts that changed are cleared. Nothing runs between balls.
 */
const TRAIL = 340 // ms of path left glowing behind the ball
export const COLOUR = { four: '#3fd8f5', six: '#f7c440', wicket: '#ff4b45' } as const

// ---------------------------------------------------------------- the bowler (frames in tools/stadium/players.py)
const RUN = 400 // ms of running before the action
const ACTION = { first: 12, fps: 24, last: 40, starts: -0.1, letGo: 0.375 }
const RELEASE = RUN + (ACTION.letGo - ACTION.starts) * 1000
const GONE = RELEASE + 1150 // he has seen where it went; cut back to his mark
const FADE = 200
const CREASE = 19.55 // where he ends up, so that his front foot is behind the line
const START = 21.45 // where the run turns into the action
/** How far he still has to run to take-off, `left` seconds before it: 5.8 m/s at the end, slower at the start. */
const toGo = (left: number) => 5.8 * left * (1 - left * 0.27)
const MARK = { x: 0.88, y: START + toGo(RUN / 1000) }

/** Frame and place of the bowler, `t` ms after he sets off. */
function bowlerAt(t: number): { frame: number; x: number; y: number } {
  if (t < RUN) {
    const left = (RUN - t) / 1000
    const step = (((0.84 - left / 0.5) % 1) + 1) % 1
    return { frame: t < 60 ? 1 : 2 + (Math.floor(step * 10) % 10), x: 0.62 + (0.26 * left * 1000) / RUN, y: START + toGo(left) }
  }
  const a = (t - RUN) / 1000 + ACTION.starts
  const frame = Math.min(ACTION.last, ACTION.first + Math.floor((a - ACTION.starts) * ACTION.fps))
  // the planted foot stays put: it carries him forward, then he walks out of it
  const ahead = a < 0.17 ? 0.38 + 5.6 * (0.17 - a) : a < 0.3 ? 0.04 + (0.34 * (0.3 - a)) / 0.13 : Math.max(0, 0.04 - (a - 0.3))
  const out = Math.min(1, Math.max(0, (a - 0.64) / 0.4))
  return { frame, x: 0.62, y: CREASE + ahead - 0.75 * out * (2 - out) }
}

// ---------------------------------------------------------------- the batter
const HIT = 620 // ms into his clip that bat meets ball
type Shot = 'drive' | 'block' | 'leave'
const SHOT_ENDS: Record<Shot, number> = { drive: 1640, block: 1250, leave: 1250 }
const TAPS = [0, 1, 2, 2, 1, 0, 0]

const shotFor = (b: Ball): Shot => (b.extraType === 'wide' ? 'leave' : b.runsBat > 0 || (b.wicket && b.wicket.kind !== 'lbw') ? 'drive' : 'block')

function batterAt(t: number, shot: Shot) {
  const i = Math.floor((t / 1000) * 24)
  if (shot === 'leave') return t < 330 ? 3 + i : t < 950 ? 10 : Math.max(0, 10 - Math.floor((t - 950) / 34))
  if (shot === 'block' && i >= 12) return t < 1060 ? Math.min(34, 30 + i - 12) : t < 1155 ? 35 : 36
  if (i < 23) return 3 + i
  return t < 1280 ? 25 : Math.min(29, 26 + Math.floor((t - 1280) / 90))
}

// ---------------------------------------------------------------- the ground
interface Play {
  start: number
  release: number // ms until the ball leaves the hand; 0 when there is nobody to bowl it yet
  flight: Flight
  colour: string
  shot: Shot
  outcomeAt: number
  tell: () => void
}
interface Flash {
  x: number
  y: number
  r: number
  at: number
}
type Box = [x: number, y: number, w: number, h: number]

export class Ground {
  private players: Players | null = null
  private kits: Kits | null = null
  private play_: Play | null = null
  private swing: { start: number; shot: Shot } | null = null // outlives its play, so a quick next ball doesn't cut it short
  private ghost: { frame: number; x: number; y: number; since: number } | null = null
  private flashes: { since: number; list: Flash[] } | null = null
  private dirty: Box[] = []
  private raf = 0
  private late = 0
  private w = 0
  private h = 0
  private dpr = 1

  private still: HTMLCanvasElement
  private moving: HTMLCanvasElement
  private cam: Camera

  constructor(still: HTMLCanvasElement, moving: HTMLCanvasElement, cam: Camera) {
    this.still = still
    this.moving = moving
    this.cam = cam
    this.fit()
  }

  /** People walk out once their pictures are there; until then only the ball is drawn. */
  field(players: Players) {
    this.players = players
    if (this.kits) players.wear(this.kits)
    this.idle()
    for (const c of [this.still, this.moving]) c.animate({ opacity: [0, 1] }, { duration: 500 })
  }

  dress(kits: Kits) {
    this.kits = kits
    this.players?.wear(kits)
    this.idle()
  }

  fit() {
    const el = this.moving
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    const w = Math.round(el.clientWidth * this.dpr), h = Math.round(el.clientHeight * this.dpr)
    if (w === this.w && h === this.h) return
    this.w = w
    this.h = h
    for (const c of [this.still, el]) {
      c.width = w
      c.height = h
    }
    this.idle()
  }

  /** Bowls one ball. Resolves when its result is known. */
  play(ball: Ball): Promise<Moment> {
    const moment = momentOf(ball)
    const now = performance.now()
    this.finish(now)
    const release = this.people() ? RELEASE : 0
    const flight = flightOf(ball, this.cam)
    const shot = shotFor(ball)
    return new Promise((resolve) => {
      let told = false
      const outcomeAt = release + flight.outcomeAt
      this.play_ = {
        start: now,
        release,
        flight,
        shot,
        outcomeAt,
        colour: moment ? COLOUR[moment] : '#ffffff',
        tell: () => {
          if (told) return
          told = true
          if (moment) this.flashes = { since: performance.now(), list: cameraFlashes(this.cam) }
          resolve(moment)
        },
      }
      // a tab put in the background stops drawing; the score must still move on
      this.late = window.setTimeout(this.play_.tell, outcomeAt + 700)
      if (!this.raf) this.raf = requestAnimationFrame(this.frame)
    })
  }

  /** Ends whatever is going on, and leaves everybody waiting for the next ball. */
  stop() {
    this.finish(performance.now())
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.swing = this.ghost = this.flashes = null
    this.idle()
  }

  private people() {
    return this.players && this.kits ? this.players : null
  }

  private finish(now: number) {
    const p = this.play_
    if (!p) return
    window.clearTimeout(this.late)
    p.tell()
    const t = now - p.start
    if (this.people() && t < GONE) this.ghost = { ...bowlerAt(t), since: now }
    this.play_ = null
  }

  /** The picture between two balls. */
  private idle() {
    if (!this.w) return
    const s = this.still.getContext('2d')!
    s.clearRect(0, 0, this.w, this.h)
    const people = this.people()
    if (people) {
      s.imageSmoothingQuality = 'high'
      for (const at of FIELDERS) people.draw(s, this.cam, this.w, this.h, 'bowler', 41, at)
      people.draw(s, this.cam, this.w, this.h, 'far', 0)
    }
    if (!this.raf) {
      const g = this.moving.getContext('2d')!
      g.clearRect(0, 0, this.w, this.h)
      this.dirty = []
      if (people) {
        this.dirty.push(people.draw(g, this.cam, this.w, this.h, 'bowler', 0, MARK), people.draw(g, this.cam, this.w, this.h, 'batter', 0))
        this.stumpsInFront(g)
      }
    }
  }

  private frame = (now: number) => {
    const { cam, w, h, dirty } = this
    const g = this.moving.getContext('2d')!
    for (const [x, y, bw, bh] of dirty) g.clearRect(x - 2, y - 2, bw + 4, bh + 4)
    dirty.length = 0
    this.raf = 0
    let busy = false

    const play = this.play_
    const t = play ? Math.max(0, now - play.start) : 0 // a frame's clock can be a little behind the one read in play()
    if (play && t >= play.outcomeAt) play.tell()

    if (this.flashes) {
      const age = now - this.flashes.since
      if (age > 1500) this.flashes = null
      else {
        busy = true
        g.fillStyle = '#fff'
        for (const f of this.flashes.list) {
          const k = 1 - Math.abs(age - f.at) / 70
          if (k <= 0) continue
          const r = f.r * this.dpr * (0.6 + k * 0.6)
          g.globalAlpha = k
          g.beginPath()
          g.arc(f.x * w, f.y * h, r, 0, 7)
          g.fill()
          dirty.push([f.x * w - r, f.y * h - r, r * 2, r * 2])
        }
        g.globalAlpha = 1
      }
    }

    // a ball that started before the pictures arrived finishes without them
    const people = play && !play.release ? null : this.people()
    const bowler = (at: { frame: number; x: number; y: number }, alpha: number) => {
      g.globalAlpha = alpha
      dirty.push(people!.draw(g, cam, w, h, 'bowler', at.frame, at))
      g.globalAlpha = 1
    }
    if (people) {
      if (this.ghost) {
        const k = 1 - (now - this.ghost.since) / FADE
        if (k > 0) bowler(this.ghost, k)
        else this.ghost = null
      }
      if (play && t < GONE + FADE) {
        busy = true
        const k = this.ghost ? (now - this.ghost.since) / FADE : 1
        bowler(bowlerAt(t), Math.min(k, 1, 1 - (t - GONE) / FADE))
      } else {
        const k = play ? (t - GONE - FADE) / FADE : 1
        if (k < 1) busy = true
        bowler({ frame: 0, ...MARK }, Math.min(1, Math.max(0, k)))
      }
    }

    const release = play?.release ?? 0
    const s = play ? t - release : -1
    if (play && s < play.flight.end + TRAIL) {
      busy = true
      if (s > 0) this.ball(g, play, s, (y) => y > 1.7)
    }

    if (people) {
      const pickUp = play ? play.start + release + DELIVERY - HIT : Infinity
      if (play && now >= pickUp && this.swing?.start !== pickUp) this.swing = { start: pickUp, shot: play.shot }
      let frame = play && s < 0 ? TAPS[Math.floor(t / 95) % TAPS.length]! : 0
      if (this.swing) {
        const k = now - this.swing.start
        if (k < SHOT_ENDS[this.swing.shot]) {
          busy = true
          frame = batterAt(k, this.swing.shot)
        } else this.swing = null
      }
      dirty.push(people.draw(g, cam, w, h, 'batter', frame))
    }
    if (play && s > 0) this.ball(g, play, s, (y) => y > 0 && y <= 1.7)
    this.stumpsInFront(g)
    if (play && s > 0) this.ball(g, play, s, (y) => y <= 0)

    if (busy) this.raf = requestAnimationFrame(this.frame)
    else {
      this.play_ = null
      this.idle()
    }
  }

  /** The near stumps are part of the picture behind the canvas, so whatever is further away is cut out in their shape. */
  private stumpsInFront(g: CanvasRenderingContext2D) {
    const rect = (x: number, half: number, z0: number, z1: number) => {
      const a = project(this.cam, [x - half, 0, z1]), b = project(this.cam, [x + half, 0, z0])
      g.fillRect(a.x * this.w, a.y * this.h, (b.x - a.x) * this.w, (b.y - a.y) * this.h)
    }
    g.globalCompositeOperation = 'destination-out'
    for (const x of [-0.0953, 0, 0.0953]) rect(x, 0.019, 0, 0.711)
    rect(0, 0.105, 0.708, 0.725)
    g.globalCompositeOperation = 'source-over'
  }

  /** The ball `s` ms after it left the hand, and the path it has just taken: only the part whose distance passes `here`. */
  private ball(g: CanvasRenderingContext2D, { flight, colour }: Play, s: number, here: (y: number) => boolean) {
    const { cam, w, h, dpr, dirty } = this
    const to = (p: Point) => {
      const q = project(cam, p)
      return { x: q.x * w, y: q.y * h, r: Math.max(2.6 * dpr, 0.036 * q.k * w) }
    }
    let x0 = w, y0 = h, x1 = 0, y1 = 0
    const mark = (x: number, y: number, r: number) => {
      x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r)
    }
    let prev: ReturnType<typeof to> | null = null
    g.lineCap = 'round'
    g.strokeStyle = colour
    for (let k = Math.max(0, s - TRAIL); k <= Math.min(s, flight.end); k += 14) {
      const p = flight.at(k)
      if (!p) break
      const q = to(p)
      if (prev && here(p[1])) {
        const age = 1 - (s - k) / TRAIL
        g.globalAlpha = age * 0.75
        g.lineWidth = Math.max(1.8 * dpr, q.r * 1.3 * age)
        g.beginPath()
        g.moveTo(prev.x, prev.y)
        g.lineTo(q.x, q.y)
        g.stroke()
        mark(prev.x, prev.y, q.r * 2 + 4)
        mark(q.x, q.y, q.r * 2 + 4)
      }
      prev = q
    }
    const p = flight.at(s)
    if (p && here(p[1])) {
      const q = to(p)
      const under = to([p[0], p[1], 0.01])
      g.globalAlpha = 0.35 / (1 + p[2] * 0.6)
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
    }
    g.globalAlpha = 1
    if (x1 > x0) dirty.push([x0, y0, x1 - x0, y1 - y0])
  }
}

/** People taking pictures: points in the two tiers of the far stand. */
function cameraFlashes(cam: Camera): Flash[] {
  return Array.from({ length: 70 }, () => {
    const x = Math.random() * 130 - 80
    const upper = Math.random() < 0.45
    const p = project(cam, [x, 92 - (x * x) / 260 + (upper ? 10 : 0), upper ? 12.5 + Math.random() * 6 : 3.4 + Math.random() * 5])
    return { x: p.x, y: p.y, r: 0.9 + Math.random() * 1.5, at: Math.random() * 1300 }
  })
}
