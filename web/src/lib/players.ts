import atlas from '@/assets/stadium/players.json'
import kitUrl from '@/assets/stadium/players-kit.webp'
import kitSmallUrl from '@/assets/stadium/players-kit-small.webp'
import coloursUrl from '@/assets/stadium/players.webp'
import coloursSmallUrl from '@/assets/stadium/players-small.webp'
import shapeUrl from '@/assets/stadium/players-shape.webp'
import shapeSmallUrl from '@/assets/stadium/players-shape-small.webp'
import type { Camera } from './stadium'

/**
 * The people on the pitch: small pictures rendered with the stadium's own camera and lights (tools/stadium/players.py),
 * all on one sheet. The kit is white in the picture and painted here in the colours of the two teams, once per innings.
 * After that every frame is a copy of a few hundred pixels, which costs a graphics chip next to nothing.
 */
export type Who = 'batter' | 'bowler' | 'far'
export interface Kits {
  batting: string
  bowling: string
}
type Frame = [x: number, y: number, w: number, h: number, left: number, top: number]
const FRAMES = atlas.frames as unknown as Record<Who, Frame[]>
const PER = atlas.per as Record<Who, number>

/** Where the bowler stood when his frames were rendered. */
const HOME = { x: 0.62, y: 18.9 }

async function picture(url: string) {
  const im = new Image()
  im.src = url
  await im.decode()
  return im
}

export class Players {
  private sheet = document.createElement('canvas')
  private painted = ''

  private colours: HTMLImageElement
  private shape: HTMLImageElement
  private kit: HTMLImageElement
  private half: number // 0.5 on phones, where the sheet is half the size

  private constructor(colours: HTMLImageElement, shape: HTMLImageElement, kit: HTMLImageElement, half: number) {
    this.colours = colours
    this.shape = shape
    this.kit = kit
    this.half = half
    this.sheet.width = colours.naturalWidth
    this.sheet.height = colours.naturalHeight
  }

  static async load(small: boolean) {
    const [c, s, k] = await Promise.all((small ? [coloursSmallUrl, shapeSmallUrl, kitSmallUrl] : [coloursUrl, shapeUrl, kitUrl]).map(picture))
    return new Players(c!, s!, k!, small ? 0.5 : 1)
  }

  wear({ batting, bowling }: Kits) {
    if (this.painted === batting + bowling) return
    this.painted = batting + bowling
    const { width, height } = this.sheet
    const dye = document.createElement('canvas')
    dye.width = width
    dye.height = height
    const d = dye.getContext('2d')!
    d.drawImage(this.kit, 0, 0)
    d.globalCompositeOperation = 'source-in'
    const split = atlas.split * this.half
    d.save()
    d.beginPath()
    d.rect(0, 0, width, split)
    d.clip()
    d.fillStyle = batting
    d.fillRect(0, 0, width, split)
    d.restore()
    d.beginPath()
    d.rect(0, split, width, height - split)
    d.clip()
    d.fillStyle = bowling
    d.fillRect(0, split, width, height - split)

    const g = this.sheet.getContext('2d')!
    g.globalCompositeOperation = 'copy'
    g.drawImage(this.colours, 0, 0)
    g.globalCompositeOperation = 'multiply'
    g.drawImage(dye, 0, 0)
    g.globalCompositeOperation = 'destination-in'
    g.drawImage(this.shape, 0, 0)
  }

  /** Draws a frame where the camera would see it, and returns the rectangle it covers. `at` moves the bowler (or a fielder). */
  draw(g: CanvasRenderingContext2D, cam: Camera, w: number, h: number, who: Who, frame: number, at?: { x: number; y: number }): [number, number, number, number] {
    const [sx, sy, sw, sh, left, top] = FRAMES[who][frame]!
    let l = left, t = top, size = 1 / PER[who]
    if (at) {
      const from = HOME.y - cam.y, to = at.y - cam.y
      const s = from / to
      l = at.x / to + (left - HOME.x / from) * s
      t = -cam.z / to + (top + cam.z / from) * s
      size *= s
    }
    const k = cam.f * w
    const box: [number, number, number, number] = [cam.vx * w + l * k, cam.vy * h - t * k, sw * size * k, sh * size * k]
    const q = this.half
    g.drawImage(this.sheet, sx * q, sy * q, sw * q, sh * q, ...box)
    return box
  }
}
