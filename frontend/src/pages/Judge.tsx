import { useEffect, useState } from 'react'
import type { Decision, JudgeDevice, JudgeSession } from '../lib/api'
import { backend, MOCK, withMock } from '../lib/mock'

// Judge dashboard (demo only): the ONLY place that shows the hidden trust score and the truth
// behind tarpitted sessions. Polls GET /api/judge/devices.

const POLL_MS = 2000
// `?big`: projector view — one device, huge numbers, "site saw vs really" (readable from the back)
const BIG = new URLSearchParams(location.search).has('big')

const DECISION: Record<Decision, [string, string]> = {
  allow: ['allow', 'bg-emerald-500/15 text-emerald-400'],
  challenge: ['challenge', 'bg-sky-500/15 text-sky-400'],
  step_up: ['step-up', 'bg-amber-500/15 text-amber-400'],
  tarpit: ['tarpit', 'bg-red-500/15 text-red-400'],
}

const PART_LABEL: Record<string, string> = {
  games: 'How they play',
  routine: 'Daily routine',
  people: 'People met',
  device: 'Device',
  consistency: 'Consistency',
  env: 'Clean environment',
}

const barColor = (v: number) =>
  v >= 0.75 ? 'bg-emerald-400' : v >= 0.4 ? 'bg-amber-400' : 'bg-red-400'

export default function Judge() {
  const [devices, setDevices] = useState<JudgeDevice[] | null>(null)
  const [error, setError] = useState('')
  const [big, setBig] = useState(BIG)

  useEffect(() => {
    let alive = true
    const load = () =>
      backend
        .judgeDevices()
        .then((d) => alive && (setDevices(d), setError('')))
        .catch((e) => alive && setError(String(e)))
    load()
    const id = setInterval(load, POLL_MS)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])

  return (
    <div className="min-h-full bg-zinc-950 p-6 text-zinc-100">
      {big && devices && devices.length > 0 ? (
        <Projector devices={devices} onExit={() => setBig(false)} />
      ) : (
        <>
          <header className="mx-auto flex max-w-6xl items-baseline justify-between">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">0roboros · judge view</h1>
              <p className="text-sm text-zinc-400">
                Hidden trust factor per device. Sites never see this — they only get a decision.
              </p>
            </div>
            <div className="flex gap-4 text-sm text-zinc-400">
              <button onClick={() => setBig(true)} className="underline">
                projector view
              </button>
              <a href={withMock('/bank')} className="underline">
                open Lumen Bank
              </a>
            </div>
          </header>

          {MOCK && <p className="mx-auto mt-2 max-w-6xl text-xs text-amber-400">mock data</p>}
          {error && (
            <p className="mx-auto mt-4 max-w-6xl text-sm text-red-400">
              {error} — backend not ready? try {location.pathname}?mock
            </p>
          )}

          <main className="mx-auto mt-6 grid max-w-6xl gap-6 lg:grid-cols-2">
            {devices?.map((d) => (
              <DeviceCard key={d.device_id} d={d} />
            ))}
            {devices?.length === 0 && <p className="text-zinc-500">No devices yet.</p>}
          </main>
        </>
      )}
    </div>
  )
}

function DeviceCard({ d }: { d: JudgeDevice }) {
  const [label, cls] = DECISION[d.decision] ?? [d.decision, 'bg-zinc-700']
  return (
    <section className="rounded-2xl bg-zinc-900 p-6 ring-1 ring-zinc-800">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-lg font-semibold">{d.label}</h2>
          <p className="font-mono text-xs text-zinc-500">{d.device_id}</p>
        </div>
        <span className={`rounded-full px-3 py-1 text-sm font-medium ${cls}`}>{label}</span>
      </div>

      <div className="mt-5 flex items-end gap-3">
        <span className="text-5xl font-semibold tabular-nums">{Math.round(d.trust)}</span>
        <span className="pb-1.5 text-sm text-zinc-500">/ 100 trust</span>
      </div>
      <div className="mt-2 h-2 rounded-full bg-zinc-800">
        <div
          className={`h-2 rounded-full ${barColor(d.trust / 100)}`}
          style={{ width: `${Math.max(2, d.trust)}%` }}
        />
      </div>

      <dl className="mt-6 space-y-4">
        {Object.entries(d.parts).map(([k, p]) => (
          <div key={k}>
            <div className="flex justify-between text-sm">
              <dt className="text-zinc-300">{PART_LABEL[k] ?? k}</dt>
              <dd className="font-mono text-zinc-400">{Math.round(p.value * 100)}%</dd>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-zinc-800">
              <div
                className={`h-1.5 rounded-full ${barColor(p.value)}`}
                style={{ width: `${Math.max(2, p.value * 100)}%` }}
              />
            </div>
            <p className="mt-1 text-xs text-zinc-500">{p.reason}</p>
          </div>
        ))}
      </dl>

      <h3 className="mt-6 text-sm font-medium text-zinc-400">Recent verifications</h3>
      {d.sessions.length === 0 ? (
        <p className="mt-2 text-xs text-zinc-600">none yet</p>
      ) : (
        <ul className="mt-2 space-y-1.5 text-sm">
          {d.sessions.slice(0, 6).map((s) => (
            <SessionRow key={s.session_id} s={s} />
          ))}
        </ul>
      )}
    </section>
  )
}

function SessionRow({ s }: { s: JudgeSession }) {
  const tarpit = s.status === 'tarpit'
  const time = new Date(s.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return (
    <li
      className={`flex items-center justify-between rounded-lg px-3 py-2 ${tarpit ? 'bg-red-500/10' : 'bg-zinc-800/60'}`}
    >
      <span className="text-zinc-300">
        {time} · {s.site} · {s.action}
      </span>
      <span className="text-xs">
        <span className={tarpit ? 'font-semibold text-red-400' : 'text-zinc-300'}>{s.status}</span>
        <span className="text-zinc-500"> · site saw </span>
        <span className="text-zinc-300">{s.shown_as}</span>
      </span>
    </li>
  )
}

const latest = (d: JudgeDevice) => d.sessions[0]?.created_at ?? ''

/** Projector view: the device with the newest verification (or the one clicked), big. */
function Projector({ devices, onExit }: { devices: JudgeDevice[]; onExit: () => void }) {
  const [pinned, setPinned] = useState<string | null>(null)
  const newest = [...devices].sort((a, b) => latest(b).localeCompare(latest(a)))[0]
  const d = devices.find((x) => x.device_id === pinned) ?? newest
  const [label, cls] = DECISION[d.decision] ?? [d.decision, 'bg-zinc-700']
  const last = d.sessions[0]

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5">
      <header className="flex items-center justify-between text-zinc-400">
        <span className="text-xl">0roboros · hidden trust factor (sites never see this)</span>
        <button onClick={onExit} className="text-sm underline">
          all devices
        </button>
      </header>

      <section className="grid items-start gap-8 lg:grid-cols-[1fr_1.2fr]">
        <div>
          <h2 className="text-3xl font-semibold">{d.label}</h2>
          <div className="mt-4 flex items-end gap-4">
            <span className="text-[7.5rem] leading-none font-bold tabular-nums">
              {Math.round(d.trust)}
            </span>
            <span className="pb-4 text-3xl text-zinc-500">/ 100</span>
          </div>
          <div className="mt-4 h-5 rounded-full bg-zinc-800">
            <div
              className={`h-5 rounded-full ${barColor(d.trust / 100)}`}
              style={{ width: `${Math.max(2, d.trust)}%` }}
            />
          </div>
          <span
            className={`mt-5 inline-block rounded-full px-6 py-2 text-3xl font-semibold ${cls}`}
          >
            {label}
          </span>
        </div>

        <dl className="space-y-2.5">
          {Object.entries(d.parts).map(([k, p]) => (
            <div key={k}>
              <div className="flex justify-between text-xl">
                <dt>{PART_LABEL[k] ?? k}</dt>
                <dd className="font-mono text-zinc-400">{Math.round(p.value * 100)}%</dd>
              </div>
              <div className="mt-1 h-2.5 rounded-full bg-zinc-800">
                <div
                  className={`h-2.5 rounded-full ${barColor(p.value)}`}
                  style={{ width: `${Math.max(2, p.value * 100)}%` }}
                />
              </div>
              <p className="mt-0.5 truncate text-sm text-zinc-500">{p.reason}</p>
            </div>
          ))}
        </dl>
      </section>

      {last && <Truth s={last} />}

      {devices.length > 1 && (
        <nav className="flex flex-wrap gap-2">
          {devices.map((x) => (
            <button
              key={x.device_id}
              onClick={() => setPinned(x.device_id === pinned ? null : x.device_id)}
              className={`rounded-full px-4 py-1.5 text-sm ${x.device_id === d.device_id ? 'bg-zinc-100 text-zinc-900' : 'bg-zinc-800 text-zinc-300'}`}
            >
              {x.label} · {Math.round(x.trust)}
            </button>
          ))}
          <span className="self-center text-xs text-zinc-600">
            {pinned
              ? 'pinned — click again to follow the newest'
              : 'following the newest verification'}
          </span>
        </nav>
      )}
    </div>
  )
}

const REALLY: Record<string, [string, string]> = {
  allowed: ['✓ allowed', 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/40'],
  tarpit: ['🛑 blocked — bot, fed a fake success', 'bg-red-500/15 text-red-400 ring-red-500/50'],
  denied: ['✕ denied', 'bg-amber-500/15 text-amber-400 ring-amber-500/40'],
  claimed: ['… playing', 'bg-zinc-800 text-zinc-300 ring-zinc-700'],
  pending: ['… waiting for the phone', 'bg-zinc-800 text-zinc-300 ring-zinc-700'],
}
const SAW: Record<string, [string, string]> = {
  success: ['✓ success', 'text-emerald-400'],
  denied: ['✕ denied', 'text-amber-400'],
  pending: ['… waiting', 'text-zinc-400'],
}

/** The jury moment: what the site (and the bot) saw vs what 0roboros really decided. */
function Truth({ s }: { s: JudgeSession }) {
  const [saw, sawCls] = SAW[s.shown_as] ?? [s.shown_as, 'text-zinc-300']
  const [really, reallyCls] = REALLY[s.status] ?? [s.status, 'bg-zinc-800 ring-zinc-700']
  const time = new Date(s.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return (
    <section className="grid gap-5 md:grid-cols-2">
      <div className="rounded-3xl bg-zinc-900 p-6 ring-1 ring-zinc-800">
        <p className="text-xl text-zinc-400">
          {s.site} saw · {s.action} · {time}
        </p>
        <p className={`mt-2 text-5xl font-bold ${sawCls}`}>{saw}</p>
      </div>
      <div className={`rounded-3xl p-6 ring-2 ${reallyCls}`}>
        <p className="text-xl opacity-70">0roboros really decided</p>
        <p className="mt-2 text-4xl font-bold">{really}</p>
      </div>
    </section>
  )
}
