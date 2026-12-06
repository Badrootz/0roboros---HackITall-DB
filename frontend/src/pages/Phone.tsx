import { useEffect, useState } from 'react'
import Light from '../games/light/Light'
import Noise from '../games/noise/Noise'
import RuneGame from '../games/rune/Rune'
import Sword from '../games/sword/Sword'
import TiltBall from '../games/tilt-ball/TiltBall'
import { api, type ClaimResult, type DeviceCreated } from '../lib/api'
import { preloadHandModel } from '../lib/hand'

// "Web phone" — does in the browser what the 0roboros Android app does, so we can test the whole
// flow (and demo it as a backup) without the app:
//   register device → "scan" the session from /bank → claim → game (camera or a bot) → done.
// TEST ONLY: the device token lives in localStorage here; the real app keeps it in SecureStore.
// Like the app, it never shows the verdict or the trust score — the truth is on /judge.

const KEY = 'oroboros.webphone'
type Who = 'hand' | 'sneaky' | 'bot'
type GameKind = 'server' | 'tilt-ball' | 'sword' | 'rune' | 'light' | 'zone'
type Step = 'ready' | 'claiming' | 'playing' | 'confirm' | 'done' | 'error'

const WHO: [Who, string][] = [
  ['hand', 'Me (camera) ✋'],
  ['sneaky', 'Sneaky bot'],
  ['bot', 'Perfect bot'],
]

/** Accepts "s_…" or the QR content "oroboros://verify/s_…". */
const parseSession = (v: string) => v.trim().split('/').pop() ?? ''

function loadDevice(): DeviceCreated | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null')
  } catch {
    return null
  }
}

export default function Phone() {
  const [device, setDevice] = useState<DeviceCreated | null>(loadDevice)
  const [code, setCode] = useState(new URLSearchParams(location.search).get('session') ?? '')
  const [who, setWho] = useState<Who>('hand')
  const [game, setGame] = useState<GameKind>('server')
  const [step, setStep] = useState<Step>('ready')
  const [claim, setClaim] = useState<ClaimResult | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    preloadHandModel().catch(() => {})
  }, [])

  async function register() {
    setError('')
    try {
      const d = await api.registerDevice('web', `Web phone ${new Date().toLocaleTimeString()}`)
      localStorage.setItem(KEY, JSON.stringify(d))
      setDevice(d)
    } catch (e) {
      setError(String(e))
    }
  }

  function forget() {
    localStorage.removeItem(KEY)
    setDevice(null)
    reset()
  }

  async function scan() {
    if (!device) return
    setError('')
    setStep('claiming')
    try {
      const c = await api.claimSession(parseSession(code), device.device_token)
      setClaim(c)
      if (c.decision === 'allow') {
        setStep('confirm') // trusted device: only the biometric prompt
      } else {
        // challenge / step_up (a sure bot also gets a normal-looking "challenge": a decoy game)
        window.OROBOROS = { token: device.device_token } // what the app injects into the WebView
        setStep('playing')
      }
    } catch (e) {
      setError(String(e))
      setStep('error')
    }
  }

  function afterGame() {
    setStep(claim?.decision === 'step_up' ? 'confirm' : 'done')
  }

  function fail(message: string) {
    setError(message)
    setStep('error')
  }

  function reset() {
    setClaim(null)
    setError('')
    setCode('')
    setStep('ready')
  }

  const kind = game === 'server' ? (claim?.challenge_kind ?? 'tilt-ball') : game
  const btn =
    'rounded-full bg-black px-5 py-3 font-medium text-white active:scale-95 disabled:opacity-30 dark:bg-white dark:text-black'
  const chip = (on: boolean) =>
    `rounded-full px-3 py-1.5 text-sm ${on ? 'bg-black text-white dark:bg-white dark:text-black' : 'bg-black/5 dark:bg-white/10'}`

  return (
    <main className="flex min-h-full flex-col items-center gap-6 p-6">
      <header className="text-center">
        <p className="text-xs font-medium tracking-widest uppercase opacity-50">0roboros</p>
        <h1 className="text-2xl font-semibold">Web phone</h1>
        <p className="mt-1 max-w-sm text-xs opacity-60">
          Test stand-in for the Android app. Open <code>/bank</code> on another screen, start a
          transfer, paste its code here.
        </p>
      </header>

      {!device ? (
        <button onClick={register} className={btn}>
          Register this browser as a device
        </button>
      ) : (
        <>
          {step === 'ready' && (
            <div className="flex w-full max-w-sm flex-col gap-4">
              <label className="flex flex-col gap-1 text-sm">
                <span className="opacity-60">Session code from the bank QR</span>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="s_… or oroboros://verify/s_…"
                  className="rounded-lg border border-black/10 bg-transparent px-3 py-2 font-mono dark:border-white/20"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <span className="w-full text-sm opacity-60">Who plays</span>
                {WHO.map(([id, label]) => (
                  <button key={id} onClick={() => setWho(id)} className={chip(who === id)}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="w-full text-sm opacity-60">Game</span>
                {(['server', 'tilt-ball', 'sword', 'rune', 'light', 'zone'] as GameKind[]).map((g) => (
                  <button key={g} onClick={() => setGame(g)} className={chip(game === g)}>
                    {g === 'server' ? 'as the server says' : g}
                  </button>
                ))}
              </div>
              <button onClick={scan} disabled={!parseSession(code)} className={btn}>
                Scan & verify
              </button>
            </div>
          )}

          {step === 'claiming' && <p className="opacity-60">Contacting 0roboros…</p>}

          {step === 'playing' &&
            (kind === 'zone' ? (
              <Noise
                player={who}
                session={parseSession(code)}
                onFinished={afterGame}
                onError={fail}
              />
            ) : kind === 'light' ? (
              <Light
                player={who}
                session={parseSession(code)}
                onFinished={afterGame}
                onError={fail}
              />
            ) : kind === 'rune' ? (
              <RuneGame
                player={who}
                session={parseSession(code)}
                onFinished={afterGame}
                onError={fail}
              />
            ) : kind === 'sword' ? (
              <Sword
                player={who}
                session={parseSession(code)}
                onFinished={afterGame}
                onError={fail}
              />
            ) : (
              <TiltBall
                player={who}
                session={parseSession(code)}
                onFinished={afterGame}
                onError={fail}
              />
            ))}

          {step === 'confirm' && (
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="text-5xl">👆</div>
              <p className="text-sm opacity-70">Confirm with your fingerprint (simulated here)</p>
              <button onClick={() => setStep('done')} className={btn}>
                Confirm
              </button>
            </div>
          )}

          {step === 'done' && (
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="text-5xl">✓</div>
              <h2 className="text-xl font-semibold">Thanks, all done</h2>
              <p className="text-sm opacity-70">Look at the bank page. The truth is on /judge.</p>
              <button onClick={reset} className={btn}>
                Scan another
              </button>
            </div>
          )}

          {step === 'error' && (
            <div className="flex max-w-sm flex-col items-center gap-3 text-center">
              <h2 className="text-xl font-semibold">Something went wrong</h2>
              <p className="text-sm break-all opacity-70">{error}</p>
              <button onClick={reset} className={btn}>
                Try again
              </button>
            </div>
          )}

          <footer className="mt-auto flex flex-col items-center gap-1 text-xs opacity-50">
            <span className="font-mono">device {device.device_id}</span>
            <button onClick={forget} className="underline">
              forget this device (next one starts with no history)
            </button>
          </footer>
        </>
      )}

      {error && step === 'ready' && <p className="text-sm text-red-500">{error}</p>}
    </main>
  )
}
