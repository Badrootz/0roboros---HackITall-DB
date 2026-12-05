// Shared rules of the tilt-ball game. backend/app/scoring/tilt_ball.py re-creates the same
// gust schedule from the same seed — if you change anything below, change it there too.

export const ACCEL = 2.2 // how hard full tilt pushes the ball (world units / s²)
export const FRICTION = 2.5
export const GUST_ACCEL = 2.0 // < ACCEL so a gust can always be countered
export const TARGET_R = 0.22
export const BALL_R = 0.06
export const GUST_COUNT = 7 // was 5: more chances to see a reaction (game ~21 s instead of ~16 s)
// "Magnet" control (camera / mouse): the hand is a cursor that pulls the ball like a spring.
// Strong enough to feel direct, too weak to hold the ball against a gust on its own —
// the player has to move the cursor against the wind.
// 0.8 (was 1.5): at 1.5 a hand held still kept the ball on target ~80% of the time, so players
// stopped reacting to gusts and scored "unsure". Keep in sync with backend/tests/sim_tilt_ball.py.
export const SPRING = 0.8

export type Gust = { t: number; angle: number; dur: number } // t, dur in ms since start

/** Tiny seeded PRNG (mulberry32). Same output as the Python port for the same seed. */
export function mulberry32(seed: number) {
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function gustSchedule(seed: number): { gusts: Gust[]; durationMs: number } {
  const r = mulberry32(seed)
  const gusts: Gust[] = []
  let t = 2000
  for (let i = 0; i < GUST_COUNT; i++) {
    t += 1800 + Math.floor(r() * 1200)
    const angle = r() * Math.PI * 2
    const dur = 400 + Math.floor(r() * 300)
    gusts.push({ t, angle, dur })
  }
  const last = gusts[gusts.length - 1]
  return { gusts, durationMs: last.t + last.dur + 1500 }
}

export type State = { x: number; y: number; vx: number; vy: number }

/** Advance physics by dt seconds with control (ux, uy) in [-1, 1] and current gust force. */
export function step(s: State, ux: number, uy: number, gx: number, gy: number, dt: number) {
  s.vx += (ux * ACCEL + gx - FRICTION * s.vx) * dt
  s.vy += (uy * ACCEL + gy - FRICTION * s.vy) * dt
  s.x += s.vx * dt
  s.y += s.vy * dt
  // keep the ball inside the round arena, soft bounce
  const r = Math.hypot(s.x, s.y)
  const max = 1 - BALL_R
  if (r > max) {
    const nx = s.x / r
    const ny = s.y / r
    s.x = nx * max
    s.y = ny * max
    const vn = s.vx * nx + s.vy * ny
    if (vn > 0) {
      s.vx -= 1.4 * vn * nx
      s.vy -= 1.4 * vn * ny
    }
  }
}

/** Spring pull from cursor (cx, cy) to the ball, as a control value in [-1, 1] for step(). */
export function magnetForce(cx: number, cy: number, s: State): [number, number] {
  const fx = SPRING * (cx - s.x)
  const fy = SPRING * (cy - s.y)
  const m = Math.hypot(fx, fy)
  return m > 1 ? [fx / m, fy / m] : [fx, fy]
}

export function gustAt(gusts: Gust[], tMs: number): [number, number] {
  for (const g of gusts) {
    if (tMs >= g.t && tMs < g.t + g.dur) {
      return [Math.cos(g.angle) * GUST_ACCEL, Math.sin(g.angle) * GUST_ACCEL]
    }
  }
  return [0, 0]
}
