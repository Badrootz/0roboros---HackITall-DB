import { useEffect, useRef, useState } from 'react'
import { api, type Verdict } from '../../lib/api'
import {
  drawPreview,
  environmentFlags,
  palmCenter,
  startHandTracker,
  type HandTracker,
} from '../../lib/hand'
import { createRecorder, type RecordingDraft } from '../../lib/telemetry'
import { Result, SaveRecording } from '../tilt-ball/TiltBall'
import { makeSwordBot, type SwordBotKind } from './bots'
import {
  activeDrop,
  CATCH_W,
  CATCH_Y,
  dropSchedule,
  FALL_MS,
  SWITCH_SLIDE_MS,
  swordX,
  swordY,
  type Drop,
} from './world'

// Sword game: swords fall; slide the sheath (your palm, left/right) under each one.
// On 2 swords the wind throws it to the other side mid-fall — how you turn around is what we score.
// Game state lives only in this canvas/JS (never in the DOM). All randomness comes from the seed.

export type SwordPlayer = 'hand' | 'pointer' | SwordBotKind
type Phase = 'loading' | 'practice' | 'countdown' | 'playing' | 'scoring' | 'done' | 'error'

const COUNTDOWN_MS = 2500
// Camera players first slide the sheath under two still "ghost" swords (nothing falls, nothing is
// recorded or scored), so a first-timer learns the control before the real game starts.
const PRACTICE = [-0.6, 0.6]
const PRACTICE_HIT = 0.08
const HAND_RANGE = 0.22 // palm moving 22% of the frame width from its start = arena edge
const clamp = (v: number) => Math.max(-1, Math.min(1, v))
const r3 = (v: number) => Math.round(v * 1000) / 1000

const HINT: Record<SwordPlayer, string> = {
  hand: 'Raise one hand. Move it left and right to slide the sheath under each falling sword.',
  pointer: 'Move the mouse left and right to slide the sheath under each falling sword.',
  bot: 'A perfect bot is playing (sees the sword instantly).',
  sneaky: 'A sneaky bot is playing (250 ms fake delay + jitter).',
}

type Props = {
  player: SwordPlayer
  onExit?: () => void
  /** In the app (/play, /phone) the page never learns or shows a verdict (tarpit rule):
   * with `session` the game is checked with api.verifySession (answer: {ok: true} only);
   * with `quiet` (onboarding games, no session) it uses api.verify but shows nothing. */
  session?: string
  quiet?: boolean
  onFinished?: () => void
  onError?: (message: string) => void
}

export default function Sword({ player, onExit, session, quiet, onFinished, onError }: Props) {
  const inApp = Boolean(session || quiet)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const previewRef = useRef<HTMLCanvasElement>(null)
  const [phase, setPhase] = useState<Phase>('loading')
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
    const cleanups: (() => void)[] = []

    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    const size = Math.min(window.innerWidth - 32, 420)
    const dpr = window.devicePixelRatio || 1
    canvas.width = size * dpr
    canvas.height = size * dpr
    canvas.style.width = canvas.style.height = `${size}px`
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const dark = matchMedia('(prefers-color-scheme: dark)').matches
    const fg = dark ? '#f5f5f7' : '#1d1d1f'

    let ux = 0 // sheath x, -1..1
    let rec = createRecorder()
    let playing = false
    let t0 = 0
    const results: boolean[] = [] // caught or not, per finished sword
    let flash: { t: number; ok: boolean } | null = null

    // ---- input -------------------------------------------------------------
    if (player === 'pointer') {
      const onMove = (e: PointerEvent) => {
        const rect = canvas.getBoundingClientRect()
        ux = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1)
      }
      window.addEventListener('pointermove', onMove)
      cleanups.push(() => window.removeEventListener('pointermove', onMove))
    }
    const bot = player === 'bot' || player === 'sneaky' ? makeSwordBot(player) : null

    // ---- drawing -----------------------------------------------------------
    const X = (x: number) => size / 2 + x * (size / 2 - 24)
    const Y = (y: number) => size / 2 + y * (size / 2 - 8)

    function drawSword(x: number, y: number) {
      const px = X(x)
      const py = Y(y) // tip of the blade
      const blade = size * 0.2
      ctx.save()
      ctx.translate(px, py)
      ctx.fillStyle = dark ? '#d1d5db' : '#9ca3af'
      ctx.beginPath() // blade, tip down
      ctx.moveTo(0, 0)
      ctx.lineTo(-5, -12)
      ctx.lineTo(-5, -blade)
      ctx.lineTo(5, -blade)
      ctx.lineTo(5, -12)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = '#b45309' // guard + grip
      ctx.fillRect(-16, -blade - 6, 32, 6)
      ctx.fillRect(-3.5, -blade - 26, 7, 20)
      ctx.beginPath()
      ctx.arc(0, -blade - 29, 5, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }

    function drawSheath() {
      const w = CATCH_W * (size / 2 - 24) * 2
      const px = X(ux)
      const py = Y(CATCH_Y)
      ctx.fillStyle = dark ? '#7c2d12' : '#92400e'
      ctx.beginPath()
      ctx.roundRect(px - w / 2, py, w, 22, 6)
      ctx.fill()
      ctx.fillStyle = dark ? '#1c1c1e' : '#f2f2f7'
      ctx.fillRect(px - 7, py, 14, 10) // the slot
    }

    function draw(t: number, drops: Drop[], progress: number, overlay?: string, goal?: number) {
      ctx.clearRect(0, 0, size, size)
      ctx.fillStyle = dark ? '#1c1c1e' : '#f2f2f7'
      ctx.beginPath()
      ctx.roundRect(0, 0, size, size, 24)
      ctx.fill()

      // catch line
      ctx.strokeStyle = dark ? '#3a3a3c' : '#d1d1d6'
      ctx.setLineDash([6, 6])
      ctx.beginPath()
      ctx.moveTo(12, Y(CATCH_Y))
      ctx.lineTo(size - 12, Y(CATCH_Y))
      ctx.stroke()
      ctx.setLineDash([])

      const d = playing ? activeDrop(drops, t) : null
      if (d) {
        const ms = t - d.t
        // wind streaks while the feint throws the sword
        if (
          d.switchAt !== null &&
          ms > d.switchAt - 60 &&
          ms < d.switchAt + SWITCH_SLIDE_MS + 200
        ) {
          const dir = Math.sign(d.x2 - d.x)
          ctx.strokeStyle = 'rgba(10,132,255,0.5)'
          ctx.lineWidth = 2
          for (let k = 0; k < 6; k++) {
            const y = Y(swordY(ms)) - 60 + k * 18
            const x0 = X(d.x) - dir * 40 + ((ms * 0.8 + k * 23) % 60) * dir
            ctx.beginPath()
            ctx.moveTo(x0, y)
            ctx.lineTo(x0 + dir * 30, y)
            ctx.stroke()
          }
        }
        drawSword(swordX(d, ms), swordY(ms))
      }
      if (goal !== undefined) {
        // practice: a still, faded sword showing where to put the sheath
        ctx.save()
        ctx.globalAlpha = 0.35
        drawSword(goal, CATCH_Y - 0.12)
        ctx.restore()
      }
      drawSheath()

      // result of the last sword
      if (flash && t - flash.t < 500) {
        ctx.fillStyle = flash.ok ? 'rgba(52,199,89,0.18)' : 'rgba(255,59,48,0.15)'
        ctx.fillRect(0, 0, size, size)
      }
      // progress dots
      results.forEach((ok, i) => {
        ctx.fillStyle = ok ? '#34c759' : '#ff3b30'
        ctx.beginPath()
        ctx.arc(20 + i * 16, 20, 5, 0, Math.PI * 2)
        ctx.fill()
      })
      if (progress > 0) {
        ctx.fillStyle = '#0a84ff'
        ctx.fillRect(0, size - 3, size * progress, 3)
      }
      if (overlay) {
        ctx.fillStyle = fg
        ctx.font = '600 56px -apple-system, system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(overlay, size / 2, size / 2 - 40)
      }
    }

    // ---- hand tracking -----------------------------------------------------
    let tracker: HandTracker | null = null
    let handBase: number | null = null
    let handSmooth: number | null = null
    const preview = previewRef.current

    function readHand(now: number) {
      if (!tracker) return null
      const { hand, fresh } = tracker.poll(now)
      if (preview) drawPreview(preview, tracker.video, hand)
      if (!hand) return null
      const x = palmCenter(hand).x
      handSmooth = handSmooth === null ? x : handSmooth + 0.5 * (x - handSmooth)
      if (playing && fresh) {
        const data: Record<string, number> = {}
        hand.forEach((p, i) => {
          data[`x${i}`] = Math.round(p.x * 1e4) / 1e4
          data[`y${i}`] = Math.round(p.y * 1e4) / 1e4
        })
        rec.record('hand', data)
      }
      return handSmooth
    }

    async function setup() {
      if (player !== 'hand') return
      tracker = await startHandTracker(setStatus)
      if (cancelled) tracker.stop()
      cleanups.push(() => tracker?.stop())
    }

    function fail(message: string) {
      setError(message)
      setPhase('error')
      cb.current.onError?.(message)
    }

    // ---- game loop ---------------------------------------------------------
    setup()
      .then(() => (cancelled ? null : api.newChallenge('sword', session)))
      .then((challenge) => {
        if (cancelled || !challenge) return
        const { drops, durationMs } = dropSchedule(challenge.seed)
        let start = performance.now()
        let last = start
        let judged = 0 // how many swords have reached the catch line
        let practice = player === 'hand' ? 0 : PRACTICE.length // index of the current spot
        setPhase(practice < PRACTICE.length ? 'practice' : 'countdown')

        const frame = (now: number) => {
          if (cancelled) return
          const palm = readHand(now)
          if (palm !== null && handBase !== null) ux = clamp(-(palm - handBase) / HAND_RANGE) // camera not mirrored

          if (!playing) {
            if (palm !== null && handBase === null) handBase = palm
            if (practice < PRACTICE.length) {
              // practice: nothing falls, nothing recorded
              if (palm !== null && Math.abs(ux - PRACTICE[practice]) < PRACTICE_HIT) practice++
              if (practice === PRACTICE.length) {
                start = now
                setPhase('countdown')
              } else {
                const label = palm === null ? '✋' : `${practice + 1}/${PRACTICE.length}`
                draw(0, drops, 0, label, PRACTICE[practice])
              }
              raf = requestAnimationFrame(frame)
              return
            }
            if (tracker && palm === null) start = now // no hand → countdown waits
            const left = COUNTDOWN_MS - (now - start)
            if (left > 0) {
              draw(0, drops, 0, tracker && palm === null ? '✋' : String(Math.ceil(left / 1000)))
              raf = requestAnimationFrame(frame)
              return
            }
            playing = true
            t0 = now
            last = now
            rec = createRecorder(t0)
            if (tracker) rec.record('env', environmentFlags(tracker.cameraLabel), 0)
            setPhase('playing')
          }
          const t = now - t0
          const dt = Math.min((now - last) / 1000, 0.05)
          last = now

          if (bot) ux = bot(drops, t, ux, dt)
          const d = activeDrop(drops, t)
          rec.record('frame', { ux: r3(ux), sx: d ? r3(swordX(d, t - d.t)) : 9 }, t)

          // judge swords that just reached the catch line
          while (judged < drops.length && t >= drops[judged].t + FALL_MS) {
            const ok = Math.abs(ux - drops[judged].x2) < CATCH_W
            results.push(ok)
            flash = { t, ok }
            judged++
          }

          draw(t, drops, Math.min(1, t / durationMs))

          if (t < durationMs) {
            raf = requestAnimationFrame(frame)
            return
          }
          playing = false
          tracker?.stop()
          setPhase('scoring')
          const events = rec.events()
          const finished = () => {
            if (cancelled) return
            setPhase('done')
            cb.current.onFinished?.()
          }
          if (session) {
            // app flow: the answer is only {ok: true} — nothing to show, nothing to learn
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
                  // demo page only (never in the app flow): keep the raw game for "Save recording"
                  setDraft({
                    kind: 'sword',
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
      })
      .catch((e) => !cancelled && fail(String(e?.message ?? e)))

    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      cleanups.forEach((f) => f())
    }
  }, [player, run, session, quiet])

  function again() {
    setVerdict(null)
    setDraft(null)
    setPhase('loading')
    setRun((r) => r + 1)
  }

  return (
    <div className="flex w-full max-w-md flex-col items-center gap-5">
      <div className="relative">
        <canvas ref={canvasRef} className="touch-none rounded-3xl" />
        {player === 'hand' && phase !== 'done' && (
          <canvas
            ref={previewRef}
            width={160}
            height={120}
            className="absolute right-2 bottom-2 w-24 rounded-xl opacity-80 shadow-lg ring-1 ring-black/10"
          />
        )}
      </div>

      {phase !== 'done' && (
        <p className="max-w-xs text-center text-sm opacity-70">
          {phase === 'playing'
            ? 'Catch every sword in the sheath. Watch out for the wind!'
            : phase === 'scoring'
              ? 'Scoring…'
              : phase === 'error'
                ? `Error: ${error}`
                : phase === 'loading' && player === 'hand'
                  ? status || 'Starting…'
                  : phase === 'practice'
                    ? 'Practice (nothing falls yet): move your hand left and right — the sheath follows. Put it under the faded sword: left, then right.'
                    : HINT[player]}
        </p>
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
  )
}
