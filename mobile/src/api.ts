// App ↔ backend contract. Mirrors docs/API.md (source of truth), backend/app/models.py and
// frontend/src/lib/api.ts — change them together (Claude skill `api-contract`).
//
// Tarpit rule: the app never learns a verdict or a trust score. Claim never answers "tarpit"
// (a sure bot gets a normal-looking game), and the game page never reports a verdict back.
import { API_URL, MOCK } from './config'

// ---- Devices ----
export type DeviceRegistration = {
  platform: 'android'
  model: string
  hardware_id?: string // sha256(ANDROID_ID + app salt), hex; same phone after reinstall -> same device
}
export type DeviceCredentials = {
  device_id: string
  device_token: string
  relinked?: boolean // true = known phone: same device + history, new token
}

/** Tutorial progress (3 games right after registering). Never the trust score. */
export type Onboarding = {
  games_done: number
  games_needed: number
  done: boolean
  next_kind: ChallengeKind | null
}

/** Different people (devices) met in person — reciprocal, deduplicated by the server. Never the score. */
export type PeopleMet = {
  met_24h: number
  met_7d: number
}

// ---- Verification sessions (QR flow) ----
/** What the site's page may show. The real status only reaches the site's server (siteverify). */
export type ShownAs = 'pending' | 'success' | 'denied'
/** Never 'tarpit'. allow → biometric confirm · challenge → game · step_up → game + biometric. */
export type ClaimDecision = 'allow' | 'challenge' | 'step_up'
export type ChallengeKind = 'tilt-ball' | 'sword' | 'rune' | 'light' | 'zone'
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
  steps?: number | null // daily total from the pedometer, >= 0; omit/null = not measured
}
export type BleContact = { peer_id: string; seen_at: string; rssi: number } // peer_id = their rotating id
export type RotatingId = { rotating_id: string; valid_from: string }
export type Ack = { ok: true }

// ---- WebView → app messages (sent by /play). `done` carries no verdict, on purpose. ----
export type PlayMessage = { type: 'done'; session_id?: string } | { type: 'error'; message: string }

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
  /** The token is shown once: keep it in SecureStore. */
  registerDevice: (body: DeviceRegistration) => post<DeviceCredentials>('/api/devices', body),
  onboarding: (token: string) => call<Onboarding>('/api/devices/me/onboarding', {}, token),
  /** 🟡 until P1 ships it (404 before that). */
  peopleMet: (token: string) => call<PeopleMet>('/api/devices/me/people', {}, token),
  /** 409 = already claimed by a device, 410 = expired. */
  claimSession: (sessionId: string, token: string) =>
    post<ClaimResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/claim`, {}, token),
  sendLocation: (summary: LocationDaySummary, token: string) =>
    post<Ack>('/api/signals/location', summary, token),
  sendBle: (contacts: BleContact[], token: string) =>
    post<Ack>('/api/signals/ble', { contacts }, token),
  sendRotatingId: (body: RotatingId, token: string) =>
    post<Ack>('/api/signals/rotating-id', body, token),
}

// EXPO_PUBLIC_MOCK=1 → canned answers, so the app can be tested without the backend.
const mock: typeof real = {
  health: async () => ({ status: 'ok (mock)' }),
  registerDevice: async () => ({ device_id: 'd_mock', device_token: 'mock-token' }),
  onboarding: async () => ({ games_done: 0, games_needed: 3, done: false, next_kind: 'tilt-ball' }),
  peopleMet: async () => ({ met_24h: 2, met_7d: 5 }),
  claimSession: async () => ({ decision: 'challenge', challenge_kind: 'tilt-ball' }),
  sendLocation: async () => ({ ok: true }),
  sendBle: async () => ({ ok: true }),
  sendRotatingId: async () => ({ ok: true }),
}

export const api = MOCK ? mock : real

/** WebView URLs. Inject window.OROBOROS = { token } before load — never put the token in a URL. */
export const playUrl = (sessionId: string, kind: ChallengeKind | null) =>
  `${API_URL}/play?session=${encodeURIComponent(sessionId)}&kind=${kind ?? 'tilt-ball'}`
export const onboardingUrl = (kind: ChallengeKind) => `${API_URL}/play?onboarding=1&kind=${kind}`

/** QR content is `oroboros://verify/<session_id>`. Returns the session id or null. */
export function parseVerifyQr(data: string): string | null {
  const m = /^oroboros:\/\/verify\/([A-Za-z0-9_-]+)$/.exec(data.trim())
  return m ? m[1] : null
}
