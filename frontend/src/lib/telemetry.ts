import type { TelemetryEvent } from './api'

/**
 * Collects raw input events for one challenge. Games call record(); the backend scores them.
 * Keep it raw: deciding what counts as "human" happens in backend/app/scoring/.
 */
export function createRecorder(start = performance.now()) {
  const events: TelemetryEvent[] = []
  return {
    /** t defaults to "now"; pass it explicitly when you already have a frame timestamp. */
    record(type: string, data: TelemetryEvent['data'], t = performance.now() - start) {
      events.push({ t: Math.max(0, Math.round(t)), type, data })
    },
    events: () => events,
  }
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
