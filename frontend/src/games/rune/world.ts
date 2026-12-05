// Shared rules of the rune game. backend/app/scoring/rune.py re-creates the same rune from the same
// seed — if you change anything below, change it there too.
//
// The player traces a single-stroke rune in the air with the index fingertip. The game result is how
// much of it they covered; the HUMAN signal is how the speed changes along it: people slow down in
// curves (two-thirds power law, speed ∝ curvature^-1/3) and drift off / back onto the line smoothly.

import type { Hand } from '../../lib/hand'
import { mulberry32 } from '../tilt-ball/world'

export const N = 400 // points on the rune, evenly spaced along its length
export const TOL = 0.16 // how close (rune units, -1..1) counts as "on the line"
export const AIM_MS = 450 // hold on the start dot this long to begin
export const MAX_MS = 15000

type Pt = [number, number]

const SHAPES: Record<string, (u: number) => Pt> = {
  // loops joined by near-straight runs: big curvature contrast
  loops: (u) => {
    const t = 2 * Math.PI * 2.5 * u + 0.6
    return [t - 1.9 * Math.sin(t), -1.9 * Math.cos(t)]
  },
  trefoil: (u) => {
    const t = Math.PI * u
    const r = Math.cos(3 * t)
    return [r * Math.cos(t), r * Math.sin(t)]
  },
  spiral: (u) => {
    const t = 3.2 * Math.PI * u
    const r = 0.12 + 0.88 * u
    return [r * Math.cos(t), r * Math.sin(t)]
  },
  wave: (u) => [-1 + 2 * u, 0.5 * Math.sin(3 * Math.PI * u)],
  heart: (u) => {
    const t = 2 * Math.PI * u
    return [
      16 * Math.sin(t) ** 3,
      -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)),
    ]
  },
}
export const SHAPE_NAMES = Object.keys(SHAPES) // order matters: the seed picks by index

export type Rune = { name: string; P: Pt[]; cum: number[]; len: number }

export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])

export function makeRune(seed: number): Rune {
  const r = mulberry32(seed)
  const name = SHAPE_NAMES[Math.floor(r() * SHAPE_NAMES.length)]
  const rot = (r() - 0.5) * 0.7
  const mirror = r() < 0.5 ? -1 : 1
  const reverse = r() < 0.5
  let P: Pt[] = Array.from({ length: 3000 }, (_, i) => SHAPES[name](i / 2999))
  if (reverse) P.reverse()
  P = P.map(([x0, y]) => {
    const x = x0 * mirror
    return [x * Math.cos(rot) - y * Math.sin(rot), x * Math.sin(rot) + y * Math.cos(rot)]
  })
  // fit into -0.85..0.85, keep aspect
  const xs = P.map((p) => p[0])
  const ys = P.map((p) => p[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const k = 1.7 / Math.max(x1 - x0, y1 - y0)
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  P = P.map(([x, y]) => [(x - cx) * k, (y - cy) * k])
  // resample evenly by length: the drawn line must not leak the formula's own speed profile
  const rc = [0]
  for (let i = 1; i < P.length; i++) rc.push(rc[i - 1] + dist(P[i], P[i - 1]))
  const L = rc[rc.length - 1]
  const even: Pt[] = []
  for (let i = 0, j = 1; i < N; i++) {
    const s = (i / (N - 1)) * L
    while (j < P.length - 1 && rc[j] < s) j++
    const f = Math.max(0, Math.min(1, (s - rc[j - 1]) / (rc[j] - rc[j - 1] || 1)))
    even.push([
      P[j - 1][0] + (P[j][0] - P[j - 1][0]) * f,
      P[j - 1][1] + (P[j][1] - P[j - 1][1]) * f,
    ])
  }
  const cum = [0]
  for (let i = 1; i < N; i++) cum.push(cum[i - 1] + dist(even[i], even[i - 1]))
  return { name, P: even, cum, len: cum[N - 1] }
}

/** Furthest point reached along the rune: only moves forward, at most 10% per step, and only
 * while the cursor is on the line. The server repeats this to know how much was traced. */
export function advance(rune: Rune, prog: number, p: Pt): number {
  let best = prog
  for (let i = prog; i < Math.min(N, prog + 40); i++) if (dist(rune.P[i], p) < TOL) best = i
  return best
}

/** Index fingertip, only when the model clearly sees it: the finger is extended (not pointed at the
 * camera, which foreshortens it) and the tip isn't sitting on the thumb (the model swapped them).
 * Returns null on unsure frames — the game then freezes the cursor and asks for the finger up. */
export function fingertip(h: Hand): { x: number; y: number } | null {
  const d = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y)
  const size = d(h[0], h[9]) || 1e-3
  const tip = h[8]
  const extended = d(tip, h[5]) > 0.55 * size && d(tip, h[0]) > d(h[6], h[0])
  const apartFromThumb = d(tip, h[4]) > 0.35 * size
  return extended && apartFromThumb ? { x: tip.x, y: tip.y } : null
}
