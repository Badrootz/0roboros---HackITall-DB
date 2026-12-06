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
/** Internal decision (only /api/judge shows 'tarpit'). */
export type Decision = 'allow' | 'challenge' | 'step_up' | 'tarpit'
/** What claim returns: never 'tarpit' — a sure bot gets a decoy 'challenge'. */
export type ClaimDecision = 'allow' | 'challenge' | 'step_up'

export type NewSessionRequest = { site: string; action: string; amount?: number }
export type NewSession = { session_id: string; qr_url: string; expires_at: string }
/** Public session state: only what the page may show (no real status — that's server-side siteverify). */
export type SessionState = { shown_as: ShownAs }
export type ClaimResult = { decision: ClaimDecision; challenge_kind: 'tilt-ball' | 'sword' | 'rune' | 'light' | 'zone' | null }
/** POST /api/verify in session mode answers only this (no verdict / score / signals). */
export type SessionVerifyAck = { ok: true }

// ---- demo bank server (Lumen Bank, fictional) --------------------------------

/** `real` is for the demo panel only; show the customer `shown`. */
export type BankTransfer = {
  shown: 'success' | 'denied'
  real: 'done' | 'blocked_for_review' | 'denied'
  balance: number
}

// ---- devices (the app does this; the web "phone" at /phone too, for tests) -------

export type DeviceCreated = { device_id: string; device_token: string; relinked?: boolean }
/** Tutorial progress (3 games after registering). Never the trust score. */
export type Onboarding = {
  games_done: number
  games_needed: number
  done: boolean
  next_kind: 'tilt-ball' | 'sword' | 'rune' | 'light' | 'zone' | null
}

/** GET /api/devices/me/people (app only): different people met in person, reciprocal. Never the score. */
export type PeopleMet = { met_24h: number; met_7d: number }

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

  /** Without a session (web demo): the full verdict.
   * @deprecated with `session_id` — the backend now answers only {ok: true}; use `verifySession`. */
  verify: (challenge_id: string, telemetry: TelemetryEvent[], session_id?: string) =>
    fetch('/api/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...deviceAuth() },
      body: JSON.stringify(
        session_id ? { challenge_id, telemetry, session_id } : { challenge_id, telemetry },
      ),
    }).then((r) => json<Verdict>(r)),

  /** From /play in a session: counts for the device + resolves the session. Learns nothing back. */
  verifySession: (challenge_id: string, telemetry: TelemetryEvent[], session_id: string) =>
    fetch('/api/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...deviceAuth() },
      body: JSON.stringify({ challenge_id, telemetry, session_id }),
    }).then((r) => json<SessionVerifyAck>(r)),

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

  onboarding: (token: string) =>
    fetch('/api/devices/me/onboarding', {
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => json<Onboarding>(r)),

  /** Lumen Bank's server: moves money only if siteverify says "allowed". */
  bankTransfer: (session_id: string, amount: number) =>
    fetch('/demo-bank/transfer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id, amount }),
    }).then((r) => json<BankTransfer>(r)),

  bankBalance: () => fetch('/demo-bank/balance').then((r) => json<{ balance: number }>(r)),

  claimSession: (id: string, token: string) =>
    fetch(`/api/sessions/${encodeURIComponent(id)}/claim`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => json<ClaimResult>(r)),
}
