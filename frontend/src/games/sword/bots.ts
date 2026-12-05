// In-browser attackers for the demo. They cheat on purpose (read where the sword is), so the only
// way to catch them is HOW they move: too fast, too regular, or jittery.
import { activeDrop, swordX, type Drop } from './world'

export type SwordBotKind = 'bot' | 'sneaky'
/** Returns the new cursor x (-1..1) given the current one. */
export type SwordController = (drops: Drop[], tMs: number, ux: number, dt: number) => number

const clamp = (v: number) => Math.max(-1, Math.min(1, v))
const target = (drops: Drop[], t: number, ux: number) => {
  const d = activeDrop(drops, t)
  return d ? swordX(d, t - d.t) : ux
}

/** Sees the sword instantly and moves there at a fixed top speed. */
function perfectBot(): SwordController {
  return (drops, t, ux, dt) => {
    const err = target(drops, t, ux) - ux
    const maxStep = 4 * dt
    return clamp(ux + Math.max(-maxStep, Math.min(maxStep, err)))
  }
}

/** "Sneaky" (same idea as the tilt-ball one): reacts 250 ms late, eases in, adds random
 * jitter to what it outputs every frame. backend/tests/sim_sword.py has the same bot. */
function sneakyBot(delayMs = 250, noise = 0.04): SwordController {
  const gauss = () =>
    Math.sqrt(-2 * Math.log(Math.random() + 1e-12)) * Math.cos(2 * Math.PI * Math.random())
  let u = 0 // where it "really" aims; the jitter is on top
  return (drops, t, _ux, dt) => {
    const goal = target(drops, t - delayMs, u)
    u += (goal - u) * Math.min(1, 9 * dt)
    return clamp(u + noise * gauss())
  }
}

export const makeSwordBot = (kind: SwordBotKind): SwordController =>
  kind === 'bot' ? perfectBot() : sneakyBot()
