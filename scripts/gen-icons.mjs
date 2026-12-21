#!/usr/bin/env node
// Generates the PWA icons (a floodlit cricket ball) as PNGs with zero dependencies.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const out = path.resolve(process.argv[2] ?? 'web/public')

function crc32(buf) {
  let c
  const table = crc32.t ?? (crc32.t = Array.from({ length: 256 }, (_, n) => {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  }))
  let crc = 0xffffffff
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function png(size, rgba) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(td))
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
const clamp = (v) => Math.max(0, Math.min(1, v))

function draw(size, { maskable }) {
  const buf = Buffer.alloc(size * size * 4)
  const c = size / 2
  const R = size * (maskable ? 0.26 : 0.32)
  const ang = (-25 * Math.PI) / 180
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - c
      const dy = y + 0.5 - c
      const d = Math.hypot(dx, dy)
      // background: night sky with a floodlight glow from the top
      let col = mix([15, 20, 32], [38, 52, 30], clamp(1 - (y / size) * 1.6) * 0.8)
      // lime halo ring
      const ring = Math.abs(d - R * 1.22) - size * 0.012
      col = mix(col, [215, 255, 94], clamp(0.5 - ring) * 0.95)
      col = mix(col, [215, 255, 94], clamp(1 - Math.abs(d - R * 1.22) / (size * 0.09)) * 0.18)
      // the ball
      const inBall = clamp(R - d + 0.5)
      if (inBall > 0) {
        const shade = clamp(0.25 + ((dx + dy) / (2 * R)) * 0.5 + 0.25)
        let ball = mix([236, 72, 72], [120, 18, 24], shade)
        // seam: two parallel stitched lines across the ball
        const along = dx * Math.cos(ang) + dy * Math.sin(ang)
        const across = -dx * Math.sin(ang) + dy * Math.cos(ang)
        for (const off of [-R * 0.09, R * 0.09]) {
          const seam = Math.abs(across - off) - size * 0.006
          const stitch = Math.sin((along / R) * 22) > -0.2 ? 1 : 0.25
          ball = mix(ball, [255, 244, 236], clamp(0.5 - seam) * stitch * 0.95)
        }
        // specular highlight
        const hl = Math.hypot(dx + R * 0.35, dy + R * 0.4)
        ball = mix(ball, [255, 255, 255], clamp(1 - hl / (R * 0.35)) * 0.35)
        col = mix(col, ball, inBall)
      }
      const i = (y * size + x) * 4
      buf[i] = col[0]
      buf[i + 1] = col[1]
      buf[i + 2] = col[2]
      buf[i + 3] = 255
    }
  }
  return png(size, buf)
}

fs.mkdirSync(out, { recursive: true })
for (const [name, size, maskable] of [
  ['pwa-192.png', 192, false],
  ['pwa-512.png', 512, false],
  ['pwa-maskable-512.png', 512, true],
  ['apple-touch-icon.png', 180, false],
]) {
  fs.writeFileSync(path.join(out, name), draw(size, { maskable }))
  console.log('wrote', name)
}
