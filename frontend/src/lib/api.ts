// Thin wrapper over the backend. Shapes mirror backend/app/models.py — change both together.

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

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  return res.json() as Promise<T>
}

export const api = {
  health: () => fetch('/api/health').then((r) => json<{ status: string }>(r)),

  newChallenge: (kind: string) =>
    fetch(`/api/challenge?kind=${encodeURIComponent(kind)}`).then((r) => json<Challenge>(r)),

  verify: (challenge_id: string, telemetry: TelemetryEvent[]) =>
    fetch('/api/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge_id, telemetry }),
    }).then((r) => json<Verdict>(r)),
}
