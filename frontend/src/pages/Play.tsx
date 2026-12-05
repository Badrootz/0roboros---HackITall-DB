import { useEffect, useState } from 'react'
import Sword from '../games/sword/Sword'
import TiltBall from '../games/tilt-ball/TiltBall'
import type { Verdict } from '../lib/api'
import { preloadHandModel } from '../lib/hand'

// Opened by the 0roboros app in a full-screen WebView: {base}/play?session={id}&kind={challenge_kind}
// (kind = what POST /api/sessions/{id}/claim returned; missing/unknown → tilt-ball).
// The app injects window.OROBOROS = { token } before load; api.verify sends it as a Bearer token.
// We never show the verdict here — a bot must not learn whether it passed (tarpit rule).

const params = new URLSearchParams(location.search)
const session = params.get('session') ?? ''
const kind = params.get('kind') === 'sword' ? 'sword' : 'tilt-ball'

const HOW_TO = {
  'tilt-ball':
    'Raise one hand in front of the camera and keep the ball in the ring for 15 seconds.',
  sword: 'Raise one hand and move it left and right to catch 6 falling swords (about 15 seconds).',
}

type Msg =
  { type: 'done'; verdict: string; session_id: string } | { type: 'error'; message: string }

function tellApp(msg: Msg) {
  window.ReactNativeWebView?.postMessage(JSON.stringify(msg))
}

export default function Play() {
  const [step, setStep] = useState<'intro' | 'playing' | 'done' | 'error'>(
    session ? 'intro' : 'error',
  )
  const [error, setError] = useState(
    session ? '' : 'Missing session. Open this page from the 0roboros app.',
  )

  useEffect(() => {
    preloadHandModel().catch(() => {})
    if (!session) tellApp({ type: 'error', message: 'missing session' })
  }, [])

  function finish(v: Verdict) {
    setStep('done')
    tellApp({ type: 'done', verdict: v.verdict, session_id: session })
  }

  function fail(message: string) {
    setError(message)
    setStep('error')
    tellApp({ type: 'error', message })
  }

  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-6 p-6">
      {step === 'intro' && (
        <>
          <header className="text-center">
            <p className="text-xs font-medium tracking-widest uppercase opacity-50">0roboros</p>
            <h1 className="mt-1 text-2xl font-semibold">Quick check</h1>
            <p className="mt-2 max-w-xs text-sm opacity-70">
              {HOW_TO[kind]} Video never leaves your phone.
            </p>
          </header>
          <button
            onClick={() => setStep('playing')}
            className="rounded-full bg-black px-8 py-3 font-medium text-white active:scale-95 dark:bg-white dark:text-black"
          >
            Start
          </button>
        </>
      )}

      {step === 'playing' &&
        (kind === 'sword' ? (
          <Sword player="hand" session={session} onVerdict={finish} onError={fail} />
        ) : (
          <TiltBall player="hand" session={session} onVerdict={finish} onError={fail} />
        ))}

      {step === 'done' && (
        <div className="text-center">
          <div className="text-5xl">✓</div>
          <h1 className="mt-3 text-2xl font-semibold">Thanks, all done</h1>
          <p className="mt-2 text-sm opacity-70">You can go back to the site.</p>
        </div>
      )}

      {step === 'error' && (
        <div className="max-w-xs text-center">
          <h1 className="text-xl font-semibold">Something went wrong</h1>
          <p className="mt-2 text-sm opacity-70">{error}</p>
        </div>
      )}
    </main>
  )
}
