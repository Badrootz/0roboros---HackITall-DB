// In-browser fake backend for the session + judge endpoints, so /bank and /judge work before P1's
// endpoints exist (and as a last-resort demo backup). Turn on with `?mock` in the URL.
// Sessions live in localStorage so /bank and /judge in two tabs see the same data.

import type {
  BankTransfer,
  JudgeDevice,
  JudgeSession,
  NewSession,
  NewSessionRequest,
  SessionState,
  ShownAs,
  SessionStatus,
} from './api'
import { api } from './api'

export const MOCK = new URLSearchParams(location.search).has('mock')

type MockSession = JudgeSession & { device_id?: string; expires_at: string }
const KEY = 'oroboros.mock.sessions'
const BALANCE = 'oroboros.mock.balance'
const START_BALANCE = 12_500

const load = (): MockSession[] => JSON.parse(localStorage.getItem(KEY) ?? '[]')
const save = (s: MockSession[]) => localStorage.setItem(KEY, JSON.stringify(s.slice(-30)))

const DEVICES: Omit<JudgeDevice, 'sessions'>[] = [
  {
    device_id: 'd_human',
    label: "Ana's Pixel (7 days)",
    trust: 86,
    decision: 'allow',
    parts: {
      games: { value: 0.82, reason: '6 games · reactions 280–520 ms, uneven like a person' },
      routine: { value: 0.9, reason: '7 days · same place every night · 3 regular places' },
      people: { value: 0.7, reason: 'met 4 other verified devices this week' },
      device: { value: 0.9, reason: 'registered 7 days ago · biometrics on · no mock GPS' },
    },
  },
  {
    device_id: 'd_bot',
    label: 'Emulator (5 min old)',
    trust: 12,
    decision: 'tarpit',
    parts: {
      games: { value: 0.1, reason: 'reacted in 96 ms to every gust, no corrections' },
      routine: { value: 0, reason: 'no location history' },
      people: { value: 0, reason: 'met nobody' },
      device: { value: 0.3, reason: 'registered 5 min ago · mocked GPS samples' },
    },
  },
]

function update(id: string, status: SessionStatus, shown_as: ShownAs, device_id?: string) {
  save(load().map((s) => (s.session_id === id ? { ...s, status, shown_as, device_id } : s)))
}

const delay = <T>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 150))

export const mockApi = {
  createSession: (body: NewSessionRequest): Promise<NewSession> => {
    const id = `s_${Math.random().toString(36).slice(2, 10)}`
    const expires_at = new Date(Date.now() + 2 * 60_000).toISOString()
    save([
      ...load(),
      {
        session_id: id,
        site: body.site,
        action: body.action,
        status: 'pending',
        shown_as: 'pending',
        created_at: new Date().toISOString(),
        expires_at,
      },
    ])
    return delay({ session_id: id, qr_url: `oroboros://verify/${id}`, expires_at })
  },

  getSession: (id: string): Promise<SessionState> => {
    const s = load().find((x) => x.session_id === id)
    if (!s) return Promise.reject(new Error('404 session not found'))
    return delay({ shown_as: s.shown_as })
  },

  judgeDevices: (): Promise<JudgeDevice[]> => {
    const sessions = load()
    return delay(
      DEVICES.map((d) => ({
        ...d,
        sessions: sessions.filter((s) => s.device_id === d.device_id).reverse(),
      })),
    )
  },

  bankBalance: () => delay({ balance: Number(localStorage.getItem(BALANCE) ?? START_BALANCE) }),

  /** Fake Lumen Bank server: money moves only if the (fake) real status is "allowed". */
  bankTransfer: (id: string, amount: number): Promise<BankTransfer> => {
    const s = load().find((x) => x.session_id === id)
    let balance = Number(localStorage.getItem(BALANCE) ?? START_BALANCE)
    if (s?.status === 'allowed') {
      balance -= amount
      localStorage.setItem(BALANCE, String(balance))
      return delay({ shown: 'success', real: 'done', balance })
    }
    if (s?.status === 'tarpit')
      return delay({ shown: 'success', real: 'blocked_for_review', balance })
    return delay({ shown: 'denied', real: 'denied', balance })
  },

  /** Pretend a phone claimed the session (buttons on /bank in mock mode). */
  simulate: (id: string, who: 'human' | 'bot') =>
    who === 'human'
      ? update(id, 'allowed', 'success', 'd_human')
      : update(id, 'tarpit', 'success', 'd_bot'), // bot is told "success" — that's the tarpit
}

/** Pages use this: real backend, or the fake one with ?mock. */
export const backend = MOCK
  ? mockApi
  : {
      createSession: api.createSession,
      getSession: api.getSession,
      judgeDevices: api.judgeDevices,
      bankBalance: api.bankBalance,
      bankTransfer: api.bankTransfer,
    }

/** Keep ?mock when linking between pages. */
export const withMock = (path: string) =>
  MOCK ? `${path}${path.includes('?') ? '&' : '?'}mock` : path
