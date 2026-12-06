import { useEffect, useState } from 'react'
import Light from '../games/light/Light'
import Noise from '../games/noise/Noise'
import RuneGame from '../games/rune/Rune'
import Sword from '../games/sword/Sword'
import TiltBall, { type Player } from '../games/tilt-ball/TiltBall'
import { api } from '../lib/api'
import { preloadHandModel } from '../lib/hand'
import { hasTouch, isSecure, requestMotionPermission } from '../lib/telemetry'

// Product decision: the camera is the ONLY way in (a fallback would be the attacker's way in).
// `?dev` in the URL shows the old mouse / phone-tilt modes for testing.
const QUERY = new URLSearchParams(location.search)
const DEV = QUERY.has('dev')

type Game = 'tilt-ball' | 'sword' | 'rune' | 'zone' | 'light'
const GAMES: [Game, string][] = [
  ['tilt-ball', 'Ring in the wind'],
  ['sword', 'Catch the sword'],
  ['rune', 'Draw the rune'],
  ['zone', 'Find the zone'],
  ['light', 'Light check'],
]

// `?game=<id>` preselects a game, `&play=hand` starts it right away (the app's "Demo games" screen uses both).
const START_GAME = GAMES.find(([id]) => id === QUERY.get('game'))?.[0] ?? 'tilt-ball'
const START_PLAYER: Player | null = QUERY.get('play') === 'hand' ? 'hand' : null
// Opened by the app's "Demo games" list: a game's Back returns to that list instead of this page.
const FROM_APP = START_PLAYER !== null && Boolean(window.ReactNativeWebView)

export default function Home() {
  const [game, setGame] = useState<Game>(START_GAME)
  const [player, setPlayer] = useState<Player | null>(START_PLAYER)
  const [backend, setBackend] = useState('checking…')

  useEffect(() => {
    preloadHandModel().catch(() => {}) // warm up hand tracking while the user reads the page
    api
      .health()
      .then((h) => setBackend(h.status))
      .catch(() => setBackend('unreachable'))
  }, [])

  // Must run inside the tap handler: iOS only shows the sensor prompt after a user gesture.
  async function playTilt() {
    setPlayer(hasTouch() && isSecure() && (await requestMotionPermission()) ? 'tilt' : 'pointer')
  }

  const exit = () =>
    FROM_APP ? window.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'done' })) : setPlayer(null)

  const secondary = 'rounded-full bg-black/5 px-5 py-3 font-medium active:scale-95 dark:bg-white/10'

  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-8 p-6">
      {player ? (
        game === 'zone' ? (
          <Noise
            key={player}
            player={player === 'tilt' ? 'pointer' : player}
            onExit={exit}
          />
        ) : game === 'light' ? (
          <Light
            key={player}
            player={player === 'tilt' ? 'pointer' : player}
            onExit={exit}
          />
        ) : game === 'rune' ? (
          <RuneGame
            key={player}
            player={player === 'tilt' ? 'pointer' : player}
            onExit={exit}
          />
        ) : game === 'sword' ? (
          <Sword
            key={player}
            player={player === 'tilt' ? 'pointer' : player}
            onExit={exit}
          />
        ) : (
          <TiltBall key={player} player={player} onExit={exit} />
        )
      ) : (
        <>
          <header className="text-center">
            <h1 className="text-4xl font-semibold tracking-tight">0roboros</h1>
            <p className="mt-2 text-sm opacity-60">
              We don't check if you got it right — we check how you got it wrong.
            </p>
          </header>

          <div className="flex rounded-full bg-black/5 p-1 text-sm dark:bg-white/10">
            {GAMES.map(([id, label]) => (
              <button
                key={id}
                onClick={() => setGame(id)}
                className={`rounded-full px-4 py-1.5 font-medium ${game === id ? 'bg-white shadow-sm dark:bg-white/20' : 'opacity-60'}`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex w-full max-w-xs flex-col gap-3">
            <button
              onClick={() => setPlayer('hand')}
              className="rounded-full bg-black px-5 py-3 font-medium text-white active:scale-95 dark:bg-white dark:text-black"
            >
              Prove you're human ✋
            </button>
            <button onClick={() => setPlayer('bot')} className={secondary}>
              Watch a bot try
            </button>
            <button onClick={() => setPlayer('sneaky')} className={secondary}>
              Watch a sneaky bot try
            </button>
            {DEV && (
              <div className="mt-2 flex gap-2 text-sm">
                <button onClick={() => setPlayer('pointer')} className={`${secondary} flex-1`}>
                  dev: mouse
                </button>
                {game === 'tilt-ball' && (
                  <button onClick={playTilt} className={`${secondary} flex-1`}>
                    dev: phone tilt
                  </button>
                )}
              </div>
            )}
          </div>

          <nav className="flex gap-4 text-sm opacity-60">
            <a href="/bank" className="underline">
              Lumen Bank demo
            </a>
            <a href="/judge" className="underline">
              Judge dashboard
            </a>
          </nav>

          <p className="font-mono text-xs opacity-40">
            backend {backend} · {isSecure() ? 'https' : 'http (camera needs https or localhost)'}
          </p>
        </>
      )}
    </main>
  )
}
