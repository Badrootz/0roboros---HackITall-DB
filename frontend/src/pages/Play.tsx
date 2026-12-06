import { useEffect, useState } from 'react'
import Light from '../games/light/Light'
import Noise from '../games/noise/Noise'
import RuneGame from '../games/rune/Rune'
import Sword from '../games/sword/Sword'
import TiltBall from '../games/tilt-ball/TiltBall'
import { preloadHandModel } from '../lib/hand'

// Opened by the 0roboros app in a full-screen WebView (docs/API.md):
//   {base}/play?session={id}&kind={challenge_kind}   a verification (kind from the claim answer)
//   {base}/play?onboarding=1&kind={next_kind}         a tutorial game right after registering
// Missing/unknown kind → tilt-ball. The app injects window.OROBOROS = { token } before load; the API
// calls send it as a Bearer token. The page never learns or shows a verdict (tarpit rule): in a session
// the backend answers {ok: true}; in onboarding the game is played "quiet".

const params = new URLSearchParams(location.search)
const session = params.get('session') ?? ''
const onboarding = params.get('onboarding') === '1'
const KINDS = ['tilt-ball', 'sword', 'rune', 'light', 'zone'] as const
const kind = KINDS.find((k) => k === params.get('kind')) ?? 'tilt-ball'

const HOW_TO = {
  'tilt-ball':
    'Raise one hand in front of the camera and keep the ball in the ring for 15 seconds.',
  sword: 'Raise one hand and move it left and right to catch 6 falling swords (about 15 seconds).',
  rune: 'Raise your index finger and trace the glowing rune in the air (a few seconds).',
  zone: 'Raise one hand and keep the ball inside the patch of moving dots for 12 seconds.',
  light:
    'Look at the screen for 10 seconds while it changes colour (at most twice a second — skip this if flashing lights bother you).',
}

type Msg = { type: 'done'; session_id?: string } | { type: 'error'; message: string }

function tellApp(msg: Msg) {
  window.ReactNativeWebView?.postMessage(JSON.stringify(msg))
}

const MISSING = !session && !onboarding

export default function Play() {
  const [step, setStep] = useState<'intro' | 'playing' | 'done' | 'error'>(
    MISSING ? 'error' : 'intro',
  )
  const [error, setError] = useState(
    MISSING ? 'Missing session. Open this page from the 0roboros app.' : '',
  )

  useEffect(() => {
    preloadHandModel().catch(() => {})
    if (MISSING) tellApp({ type: 'error', message: 'missing session' })
  }, [])

  function finish() {
    setStep('done')
    tellApp(session ? { type: 'done', session_id: session } : { type: 'done' })
  }

  function fail(message: string) {
    setError(message)
    setStep('error')
    tellApp({ type: 'error', message })
  }

  const game = { player: 'hand' as const, onFinished: finish, onError: fail }
  const mode = session ? { session } : { quiet: true }

  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-6 p-6">
      {step === 'intro' && (
        <>
          <header className="text-center">
            <p className="text-xs font-medium tracking-widest uppercase opacity-50">0roboros</p>
            <h1 className="mt-1 text-2xl font-semibold">
              {onboarding && !session ? 'Getting to know you' : 'Quick check'}
            </h1>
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
        (kind === 'zone' ? (
          <Noise {...game} {...mode} />
        ) : kind === 'light' ? (
          <Light {...game} {...mode} />
        ) : kind === 'rune' ? (
          <RuneGame {...game} {...mode} />
        ) : kind === 'sword' ? (
          <Sword {...game} {...mode} />
        ) : (
          <TiltBall {...game} {...mode} />
        ))}

      {step === 'done' && (
        <div className="text-center">
          <div className="text-5xl">✓</div>
          <h1 className="mt-3 text-2xl font-semibold">Thanks, all done</h1>
          <p className="mt-2 text-sm opacity-70">
            {session ? 'You can go back to the site.' : 'You can go back to the app.'}
          </p>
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
