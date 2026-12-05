import { useEffect, useState } from 'react'
import TiltBall from '../games/tilt-ball/TiltBall'
import { preloadHandModel } from '../lib/hand'

// Opened by the 0roboros app in a full-screen WebView: {base}/play?session={id}
// The app injects window.OROBOROS = { token } before load; api.verify sends it as a Bearer token.
// We never show the verdict here — a bot must not learn whether it passed (tarpit rule).

const session = new URLSearchParams(location.search).get('session') ?? ''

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

  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-6 p-6">
      {step === 'intro' && (
        <>
          <header className="text-center">
            <p className="text-xs font-medium tracking-widest uppercase opacity-50">0roboros</p>
            <h1 className="mt-1 text-2xl font-semibold">Quick check</h1>
            <p className="mt-2 max-w-xs text-sm opacity-70">
              Raise one hand in front of the camera and keep the ball in the ring for 15 seconds.
              Video never leaves your phone.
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

      {step === 'playing' && (
        <TiltBall
          player="hand"
          session={session}
          onVerdict={(v) => {
            setStep('done')
            tellApp({ type: 'done', verdict: v.verdict, session_id: session })
          }}
          onError={(message) => {
            setError(message)
            setStep('error')
            tellApp({ type: 'error', message })
          }}
        />
      )}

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
