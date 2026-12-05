import QRCode from 'qrcode'
import { useEffect, useRef, useState } from 'react'
import type { BankTransfer, NewSession } from '../lib/api'
import { backend, MOCK, mockApi, withMock } from '../lib/mock'

// Lumen Bank — a FICTIONAL bank for the demo (never real bank names/logos).
// Transfer → POST /api/sessions → QR → phone scans with 0roboros → we poll until shown_as is final →
// the bank's SERVER (/demo-bank/transfer) asks 0roboros for the real outcome (siteverify) and moves
// money only if it is "allowed". A tarpitted bot is shown "success" but nothing moves.
// The dark "Bank server" panel is demo-only: a real bank never sends `real` to the browser.

type Ledger = { at: string; amount: number; to: string } & Pick<BankTransfer, 'shown' | 'real'>

type Step = 'form' | 'verify' | 'success' | 'denied' | 'expired' | 'error'

const POLL_MS = 1500
// `?dev`: link under the QR that opens the web phone (/phone) — test the flow without the app
const DEV = new URLSearchParams(location.search).has('dev')
const fmt = (n: number) =>
  n.toLocaleString('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 })

export default function Bank() {
  const [step, setStep] = useState<Step>('form')
  const [amount, setAmount] = useState(500)
  const [to, setTo] = useState('Maria Ionescu')
  const [session, setSession] = useState<NewSession | null>(null)
  const [error, setError] = useState('')
  const [balance, setBalance] = useState<number | null>(null)
  const [ledger, setLedger] = useState<Ledger[]>([])
  const settled = useRef<string | null>(null) // session already sent to the bank server

  useEffect(() => {
    backend
      .bankBalance()
      .then((b) => setBalance(b.balance))
      .catch(() => {})
  }, [])

  /** Verification finished on the phone → the bank's server decides what really happens. */
  async function settle(s: NewSession) {
    if (settled.current === s.session_id) return
    settled.current = s.session_id
    try {
      const r = await backend.bankTransfer(s.session_id, amount)
      setBalance(r.balance)
      setLedger((l) => [
        { at: new Date().toLocaleTimeString(), amount, to, shown: r.shown, real: r.real },
        ...l,
      ])
      setStep(r.shown === 'success' ? 'success' : 'denied')
    } catch (err) {
      setError(`The bank server refused the transfer (${String(err)}).`)
      setStep('error')
    }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    try {
      const s = await backend.createSession({ site: 'lumen-bank', action: 'transfer', amount })
      setSession(s)
      setStep('verify')
    } catch (err) {
      setError(
        `Couldn't start verification (${String(err)}). Backend not ready? Try ${location.pathname}?mock`,
      )
      setStep('error')
    }
  }

  // poll the session until it is final or expired
  useEffect(() => {
    if (step !== 'verify' || !session) return
    const expires = new Date(session.expires_at).getTime()
    const id = setInterval(async () => {
      // the backend restarts the 2 min at claim (so a game can't expire mid-play) and then answers
      // "denied" by itself; this is only a fallback if nobody ever scanned
      if (Date.now() > expires + 2 * 60_000) return setStep('expired')
      try {
        const st = await backend.getSession(session.session_id)
        if (st.shown_as !== 'pending') {
          clearInterval(id)
          await settle(session)
        }
      } catch {
        /* keep polling through hiccups */
      }
    }, POLL_MS)
    return () => clearInterval(id)
    // settle() reads the current form values on purpose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, session])

  const reset = () => {
    setSession(null)
    setStep('form')
  }

  return (
    <div className="min-h-full bg-slate-100 text-slate-900">
      <header className="bg-indigo-950 text-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-full bg-amber-400 font-bold text-indigo-950">
              L
            </div>
            <span className="text-lg font-semibold tracking-tight">Lumen Bank</span>
          </div>
          <span className="text-sm opacity-70">Hello, Alex</span>
        </div>
      </header>

      {MOCK && (
        <div className="bg-amber-200 py-1 text-center text-xs text-amber-900">
          mock backend (sessions are fake, stored in this browser)
        </div>
      )}

      <main className="mx-auto grid max-w-4xl gap-6 px-6 py-8 md:grid-cols-[1fr_1.3fr]">
        <section className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-sm text-slate-500">Current account</p>
          <p className="font-mono text-xs text-slate-400">LU00 LUMN 0000 1234 5678</p>
          <p className="mt-4 text-3xl font-semibold">{balance === null ? '…' : fmt(balance)}</p>
          <ul className="mt-6 space-y-2 text-sm">
            {[
              ['Coffee Corner', -4.5],
              ['Salary', 3200],
              ['Electricity', -78.2],
            ].map(([name, v]) => (
              <li key={name} className="flex justify-between border-t border-slate-100 pt-2">
                <span>{name}</span>
                <span className={Number(v) < 0 ? '' : 'text-emerald-600'}>{fmt(Number(v))}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl bg-white p-6 shadow-sm">
          {step === 'form' && (
            <form onSubmit={send} className="flex flex-col gap-4">
              <h2 className="text-xl font-semibold">New transfer</h2>
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-slate-500">To</span>
                <input
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-slate-500">Amount (EUR)</span>
                <input
                  type="number"
                  min={1}
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 px-3 py-2 font-mono"
                />
              </label>
              <button className="mt-2 rounded-lg bg-indigo-950 py-3 font-medium text-white active:scale-[0.99]">
                Send {fmt(amount)}
              </button>
              <p className="text-xs text-slate-400">
                Protected by 0roboros — you'll confirm with your phone.
              </p>
            </form>
          )}

          {step === 'verify' && session && (
            <Verify session={session} amount={amount} to={to} onCancel={reset} />
          )}

          {step === 'success' && (
            <Final icon="✓" color="text-emerald-600" title="Transfer sent" onDone={reset}>
              {fmt(amount)} to {to}.
            </Final>
          )}
          {step === 'denied' && (
            <Final
              icon="✕"
              color="text-red-600"
              title="We couldn't confirm it's you"
              onDone={reset}
            >
              The transfer was not sent. Try again from your phone.
            </Final>
          )}
          {step === 'expired' && (
            <Final icon="⏱" color="text-slate-500" title="The code expired" onDone={reset}>
              Codes are valid for 2 minutes. Start the transfer again.
            </Final>
          )}
          {step === 'error' && (
            <Final icon="!" color="text-amber-600" title="Service unavailable" onDone={reset}>
              {error}
            </Final>
          )}
        </section>
      </main>

      <BankServer ledger={ledger} />

      <footer className="pb-6 text-center text-xs text-slate-400">
        Lumen Bank is a fictional bank for a hackathon demo ·{' '}
        <a href={withMock('/judge')} className="underline">
          judge view
        </a>
      </footer>
    </div>
  )
}

function Verify(props: { session: NewSession; amount: number; to: string; onCancel: () => void }) {
  const { session, amount, to, onCancel } = props
  const canvas = useRef<HTMLCanvasElement>(null)
  const [left, setLeft] = useState(120)

  useEffect(() => {
    if (canvas.current)
      QRCode.toCanvas(canvas.current, session.qr_url, { width: 240, margin: 1 }).catch(() => {})
  }, [session.qr_url])

  useEffect(() => {
    const tick = () =>
      setLeft(Math.max(0, Math.round((new Date(session.expires_at).getTime() - Date.now()) / 1000)))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [session.expires_at])

  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <h2 className="text-xl font-semibold">Confirm with your phone</h2>
      <p className="text-sm text-slate-500">
        Scan with the <b>0roboros</b> app to send {amount.toLocaleString()} EUR to {to}.
      </p>
      <canvas ref={canvas} className="rounded-xl ring-1 ring-slate-200" />
      <p className="font-mono text-xs text-slate-400">
        code {session.session_id}
        {DEV && (
          <>
            {' · '}
            <a
              href={`/phone?session=${session.session_id}`}
              target="_blank"
              className="text-indigo-600 underline"
            >
              open web phone ↗
            </a>
          </>
        )}
      </p>
      <p className="flex items-center gap-2 text-sm text-slate-500">
        <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-500" />
        Waiting for your phone · {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
      </p>
      <button onClick={onCancel} className="text-sm text-slate-500 underline">
        Cancel
      </button>

      {MOCK && (
        <div className="mt-2 flex gap-2 text-xs">
          <button
            onClick={() => mockApi.simulate(session.session_id, 'human')}
            className="rounded-full bg-emerald-100 px-3 py-1.5 text-emerald-800"
          >
            mock: human phone
          </button>
          <button
            onClick={() => mockApi.simulate(session.session_id, 'bot')}
            className="rounded-full bg-red-100 px-3 py-1.5 text-red-800"
          >
            mock: bot (tarpit)
          </button>
        </div>
      )}
    </div>
  )
}

function Final(props: {
  icon: string
  color: string
  title: string
  children: React.ReactNode
  onDone: () => void
}) {
  return (
    <div className="flex flex-col items-center gap-3 py-8 text-center">
      <div className={`text-5xl ${props.color}`}>{props.icon}</div>
      <h2 className="text-xl font-semibold">{props.title}</h2>
      <p className="max-w-xs text-sm text-slate-500">{props.children}</p>
      <button
        onClick={props.onDone}
        className="mt-2 rounded-lg bg-slate-100 px-4 py-2 text-sm font-medium"
      >
        New transfer
      </button>
    </div>
  )
}

const REAL: Record<BankTransfer['real'], [string, string]> = {
  done: ['money sent', 'text-emerald-400'],
  blocked_for_review: ['blocked: 0roboros says bot → fraud review', 'text-red-400'],
  denied: ['not sent', 'text-slate-400'],
}

/** Demo-only view of the bank's server side: what really happened to each transfer. */
function BankServer({ ledger }: { ledger: Ledger[] }) {
  return (
    <section className="mx-auto mb-8 max-w-4xl px-6">
      <div className="rounded-2xl bg-slate-900 p-5 font-mono text-sm text-slate-200">
        <p className="text-xs tracking-wider text-slate-400 uppercase">
          Bank server · demo only — a real bank never shows this to the customer
        </p>
        {ledger.length === 0 ? (
          <p className="mt-3 text-slate-500">No transfers yet.</p>
        ) : (
          <ul className="mt-3 space-y-1.5">
            {ledger.map((l, i) => (
              <li key={i} className="flex flex-wrap gap-x-3">
                <span className="text-slate-500">{l.at}</span>
                <span>
                  {fmt(l.amount)} → {l.to}
                </span>
                <span className="text-slate-500">customer saw: {l.shown}</span>
                <span className={REAL[l.real][1]}>server: {REAL[l.real][0]}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
