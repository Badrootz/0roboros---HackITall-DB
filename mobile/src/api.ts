// App ↔ backend contract. Mirrors docs/API.md (source of truth), backend/app/models.py and
// frontend/src/lib/api.ts — change them together (Claude skill `api-contract`).
import { API_URL, MOCK } from './config'

// ---- Devices ----
export type DeviceRegistration = { platform: 'android'; model: string }
export type DeviceCredentials = { device_id: string; device_token: string }

// ---- Verification sessions (QR flow) ----
export type SessionStatus = 'pending' | 'claimed' | 'allowed' | 'denied' | 'tarpit'
export type ClaimDecision = 'allow' | 'challenge' | 'step_up' | 'tarpit'
export type ChallengeKind = 'tilt-ball' | 'sword'
export type ClaimResponse = { decision: ClaimDecision; challenge_kind: ChallengeKind | null }

// ---- Signals (summaries only, never raw coordinates) ----
export type LocationDaySummary = {
  day: string // YYYY-MM-DD, device local date
  samples: number
  places: number
  regularity: number // 0..1
  moving_minutes: number
  night_home: boolean
  mocked_samples: number
}
export type BleContact = { peer_id: string; seen_at: string; rssi: number }
export type RotatingId = { rotating_id: string; valid_from: string }

// ---- WebView → app messages (sent by /play) ----
export type PlayMessage =
  | { type: 'done'; verdict: 'human' | 'bot' | 'unsure'; session_id: string }
  | { type: 'error'; message: string }

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

async function call<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  if (!API_URL) throw new ApiError(0, 'EXPO_PUBLIC_API_URL is not set (see mobile/.env.example)')
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  })
  if (!res.ok) throw new ApiError(res.status, `${res.status} ${await res.text()}`)
  return (await res.json()) as T
}

const post = <T>(path: string, body: unknown, token?: string) =>
  call<T>(path, { method: 'POST', body: JSON.stringify(body) }, token)

const real = {
  health: () => call<{ status: string }>('/api/health'),
  registerDevice: (body: DeviceRegistration) => post<DeviceCredentials>('/api/devices', body),
  claimSession: (sessionId: string, token: string) =>
    post<ClaimResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/claim`, {}, token),
  sendLocation: (summary: LocationDaySummary, token: string) =>
    post<unknown>('/api/signals/location', summary, token),
  sendBle: (contacts: BleContact[], token: string) =>
    post<unknown>('/api/signals/ble', { contacts }, token),
  sendRotatingId: (body: RotatingId, token: string) =>
    post<unknown>('/api/signals/rotating-id', body, token),
}

// EXPO_PUBLIC_MOCK=1 → canned answers, so the app can be tested before the backend endpoints exist.
const mock: typeof real = {
  health: async () => ({ status: 'ok (mock)' }),
  registerDevice: async () => ({ device_id: 'd_mock', device_token: 'mock-token' }),
  claimSession: async () => ({ decision: 'challenge', challenge_kind: 'tilt-ball' }),
  sendLocation: async () => ({}),
  sendBle: async () => ({}),
  sendRotatingId: async () => ({}),
}

export const api = MOCK ? mock : real

/** QR content is `oroboros://verify/<session_id>`. Returns the session id or null. */
export function parseVerifyQr(data: string): string | null {
  const m = /^oroboros:\/\/verify\/([A-Za-z0-9_-]+)$/.exec(data.trim())
  return m ? m[1] : null
}
