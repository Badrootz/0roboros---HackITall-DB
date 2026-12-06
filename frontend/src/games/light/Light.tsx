import { useEffect, useRef, useState } from 'react'
import { api, type Verdict } from '../../lib/api'
import {
  drawFacePreview,
  skinColor,
  startFaceTracker,
  type FaceTracker,
  type Gesture,
} from '../../lib/face'
import { environmentFlags } from '../../lib/hand'
import { createRecorder, type RecordingDraft } from '../../lib/telemetry'
import { Result, SaveRecording } from '../tilt-ball/TiltBall'
import {
  colorAt,
  commands,
  COMMAND_STARTS,
  DUR,
  HOLD_FRAMES,
  MIN_SCORE,
  schedule,
  type Command,
  type Step,
} from './world'

// Light check (liveness: gestures + light). For 12 s the screen changes colour on a schedule only the
// server knows (seed) while the player shows 3 random hand gestures. Per camera frame we send the
// average skin colour of the face and the name of the gesture shown; the server checks that the face
// reflected the screen and that each gesture came after its command (backend/app/scoring/light.py).
// Video never leaves the device.

export type LightPlayer = 'hand' | 'pointer' | 'bot' | 'sneaky'
type Phase = 'loading' | 'aim' | 'playing' | 'scoring' | 'done' | 'error'

const FACE_FRAMES_TO_START = 8

const HINT: Record<LightPlayer, string> = {
  hand: 'Face in the camera, then show each hand sign as it appears (next to your face, not over it). The screen changes colour for 12 seconds (at most twice a second).',
  pointer: 'A photo is held up to the camera: no reflection, no hand signs.',
  bot: 'A bot shows a photo to the camera: it does not light up with our colours and cannot follow the signs.',
  sneaky:
    'A bot replays a recording of a real light check from another session (other colours, other signs).',
}

type Props = {
  player: LightPlayer
  onExit?: () => void
  /** Same contract as the other games: `session` → verifySession ({ok: true} only), `quiet` → no verdict shown. */
  session?: string
  quiet?: boolean
  onFinished?: () => void
  onError?: (message: string) => void
}

const gauss = () =>
  Math.sqrt(-2 * Math.log(Math.random() + 1e-12)) * Math.cos(2 * Math.PI * Math.random())

/** Demo attackers: a photo (only camera noise / drift, no hand) or a replay of a real light check
 * recorded in another session (its colours and its signs). */
function makeFake(kind: LightPlayer) {
  const otherSeed = Math.floor(Math.random() * 1e9)
  const other = schedule(otherSeed)
  const otherCmds = commands(otherSeed)
  let drift = [0, 0, 0]
  return (t: number): { skin: [number, number, number]; gesture: Gesture } => {
    drift = drift.map((d) => d + gauss() * 0.6)
    const base = [150 + drift[0], 112 + drift[1], 95 + drift[2]]
    const replay = kind === 'sneaky'
    const c = replay ? colorAt(other, t - 110) : null
    const skin = base.map((v, k) => v + (c ? 0.06 * (c[k] - 150) : 0) + gauss() * 1.5) as [
      number,
      number,
      number,
    ]
    const cmd = replay ? otherCmds.find((x) => t >= x.start + 900 && t < x.end) : undefined
    return { skin, gesture: cmd ? { name: cmd.name, score: 0.8 } : null }
  }
}

export default function Light({ player, onExit, session, quiet, onFinished, onError }: Props) {
  const inApp = Boolean(session || quiet)
  const glowRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLCanvasElement>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [left, setLeft] = useState(DUR / 1000)
  const [cmd, setCmd] = useState<Command | null>(null)
  const [done, setDone] = useState<boolean[]>([])
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [draft, setDraft] = useState<RecordingDraft | null>(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [run, setRun] = useState(0)
  const cb = useRef({ onFinished, onError })
  useEffect(() => {
    cb.current = { onFinished, onError }
  })

  useEffect(() => {
    let cancelled = false
    let raf = 0
    let tracker: FaceTracker | null = null
    const glow = glowRef.current!
    const sampler = Object.assign(document.createElement('canvas'), {
      width: 160,
      height: 120,
    }).getContext('2d', { willReadFrequently: true })!
    const setGlow = (c: [number, number, number] | null) =>
      (glow.style.background = c ? `rgb(${c.join(',')})` : 'transparent')

    function fail(message: string) {
      setGlow(null)
      setError(message)
      setPhase('error')
      cb.current.onError?.(message)
    }

    ;(async () => {
      if (player === 'hand') {
        tracker = await startFaceTracker(setStatus)
        if (cancelled) return tracker.stop()
      }
      const challenge = await api.newChallenge('light', session)
      if (cancelled) return
      const steps: Step[] = schedule(challenge.seed)
      const cmds = commands(challenge.seed)
      const fake = player === 'hand' ? null : makeFake(player)
      let rec = createRecorder()
      let seen = 0
      let t0 = 0
      let lastFake = 0
      let mode: 'aim' | 'playing' = 'aim'
      // on-screen feedback only (the server re-checks from the telemetry)
      const ok = cmds.map(() => false)
      let idx = -1
      let armed = false
      let hold = 0
      setPhase('aim')

      const frame = (now: number) => {
        if (cancelled) return
        let skin: [number, number, number] | null = null
        let gesture: Gesture = null
        let fresh = false
        if (tracker) {
          const p = tracker.poll(now)
          if (previewRef.current) drawFacePreview(previewRef.current, tracker.video, p.face)
          fresh = p.fresh
          gesture = p.gesture
          if (p.fresh && p.face) skin = skinColor(tracker.video, p.face, sampler)
        } else if (now - lastFake >= 33) {
          lastFake = now
          fresh = true
          ;({ skin, gesture } = fake!(mode === 'playing' ? now - t0 : 0))
        }

        if (mode === 'aim') {
          if (fresh) seen = skin ? seen + 1 : 0
          if (seen >= FACE_FRAMES_TO_START) {
            mode = 'playing'
            t0 = now
            rec = createRecorder(t0)
            if (tracker) rec.record('env', environmentFlags(tracker.cameraLabel), 0)
            setPhase('playing')
          }
          raf = requestAnimationFrame(frame)
          return
        }

        const t = now - t0
        setGlow(colorAt(steps, t))
        const k = cmds.findIndex((c) => t >= c.start && t < c.end)
        if (k !== idx) {
          idx = k
          armed = false
          hold = 0
          setCmd(k >= 0 ? cmds[k] : null)
        }
        if (fresh) {
          if (skin) {
            const [r, g, b] = skin.map((v) => Math.round(v * 10) / 10)
            rec.record('skin', { r, g, b }, t)
          }
          rec.record(
            'gesture',
            { g: gesture?.name ?? 'None', s: Math.round((gesture?.score ?? 0) * 100) / 100 },
            t,
          )
          if (idx >= 0 && !ok[idx]) {
            const match = gesture?.name === cmds[idx].name && gesture.score >= MIN_SCORE
            if (!armed)
              armed = !match // it must not be up already when the command appears
            else if (match) {
              if (++hold >= HOLD_FRAMES) {
                ok[idx] = true
                setDone([...ok])
              }
            } else hold = 0
          }
        }
        setLeft(Math.max(0, Math.ceil((DUR - t) / 1000)))
        if (t < DUR) {
          raf = requestAnimationFrame(frame)
          return
        }

        setGlow(null)
        setCmd(null)
        tracker?.stop()
        setPhase('scoring')
        const events = rec.events()
        const finished = () => {
          if (cancelled) return
          setPhase('done')
          cb.current.onFinished?.()
        }
        if (session) {
          api
            .verifySession(challenge.id, events, session)
            .then(finished)
            .catch((e) => !cancelled && fail(String(e)))
        } else {
          api
            .verify(challenge.id, events)
            .then((v) => {
              if (cancelled) return
              if (!quiet) {
                setVerdict(v)
                setDraft({
                  kind: 'light',
                  seed: challenge.seed,
                  challenge_id: challenge.id,
                  player,
                  verdict: v.verdict,
                  human_score: v.human_score,
                  signals: v.signals,
                  events,
                })
              }
              finished()
            })
            .catch((e) => !cancelled && fail(String(e)))
        }
      }
      raf = requestAnimationFrame(frame)
    })().catch((e) => !cancelled && fail(String(e?.message ?? e)))

    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      setGlow(null)
      tracker?.stop()
    }
  }, [player, run, session, quiet])

  function again() {
    setVerdict(null)
    setDraft(null)
    setDone([])
    setCmd(null)
    setLeft(DUR / 1000)
    setPhase('loading')
    setRun((r) => r + 1)
  }

  const playing = phase === 'playing'
  const cmdIdx = cmd ? COMMAND_STARTS.indexOf(cmd.start) : -1
  const cmdDone = cmdIdx >= 0 && done[cmdIdx]
  return (
    <>
      {/* the whole screen is the light source */}
      <div ref={glowRef} className="pointer-events-none fixed inset-0" />
      <div className="relative flex w-full max-w-md flex-col items-center gap-5">
        <div
          className={`flex h-60 w-60 flex-col items-center justify-center rounded-full text-center ${playing ? 'bg-black/30 text-white' : 'bg-black/5 dark:bg-white/10'}`}
        >
          {playing && cmd ? (
            <>
              <span className="text-7xl">{cmdDone ? '✓' : cmd.icon}</span>
              <span className="mt-2 text-xl font-semibold">{cmdDone ? 'Got it' : cmd.label}</span>
            </>
          ) : (
            <>
              <span className="text-6xl">{playing ? '👀' : '💡'}</span>
              <span className="mt-2 text-lg font-semibold">
                {playing ? 'Look at the screen' : 'Light check'}
              </span>
            </>
          )}
          {playing && (
            <span className="mt-1 text-sm opacity-80">
              {[0, 1, 2].map((i) => (done[i] ? '●' : '○')).join(' ')} · {left}s
            </span>
          )}
        </div>

        {phase !== 'done' && (
          <div className="flex items-center gap-3">
            {player === 'hand' && (
              <canvas
                ref={previewRef}
                width={160}
                height={120}
                className="w-16 shrink-0 rounded-lg opacity-90 shadow ring-1 ring-black/10 dark:ring-white/10"
              />
            )}
            <p
              className={`max-w-xs text-sm ${playing ? 'font-medium text-black/80' : 'opacity-70'} ${player === 'hand' ? 'text-left' : 'text-center'}`}
            >
              {phase === 'scoring'
                ? 'Checking…'
                : phase === 'error'
                  ? `Error: ${error}`
                  : phase === 'loading' && player === 'hand'
                    ? status || 'Starting…'
                    : phase === 'aim' && player === 'hand'
                      ? 'Show your face to the camera — it starts by itself.'
                      : HINT[player]}
            </p>
          </div>
        )}

        {verdict && <Result verdict={verdict} />}
        {draft && <SaveRecording draft={draft} />}

        {!inApp && (phase === 'done' || phase === 'error') && (
          <div className="flex gap-3">
            <button
              onClick={again}
              className="rounded-full bg-black px-5 py-2.5 text-sm font-medium text-white active:scale-95 dark:bg-white dark:text-black"
            >
              Again
            </button>
            <button
              onClick={onExit}
              className="rounded-full bg-black/5 px-5 py-2.5 text-sm font-medium active:scale-95 dark:bg-white/10"
            >
              Back
            </button>
          </div>
        )}
      </div>
    </>
  )
}
