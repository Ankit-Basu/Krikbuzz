import type { Ball } from '@shared/cricket'

/**
 * The stadium behind the landing page is a picture (tools/stadium/render.py). This file knows where its camera
 * stood, so anything drawn on top lands in the right place: metres on the ground in, share of the picture out.
 * x is to the right, y runs down the pitch away from the camera, z is up; the near stumps are at 0, 0, 0.
 */
export type Point = [x: number, y: number, z: number]
export interface Camera {
  aspect: number
  y: number
  z: number
  f: number // focal length as a share of the picture's width
  vx: number // where the pitch vanishes, as a share of width and height
  vy: number
  screen: { x: number; y: number; z: number; w: number; h: number }
  /** Directions a shot can take and stay in the picture: degrees left and right of straight. */
  arc: [left: number, right: number]
}

export const CAMERAS: Record<'hero' | 'phone', Camera> = {
  hero: { aspect: 16 / 9, y: -4.6, z: 0.95, f: 0.695, vx: 0.62, vy: 0.56, screen: { x: 25.5, y: 78, z: 12.2, w: 26, h: 11.6 }, arc: [36, 24] },
  phone: { aspect: 9 / 16, y: -4.6, z: 0.95, f: 1.15, vx: 0.5, vy: 0.68, screen: { x: 0, y: 78, z: 12.2, w: 26, h: 11.6 }, arc: [16, 16] },
}
export const PORTRAIT = '(max-aspect-ratio: 4/5)' // the phone picture is used below this shape

export function project(c: Camera, [x, y, z]: Point) {
  const depth = Math.max(0.3, y - c.y)
  const k = c.f / depth
  return { x: c.vx + x * k, y: c.vy - (z - c.z) * k * c.aspect, k }
}

/** The big screen's face, as CSS percentages of the picture. */
export function screenBox(c: Camera) {
  const s = c.screen
  const a = project(c, [s.x - s.w / 2, s.y, s.z + s.h])
  const b = project(c, [s.x + s.w / 2, s.y, s.z])
  const pc = (n: number) => `${(n * 100).toFixed(3)}%`
  return { left: pc(a.x), top: pc(a.y), width: pc(b.x - a.x), height: pc(b.y - a.y) }
}

export type Moment = 'four' | 'six' | 'wicket' | null
export const momentOf = (b: Ball): Moment => (b.wicket ? 'wicket' : b.runsBat === 6 ? 'six' : b.runsBat === 4 ? 'four' : null)
/** Bails only come off for some dismissals. */
export const breaksStumps = (b: Ball) => !!b.wicket && ['bowled', 'stumped', 'run out'].includes(b.wicket.kind)

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** Same ball, same path: a repeatable 0..1 from the sequence number. */
const pick = (seq: number, salt: number) => {
  const n = Math.sin(seq * 127.1 + salt * 311.7) * 43758.5453
  return n - Math.floor(n)
}

export interface Flight {
  at(ms: number): Point | null // null once the ball is dead
  outcomeAt: number // when the crowd knows: ball in the stand, over the rope, on the stumps
  end: number
}

export const DELIVERY = 720 // ms from the hand to the bat: about half real speed, so the eye can follow it
/** Four of the nine in the field; the others are square of the wicket or behind the camera. */
export const FIELDERS = [{ x: -13, y: 40 }, { x: 15, y: 42 }, { x: -25, y: 69 }, { x: 11, y: 73 }]

/**
 * The path of one delivery. The feed says what happened, not where the ball went, so the result decides the
 * kind of shot and the line, length and direction are picked from the ball's number.
 */
export function flightOf(b: Ball, c: Camera): Flight {
  const r = (salt: number) => pick(b.seq, salt)
  const wide = b.extraType === 'wide'
  const hand: Point = [0.4, 19.05, 2.32] // the bowler's, in the frame he lets go
  const blocked = !wide && !b.extraType && !b.runsBat && !b.wicket
  const pitchAt: Point = [wide ? 0.95 : lerp(-0.25, 0.2, r(2)), lerp(4.2, 8.2, r(3)), 0.036]
  const bowled = b.wicket?.kind === 'bowled'
  const through = blocked ? r(8) < 0.35 : !!b.extraType && !b.runsBat
  const met: Point = bowled
    ? [lerp(0.045, 0.095, r(4)), 0.02, 0.5] // past the outside edge
    : wide
      ? [1.25, 1.3, 0.6]
      : b.extraType === 'bye' || through
        ? [lerp(0.16, 0.3, r(4)), 1.8, lerp(0.4, 0.7, r(5))]
        : [lerp(-0.1, 0, r(4)), blocked ? 1.74 : 1.88, lerp(0.34, 0.46, r(5))] // the middle of the bat
  const split = 0.62 // share of the delivery before it pitches

  const delivery = (t: number): Point => {
    if (t < split) {
      const u = t / split
      return [lerp(hand[0], pitchAt[0], u), lerp(hand[1], pitchAt[1], u), lerp(hand[2], pitchAt[2], u) + 0.9 * u * (1 - u)]
    }
    const u = (t - split) / (1 - split)
    return [lerp(pitchAt[0], met[0], u), lerp(pitchAt[1], met[1], u), lerp(pitchAt[2], met[2], u) + 0.5 * u * (1 - u)]
  }

  // straight at the camera is where the bowler stands, so shots go to one side of him
  const left = r(6) < c.arc[0] / (c.arc[0] + c.arc[1])
  const angle = ((left ? -1 : 1) * lerp(5, left ? c.arc[0] : c.arc[1], r(7)) * Math.PI) / 180
  const away = (d: number, z: number): Point => [met[0] + Math.sin(angle) * d, met[1] + Math.cos(angle) * d, z]

  let after = 0
  let shot: (u: number) => Point = () => met
  if (b.wicket && !bowled) {
    after = b.wicket.kind === 'caught' ? 1300 : 420
    shot = b.wicket.kind === 'caught' ? (u) => away(52 * u, met[2] * (1 - u) + 1.4 * u + 42 * u * (1 - u)) : (u) => [lerp(met[0], 0, u), lerp(met[1], 0.02, u), lerp(met[2], 0.4, u)]
  } else if (b.runsBat === 6) {
    after = 1300
    shot = (u) => away(94 * u, met[2] + 13 * u + 44 * u * (1 - u))
  } else if (b.runsBat === 4) {
    after = 1150
    shot = (u) => away(73 * (1 - (1 - u) ** 1.35), 0.036 + Math.abs(Math.sin(u * 9)) * 0.9 * (1 - u) ** 2)
  } else if (b.runsBat > 0) {
    after = 900
    shot = (u) => away((16 + b.runsBat * 11) * (1 - (1 - u) ** 2), 0.036 + met[2] * (1 - u) ** 6)
  } else if (!b.wicket) {
    // beaten, or blocked: through to the keeper, or dead at the batter's feet
    after = through ? 230 : 520
    shot = through
      ? (u) => [lerp(met[0], met[0] * 1.5 + (met[0] < 0 ? -0.35 : 0.35), u), lerp(met[1], -2.4, u), lerp(met[2], met[2] * 0.95, u)]
      : (u) => [met[0] + lerp(-0.6, 0.6, r(9)) * u, met[1] + 2.6 * (1 - (1 - u) ** 2), Math.max(0.036, met[2] * (1 - u * 3))]
  }

  return {
    outcomeAt: DELIVERY + after,
    end: DELIVERY + after,
    at: (ms) => (ms < 0 || ms > DELIVERY + after ? null : ms < DELIVERY ? delivery(ms / DELIVERY) : shot((ms - DELIVERY) / Math.max(1, after))),
  }
}
