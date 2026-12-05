// Shared rules of the sword game. backend/app/scoring/sword.py re-creates the same drop schedule
// from the same seed — if you change anything below, change it there too.
//
// Swords fall one by one at seeded x positions; the player moves a catcher (palm = cursor, x only)
// under each one. On 2 of the 6 swords the wind throws the sword to the other side mid-fall
// (a "switch" feint): a human has already started moving the wrong way and must brake and turn.

import { mulberry32 } from '../tilt-ball/world'

export const DROP_COUNT = 6
export const FALL_MS = 1100 // spawn at the top → reaches the catch line
export const SWITCH_SLIDE_MS = 120 // how fast the wind throws the sword sideways
export const CATCH_W = 0.2 // |cursor - sword| at the catch line to count as caught
export const CATCH_Y = 0.8 // catch line (world y, -1 top .. 1 bottom)
export const TOP_Y = -0.95

export type Drop = {
  t: number // ms since start when the sword appears at the top
  x: number // where it appears (-1..1)
  switchAt: number | null // ms after t when the wind throws it (null = straight drop)
  x2: number // where it ends up (= x for straight drops)
}

export function dropSchedule(seed: number): { drops: Drop[]; durationMs: number } {
  const r = mulberry32(seed)
  // two distinct feint slots among drops 1..5 (never the first: let people learn the game)
  const sw1 = 1 + Math.floor(r() * 5)
  let sw2 = 1 + Math.floor(r() * 5)
  if (sw2 === sw1) sw2 = sw1 === 5 ? 1 : sw1 + 1

  const drops: Drop[] = []
  let t = 1500
  for (let i = 0; i < DROP_COUNT; i++) {
    if (i > 0) t += 1900 + Math.floor(r() * 900)
    // each sword appears on the other side of the last one, so every sword makes you move
    const a = r()
    const prev = i > 0 ? drops[i - 1].x2 : 0
    const x = i === 0 ? (a * 2 - 1) * 0.75 : -(prev >= 0 ? 1 : -1) * (0.25 + a * 0.5)
    const side = r() * 0.4 // always consumed, so both languages stay in step
    const feint = i === sw1 || i === sw2
    const switchAt = feint ? 300 + Math.floor(side * 500) : null // 300..500 ms into the fall
    const x2 = feint ? -(x >= 0 ? 1 : -1) * (0.35 + side) : x
    drops.push({ t, x, switchAt, x2 })
  }
  const last = drops[drops.length - 1]
  return { drops, durationMs: last.t + FALL_MS + 800 }
}

/** Sword x at `ms` after it appeared. */
export function swordX(d: Drop, ms: number): number {
  if (d.switchAt === null || ms <= d.switchAt) return d.x
  const k = Math.min(1, (ms - d.switchAt) / SWITCH_SLIDE_MS)
  return d.x + (d.x2 - d.x) * k
}

/** Sword y at `ms` after it appeared (accelerates like it's falling). */
export function swordY(ms: number): number {
  const p = Math.min(1, ms / FALL_MS)
  return TOP_Y + (CATCH_Y - TOP_Y) * (0.4 * p + 0.6 * p * p)
}

/** The sword in the air at time t (or null). */
export function activeDrop(drops: Drop[], t: number): Drop | null {
  for (const d of drops) if (t >= d.t && t < d.t + FALL_MS) return d
  return null
}
