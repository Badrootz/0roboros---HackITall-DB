// In-browser attackers for the demo. Both trace the rune perfectly (they read it from the canvas);
// the only way to catch them is HOW they move.
import { N, dist, type Rune } from './world'

export type RuneBotKind = 'bot' | 'sneaky'
/** Position (rune units) `ms` after it starts drawing. */
export type RuneController = (ms: number) => [number, number]

const T = 3600 // ms for the whole rune
const gauss = () =>
  Math.sqrt(-2 * Math.log(Math.random() + 1e-12)) * Math.cos(2 * Math.PI * Math.random())

/** Constant speed along the line (+ a little jitter). */
function linearBot(rune: Rune): RuneController {
  return (ms) => {
    const s = Math.min(1, ms / T) * rune.len
    let i = 1
    while (i < N - 1 && rune.cum[i] < s) i++
    const a = rune.P[i - 1]
    const b = rune.P[i]
    const f = Math.max(0, Math.min(1, (s - rune.cum[i - 1]) / (rune.cum[i] - rune.cum[i - 1] || 1)))
    return [a[0] + (b[0] - a[0]) * f + gauss() * 0.006, a[1] + (b[1] - a[1]) * f + gauss() * 0.006]
  }
}

/** "Sneaky": knows the two-thirds power law and slows down in curves exactly like a person, then adds
 * random jitter to look shaky. Caught because a hand drifts off the line smoothly, jitter doesn't. */
function lawBot(rune: Rune): RuneController {
  const P = rune.P
  const kap = P.map((_, i) => {
    const a = P[Math.max(0, i - 2)]
    const b = P[i]
    const c = P[Math.min(N - 1, i + 2)]
    const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
    const den = dist(a, b) * dist(b, c) * dist(a, c)
    return den > 1e-12 ? (2 * area2) / den : 0
  })
  const at = [0]
  for (let i = 1; i < N; i++)
    at.push(at[i - 1] + dist(P[i], P[i - 1]) * Math.min(200, Math.max(0.1, kap[i])) ** (1 / 3))
  const scale = T / at[N - 1]
  return (ms) => {
    let i = 1
    while (i < N - 1 && at[i] < ms / scale) i++
    return [P[i][0] + gauss() * 0.012, P[i][1] + gauss() * 0.012]
  }
}

export const makeRuneBot = (kind: RuneBotKind, rune: Rune): RuneController =>
  kind === 'bot' ? linearBot(rune) : lawBot(rune)
