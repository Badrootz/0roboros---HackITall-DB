// Shared rules of the light check (liveness: gestures + light). backend/app/scoring/light.py
// re-creates the same colour schedule and the same commands from the same seed — if you change
// anything below, change it there too.
//
// For 12 s the screen changes colour on a seeded schedule; a real face in front of it picks up that
// colour (reflection). A photo, a replayed video or a deepfake fed through a virtual camera doesn't.
// Meanwhile the player is asked for 3 random hand gestures, one at a time, which must appear after
// the command (not already held up). At most 2 colour changes per second (photosensitivity: < 3).

import { mulberry32 } from '../tilt-ball/world'

export const DUR = 12000
const MIN_MS = 500
const MAX_MS = 900
export const COLORS: [number, number, number][] = [
  [255, 40, 40],
  [40, 255, 40],
  [40, 40, 255],
  [255, 255, 40],
  [255, 40, 255],
  [40, 255, 255],
]

export type Step = { t: number; c: [number, number, number] }

export function schedule(seed: number): Step[] {
  const r = mulberry32(seed)
  const out: Step[] = []
  let t = 0
  let prev = -1
  while (t < DUR + 1000) {
    let i: number
    do i = Math.floor(r() * COLORS.length)
    while (i === prev)
    out.push({ t, c: COLORS[i] })
    prev = i
    t += MIN_MS + Math.floor(r() * (MAX_MS - MIN_MS))
  }
  return out
}

export function colorAt(steps: Step[], t: number): [number, number, number] {
  let c = steps[0].c
  for (const s of steps) {
    if (s.t > t) break
    c = s.c
  }
  return c
}

// MediaPipe gesture names → what the player sees. Thumb_Down left out (confused with Thumb_Up).
export const GESTURES: [string, string, string][] = [
  ['Victory', '✌️', 'Peace sign'],
  ['Thumb_Up', '👍', 'Thumbs up'],
  ['Open_Palm', '✋', 'Open palm'],
  ['Closed_Fist', '✊', 'Fist'],
  ['Pointing_Up', '☝️', 'Point up'],
  ['ILoveYou', '🤟', 'Rock on'],
]
export const COMMAND_STARTS = [1500, 5000, 8500] // each command lasts until the next (or DUR)
export const HOLD_FRAMES = 4 // frames in a row the gesture must be held
export const MIN_SCORE = 0.55

export type Command = { start: number; end: number; name: string; icon: string; label: string }

/** 3 different gestures from the seed (a separate PRNG stream from the colours). */
export function commands(seed: number): Command[] {
  const r = mulberry32(seed + 1)
  const pool = [...GESTURES]
  return COMMAND_STARTS.map((start, k) => {
    const [name, icon, label] = pool.splice(Math.floor(r() * pool.length), 1)[0]
    return { start, end: COMMAND_STARTS[k + 1] ?? DUR, name, icon, label }
  })
}
