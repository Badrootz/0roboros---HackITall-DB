// Demo games log: every round played from the "Demo games" list (raw input + the server's verdict and
// signals, captured in the WebView by Play.tsx's FETCH_LOGGER) plus a snapshot of everything the trust
// score is built from on this phone. "Export" sends one JSON over USB to the laptop:
//   adb reverse tcp:8799 tcp:8799  +  python mobile/scripts/receive_log.py   → mobile/demo-logs/*.json
// Demo rounds are played WITHOUT the device token: scored by the server, never counted for this phone.
import { api } from './api'
import { subscribe, type BleState } from './ble'
import { API_URL } from './config'
import { loadDevice } from './device'
import { todaySteps, todaySummary } from './location'

export const RECEIVER_URL = 'http://localhost:8799/'

const rounds: Record<string, unknown>[] = []
const listeners = new Set<(n: number) => void>()

export function addRound(round: Record<string, unknown>) {
  rounds.push(round)
  listeners.forEach((l) => l(rounds.length))
}
export const roundCount = () => rounds.length
export function onRounds(l: (n: number) => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}
export function clearRounds() {
  rounds.length = 0
  listeners.forEach((l) => l(0))
}

const settle = <T,>(p: Promise<T>) => p.catch((e) => ({ error: String(e?.message ?? e) }))

function bleNow(): Promise<BleState | null> {
  return new Promise((resolve) => {
    let off = () => {}
    const timer = setTimeout(() => (off(), resolve(null)), 1000)
    off = subscribe((s) => {
      clearTimeout(timer)
      setTimeout(() => off(), 0)
      resolve(s)
    })
  })
}

/** Everything the trust score uses for this phone, as the phone and the server see it right now. */
async function snapshot() {
  const device = await loadDevice().catch(() => null)
  const judge = await settle(
    fetch(`${API_URL}/api/judge/devices`).then((r) => r.json() as Promise<{ device_id: string }[]>),
  )
  return {
    backend: API_URL,
    device_id: device?.device_id ?? null,
    phone: {
      location_today: await settle(todaySummary()),
      steps_today: await settle(todaySteps()),
      bluetooth: await bleNow(),
    },
    server: {
      people_met: device ? await settle(api.peopleMet(device.device_token)) : null,
      // trust (0-100), decision and every part (games, routine, people, device, env…) with value + reason
      trust: Array.isArray(judge) ? (judge.find((d) => d.device_id === device?.device_id) ?? null) : judge,
    },
  }
}

export async function exportLog(): Promise<string> {
  const body = JSON.stringify({
    exported_at: new Date().toISOString(),
    note: 'demo rounds are played without the device token: scored, but not counted in this phone\'s trust',
    snapshot: await snapshot(),
    rounds,
  })
  const r = await fetch(RECEIVER_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
  if (!r.ok) throw new Error(`receiver answered ${r.status}`)
  return `${rounds.length} rounds, ${(body.length / 1024).toFixed(0)} KB → ${await r.text()}`
}
