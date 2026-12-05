// Thin wrapper over the backend. Shapes mirror docs/API.md + backend/app/models.py — change together
// (use the `api-contract` skill).

export type Challenge = {
  id: string
  kind: string
  seed: number
  expires_at: string
}

export type TelemetryEvent = {
  t: number // ms since challenge start
  type: string // 'pointer' | 'orientation' | 'motion' | 'key' | ...
  data: Record<string, number | string | boolean>
}

export type Verdict = {
  challenge_id: string
  human_score: number // 0..1
  verdict: 'human' | 'bot' | 'unsure'
  signals: Record<string, number>
}

// ---- verification sessions (QR flow) ----------------------------------------

export type SessionStatus = 'pending' | 'claimed' | 'allowed' | 'denied' | 'tarpit'
/** What the SITE may display. Tarpit is shown as 'success' — only /api/judge/* knows the truth. */
export type ShownAs = 'pending' | 'success' | 'denied'
export type Decision = 'allow' | 'challenge' | 'step_up' | 'tarpit'

export type NewSessionRequest = { site: string; action: string; amount?: number }
export type NewSession = { session_id: string; qr_url: string; expires_at: string }
export type SessionState = { status: SessionStatus; shown_as: ShownAs }
export type ClaimResult = { decision: Decision; challenge_kind: 'tilt-ball' | 'sword' | null }

// ---- devices (the app does this; the web "phone" at /phone too, for tests) -------

export type DeviceCreated = { device_id: string; device_token: string }

// ---- judge dashboard (demo only) -------------------------------------------

export type TrustPart = { value: number; reason: string } // value 0..1
export type JudgeSession = {
  session_id: string
  site: string
  action: string
  status: SessionStatus
  shown_as: ShownAs
  created_at: string
}
export type JudgeDevice = {
  device_id: string
  label: string
  trust: number // 0..100
  decision: Decision
  parts: Record<string, TrustPart> // games, routine, people, device, ...
  sessions: JudgeSession[]
}

// The Android app injects this before the page loads (never put the token in a URL).
declare global {
  interface Window {
    OROBOROS?: { token?: string }
    ReactNativeWebView?: { postMessage: (msg: string) => void }
  }
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  return res.json() as Promise<T>
}

function deviceAuth(): Record<string, string> {
  const token = window.OROBOROS?.token
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export const api = {
  health: () => fetch('/api/health').then((r) => json<{ status: string }>(r)),

  newChallenge: (kind: string, session?: string) => {
    const q = new URLSearchParams({ kind })
    if (session) q.set('session', session)
    // with a session the claiming device's token is required (401/403 otherwise)
    return fetch(`/api/challenge?${q}`, { headers: deviceAuth() }).then((r) => json<Challenge>(r))
  },

  /** With session_id (from /play) the result counts for the device + resolves the session. */
  verify: (challenge_id: string, telemetry: TelemetryEvent[], session_id?: string) =>
    fetch('/api/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...deviceAuth() },
      body: JSON.stringify(
        session_id ? { challenge_id, telemetry, session_id } : { challenge_id, telemetry },
      ),
    }).then((r) => json<Verdict>(r)),

  createSession: (body: NewSessionRequest) =>
    fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<NewSession>(r)),

  getSession: (id: string) =>
    fetch(`/api/sessions/${encodeURIComponent(id)}`).then((r) => json<SessionState>(r)),

  judgeDevices: () => fetch('/api/judge/devices').then((r) => json<JudgeDevice[]>(r)),

  registerDevice: (platform: string, model: string) =>
    fetch('/api/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform, model }),
    }).then((r) => json<DeviceCreated>(r)),

  claimSession: (id: string, token: string) =>
    fetch(`/api/sessions/${encodeURIComponent(id)}/claim`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => json<ClaimResult>(r)),
}
