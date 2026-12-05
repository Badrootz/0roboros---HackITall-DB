// In-browser attackers for the demo. They cheat on purpose (read the game state directly),
// so the only way to catch them is HOW they control the ball.
// They output a cursor position (rope control), like the camera/mouse player does.
import type { State } from './world'

export type BotKind = 'bot' | 'sneaky'
/** target = where the ring is now; bots steer the ball to it (positions relative to the target). */
export type Controller = (s: State, tMs: number, target: [number, number]) => [number, number]

const clamp = (v: number) => Math.max(-1, Math.min(1, v))
const KP = 3
const KD = 1

/** Perfect PD controller: reacts on the very next frame. */
function perfectBot(): Controller {
  return (s, _t, [tx, ty]) => [
    clamp(tx - KP * (s.x - tx) - KD * s.vx),
    clamp(ty - KP * (s.y - ty) - KD * s.vy),
  ]
}

/** "Sneaky" bot: adds a human-looking 250 ms delay and random jitter (softer gains so the delay
 * doesn't make it oscillate). */
function sneakyBot(delayMs = 250, noise = 0.06, kp = 1.5, kd = 0.6): Controller {
  const history: { t: number; s: State; tx: number; ty: number }[] = []
  const gauss = () =>
    Math.sqrt(-2 * Math.log(Math.random() + 1e-12)) * Math.cos(2 * Math.PI * Math.random())
  return (s, tMs, [tx, ty]) => {
    history.push({ t: tMs, s: { ...s }, tx, ty })
    while (history.length > 1 && history[1].t <= tMs - delayMs) history.shift()
    const { s: old, tx: otx, ty: oty } = history[0] // sees the ball AND the target 250 ms late
    return [
      clamp(otx - kp * (old.x - otx) - kd * old.vx + noise * gauss()),
      clamp(oty - kp * (old.y - oty) - kd * old.vy + noise * gauss()),
    ]
  }
}

export const makeBot = (kind: BotKind): Controller => (kind === 'bot' ? perfectBot() : sneakyBot())
