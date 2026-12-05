// In-browser attackers for the demo. They cheat on purpose (read the game state directly),
// so the only way to catch them is HOW they control the ball.
// They output a cursor position (magnet control), like the camera/mouse player does.
import type { State } from './world'

export type BotKind = 'bot' | 'sneaky'
export type Controller = (s: State, tMs: number) => [number, number]

const clamp = (v: number) => Math.max(-1, Math.min(1, v))
const KP = 3
const KD = 1

/** Perfect PD controller: reacts on the very next frame. */
function perfectBot(): Controller {
  return (s) => [clamp(-KP * s.x - KD * s.vx), clamp(-KP * s.y - KD * s.vy)]
}

/** "Sneaky" bot: adds a human-looking 250 ms delay and random jitter (softer gains so the delay
 * doesn't make it oscillate). */
function sneakyBot(delayMs = 250, noise = 0.06, kp = 1.5, kd = 0.6): Controller {
  const history: { t: number; s: State }[] = []
  const gauss = () =>
    Math.sqrt(-2 * Math.log(Math.random() + 1e-12)) * Math.cos(2 * Math.PI * Math.random())
  return (s, tMs) => {
    history.push({ t: tMs, s: { ...s } })
    while (history.length > 1 && history[1].t <= tMs - delayMs) history.shift()
    const old = history[0].s
    return [
      clamp(-kp * old.x - kd * old.vx + noise * gauss()),
      clamp(-kp * old.y - kd * old.vy + noise * gauss()),
    ]
  }
}

export const makeBot = (kind: BotKind): Controller => (kind === 'bot' ? perfectBot() : sneakyBot())
