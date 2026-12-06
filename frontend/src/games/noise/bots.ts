// In-browser attackers for the demo. They cheat on purpose (read the zone's path from the seed, like
// a bot that reverse-engineered the page), so the only way to catch them is HOW they follow it.
// backend/tests/sim_zone.py has the same two bots.
import { zoneAt, type ZonePath } from './world'

export type ZoneBotKind = 'bot' | 'sneaky'
/** Returns the cursor (arena units) for this tick. */
export type ZoneController = (path: ZonePath, tMs: number, dt: number) => [number, number]

/** Knows exactly where the zone is, every tick: zero lag. */
function perfectBot(): ZoneController {
  return (path, t) => zoneAt(path, t)
}

/** Follows the zone 250 ms late, eases in, adds random jitter to every tick. */
function sneakyBot(delayMs = 250, noise = 0.04): ZoneController {
  const gauss = () =>
    Math.sqrt(-2 * Math.log(Math.random() + 1e-12)) * Math.cos(2 * Math.PI * Math.random())
  let u: [number, number] | null = null
  return (path, t, dt) => {
    const [gx, gy] = zoneAt(path, t - delayMs)
    u = u ?? [gx, gy]
    const k = Math.min(1, 9 * dt)
    u = [u[0] + (gx - u[0]) * k, u[1] + (gy - u[1]) * k]
    return [u[0] + noise * gauss(), u[1] + noise * gauss()]
  }
}

export const makeZoneBot = (kind: ZoneBotKind): ZoneController =>
  kind === 'bot' ? perfectBot() : sneakyBot()
