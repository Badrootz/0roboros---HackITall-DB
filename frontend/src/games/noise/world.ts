// Shared rules of "Find the zone" (kind "zone"). backend/app/scoring/zone.py rebuilds the same zone
// path from the same seed — if you change anything below, change it there too.
//
// Units: the arena is a circle of radius 1 centred on (0, 0); x right, y down. Time t = ms since the
// scored part started (negative during the intro, when the outline is still visible).

import { mulberry32 } from '../tilt-ball/world'

export const PLAY_MS = 12000
export const INTRO_MS = 3000 // zone outlined, fading out (starts once the hand is seen)
export const ZONE_R = 0.28 // zone radius
export const BALL_R = 0.055
export const INSIDE_R = ZONE_R - BALL_R / 2 // ball centre closer than this to the zone centre = inside
export const PATH_A = 1 - ZONE_R - 0.02 // how far from the centre the zone's centre may wander
const PATH_SPEED = 1 // zone wander speed (tuned up from 0.45 / 0.6 / 0.85 by playing with the hand)
export const TICK_MS = 1000 / 60 // fixed physics step
export const SPRING = 60 // ball follows the cursor: critically damped, ~0.1 s lag, no overshoot
export const DAMP = 15.5
export const CURSOR_REACH = 0.92 // hand cursor -1..1 → arena units

export type ZonePath = { dir: [number, number]; p: number[] }

/** Everything the seed decides: the noise's sliding direction and the zone's wandering path. */
export function zonePath(seed: number): ZonePath {
  const r = mulberry32(seed)
  const a = r() * Math.PI * 2
  const f = () => (0.35 + r() * 0.6) * PATH_SPEED
  const ph = () => r() * Math.PI * 2
  // evaluated left to right — the Python port draws in the same order
  const p = [f(), f() * 1.7, f(), f() * 1.7, ph(), ph(), ph(), ph()]
  return { dir: [Math.cos(a), Math.sin(a)], p }
}

/** Zone centre at `tMs` (two sines per axis, kept inside the arena). */
export function zoneAt({ p }: ZonePath, tMs: number): [number, number] {
  const t = tMs / 1000
  let x = PATH_A * (0.6 * Math.sin(p[0] * t + p[4]) + 0.4 * Math.sin(p[1] * t + p[5]))
  let y = PATH_A * (0.6 * Math.sin(p[2] * t + p[6]) + 0.4 * Math.sin(p[3] * t + p[7]))
  const d = Math.hypot(x, y)
  if (d > PATH_A) {
    x *= PATH_A / d
    y *= PATH_A / d
  }
  return [x, y]
}

export type Ball = { x: number; y: number; vx: number; vy: number }

/** One fixed physics tick: the ball is pulled toward the cursor and stays inside the arena. */
export function stepBall(b: Ball, cx: number, cy: number) {
  const dt = TICK_MS / 1000
  b.vx += (SPRING * (cx - b.x) - DAMP * b.vx) * dt
  b.vy += (SPRING * (cy - b.y) - DAMP * b.vy) * dt
  b.x += b.vx * dt
  b.y += b.vy * dt
  const r = Math.hypot(b.x, b.y)
  const max = 1 - BALL_R
  if (r > max) {
    b.x *= max / r
    b.y *= max / r
  }
}
