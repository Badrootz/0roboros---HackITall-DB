// Shared rules of the tilt-ball game. backend/app/scoring/tilt_ball.py re-creates the same
// gust schedule from the same seed — if you change anything below, change it there too.

export const ACCEL = 2.2 // how hard full tilt pushes the ball (world units / s²)
export const FRICTION = 2.5
export const GUST_ACCEL = 2.0 // < ACCEL so a gust can always be countered
export const TARGET_R = 0.22
export const BALL_R = 0.06
export const GUST_COUNT = 7 // was 5: more chances to see a reaction (game ~21 s instead of ~16 s)
// Wind + jumping ring. Every scheduled event (seeded t, angle) is a gust that blows the ball away from
// the ring; every JUMP_EVERY-th event the ring also jumps to a new spot and the gust blows from there
// back toward the old one. The jumps force a real hand move even from players who barely fight the
// wind (pure wind: gentle players came out "unsure"). The scorer measures how a person starts
// pulling against each gust. Sim (60 seeds/player): humans 120/120 human, bots never human.
export const JUMP_R = 0.45 // spots lie on this circle (arena radius = 1)
export const JUMP_MIN = 0.3 // a spot closer than this to the previous one flips to the opposite side
export const JUMP_EVERY = 2 // events 1, 3, 5 jump; 0, 2, 4, 6 are plain gusts
export const JUMP_WIND = 2.0 // gust strength on a jump (plain gusts: GUST_ACCEL)
export const isJump = (i: number) => i % JUMP_EVERY === JUMP_EVERY - 1
// "Rope" control (camera / mouse): the hand is a cursor tied to the ball by a string. Slack string
// = no pull, the ball stays where it is; only a taut string (ball farther than ROPE_LEN
// from the cursor) pulls it. So a hand held still loses the ball and the player has to pull it back
// (was a magnet that always pulled: a still hand kept the ball ~60-80% on target -> "unsure").
// Keep in sync with backend/tests/sim_tilt_ball.py.
export const ROPE_LEN = 0.3 // arena radius = 1
export const ROPE_K = 3 // pull per unit of stretch beyond ROPE_LEN (capped at full force)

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

/** Rope pull from cursor (cx, cy) on the ball, as a control value in [-1, 1] for step().
 *  Zero while the rope is slack (ball within ROPE_LEN of the cursor). */
export function ropeForce(cx: number, cy: number, s: State): [number, number] {
  const dx = cx - s.x
  const dy = cy - s.y
  const d = Math.hypot(dx, dy)
  if (d <= ROPE_LEN) return [0, 0]
  const k = (ROPE_K * (d - ROPE_LEN)) / d
  const fx = k * dx
  const fy = k * dy
  const m = Math.hypot(fx, fy)
  return m > 1 ? [fx / m, fy / m] : [fx, fy]
}

/** Is the rope taut (pulling)? For drawing. */
export function ropeTaut(cx: number, cy: number, s: State): boolean {
  return Math.hypot(cx - s.x, cy - s.y) > ROPE_LEN
}

/** Target centre after each event (index i = after event i; unchanged on plain gusts). Mirrored in tilt_ball.py. */
export function targetSpots(gusts: Gust[]): [number, number][] {
  const spots: [number, number][] = []
  let prev: [number, number] = [0, 0]
  gusts.forEach((g, i) => {
    if (isJump(i)) {
      let p: [number, number] = [JUMP_R * Math.cos(g.angle), JUMP_R * Math.sin(g.angle)]
      if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) < JUMP_MIN) p = [-p[0], -p[1]]
      prev = p
    }
    spots.push(prev)
  })
  return spots
}

/** Where the target is at time tMs: centre before the first jump, then the latest spot. */
export function targetAt(gusts: Gust[], spots: [number, number][], tMs: number): [number, number] {
  let at: [number, number] = [0, 0]
  gusts.forEach((g, i) => {
    if (tMs >= g.t) at = spots[i]
  })
  return at
}

/** Wind force at time tMs, [0,0] = calm. Plain gust: GUST_ACCEL along its seeded angle; jump: JUMP_WIND
 *  from the new spot back toward the old one (= wind_dirs in tilt_ball.py). */
export function windAt(gusts: Gust[], spots: [number, number][], tMs: number): [number, number] {
  for (let i = 0; i < gusts.length; i++) {
    const g = gusts[i]
    if (tMs < g.t || tMs >= g.t + g.dur) continue
    if (!isJump(i)) return [Math.cos(g.angle) * GUST_ACCEL, Math.sin(g.angle) * GUST_ACCEL]
    const prev = i ? spots[i - 1] : [0, 0]
    const dx = prev[0] - spots[i][0]
    const dy = prev[1] - spots[i][1]
    const n = Math.hypot(dx, dy)
    return [(dx / n) * JUMP_WIND, (dy / n) * JUMP_WIND]
  }
  return [0, 0]
}
