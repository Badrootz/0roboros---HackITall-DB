import type { TelemetryEvent } from './api'

/**
 * Collects raw input events for one challenge. Games call record(); the backend scores them.
 * Keep it raw: deciding what counts as "human" happens in backend/app/scoring/.
 */
export function createRecorder(start = performance.now()) {
  const events: TelemetryEvent[] = []
  const rec = {
    /** t defaults to "now"; pass it explicitly when you already have a frame timestamp. */
    record(type: string, data: TelemetryEvent['data'], t = performance.now() - start) {
      events.push({ t: Math.max(0, Math.round(t)), type, data })
    },
    events: () => events,
  }
  current = rec
  listenMotion()
  return rec
}

/**
 * Phone sensors during every game: the newest recorder gets `motion` events (~30 Hz) while it is
 * the current one. A real phone is never perfectly still (sensor noise, hand tremor) even when it
 * leans on something; an emulator sends constant values or none. Desktops send no events at all.
 */
let current: { record: (type: string, data: TelemetryEvent['data']) => void } | null = null
let listening = false
let lastMotion = 0
const r3 = (v: number) => Math.round(v * 1000) / 1000

function listenMotion() {
  if (listening || typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return
  listening = true
  window.addEventListener('devicemotion', (e) => {
    const now = performance.now()
    if (!current || now - lastMotion < 33) return
    const a = e.accelerationIncludingGravity
    if (!a || a.x == null || a.y == null || a.z == null) return
    lastMotion = now
    const r = e.rotationRate
    const data: TelemetryEvent['data'] = { ax: r3(a.x), ay: r3(a.y), az: r3(a.z) }
    if (r && r.alpha != null && r.beta != null && r.gamma != null)
      Object.assign(data, { rx: r3(r.alpha), ry: r3(r.beta), rz: r3(r.gamma) }) // gyroscope, deg/s
    current.record('motion', data)
  })
}

/**
 * iOS needs an explicit permission prompt for motion sensors, triggered by a user tap,
 * and only over HTTPS. Android/desktop just resolve true when the API exists.
 */
export async function requestMotionPermission(): Promise<boolean> {
  const DOE = (globalThis as any).DeviceOrientationEvent
  if (!DOE) return false
  if (typeof DOE.requestPermission === 'function') {
    try {
      return (await DOE.requestPermission()) === 'granted'
    } catch {
      return false
    }
  }
  return true
}

export const isSecure = () => window.isSecureContext
export const hasTouch = () => 'ontouchstart' in window || navigator.maxTouchPoints > 0

/**
 * A recorded game for tuning thresholds on real people (demo page only, never from /play).
 * Contains hand-point coordinates and game frames — never video. Re-score a folder of these with
 * `python -m scripts.rescore <folder>` in backend/.
 */
export type Recording = {
  format: 'oroboros-recording/1'
  tag: string // who played, e.g. "p01" — no real names
  kind: string // 'tilt-ball' | 'sword'
  seed: number
  challenge_id: string
  player: string // 'hand' | 'pointer' | 'bot' | 'sneaky' | ...
  recorded_at: string
  user_agent: string
  verdict: string
  human_score: number
  signals: Record<string, number>
  events: TelemetryEvent[]
}

export type RecordingDraft = Omit<Recording, 'format' | 'tag' | 'recorded_at' | 'user_agent'>

export function downloadRecording(draft: RecordingDraft, tag: string) {
  const clean = tag.trim().replace(/[^\w-]+/g, '_') || 'anon'
  const rec: Recording = {
    format: 'oroboros-recording/1',
    tag: clean,
    recorded_at: new Date().toISOString(),
    user_agent: navigator.userAgent,
    ...draft,
  }
  const stamp = rec.recorded_at.replace(/[:.]/g, '-').slice(0, 19)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(rec)], { type: 'application/json' }))
  a.download = `oroboros-${rec.kind}-${clean}-${rec.player}-${stamp}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
