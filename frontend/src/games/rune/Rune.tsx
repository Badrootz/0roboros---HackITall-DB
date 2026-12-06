import { useEffect, useRef, useState } from 'react'
import { api, type Verdict } from '../../lib/api'
import {
  drawPreview,
  environmentFlags,
  handCursor,
  startHandTracker,
  type HandTracker,
} from '../../lib/hand'
import { createRecorder, type RecordingDraft } from '../../lib/telemetry'
import { Result, SaveRecording } from '../tilt-ball/TiltBall'
import { makeRuneBot, type RuneBotKind } from './bots'
import { advance, AIM_MS, dist, fingertip, makeRune, MAX_MS, N, TOL, type Rune } from './world'

// Rune game: trace a seeded rune in the air with the index fingertip. The game result is how much
// of it you traced; what we score is how your speed changes along it (backend/app/scoring/rune.py).
// Game state lives only in this canvas/JS (never in the DOM). All randomness comes from the seed.

export type RunePlayer = 'hand' | 'pointer' | RuneBotKind
type Phase = 'loading' | 'aim' | 'playing' | 'cast' | 'scoring' | 'done' | 'error'

const CAST_MS = 1300
const r3 = (v: number) => Math.round(v * 1000) / 1000

const HINT: Record<RunePlayer, string> = {
  hand: 'Raise your index finger (pointing up, not at the camera). Hold the tip on the golden dot to start, then trace the rune to the end.',
  pointer: 'Move the mouse onto the golden dot to start, then trace the rune.',
  bot: 'A bot is drawing (constant speed).',
  sneaky: 'A sneaky bot is drawing (knows people slow down in curves, adds shake).',
}

type Props = {
  player: RunePlayer
  onExit?: () => void
  /** Same contract as the other games: with `session` → api.verifySession ({ok: true} only),
   * with `quiet` → api.verify but nothing shown (onboarding). */
  session?: string
  quiet?: boolean
  onFinished?: () => void
  onError?: (message: string) => void
}

export default function RuneGame({ player, onExit, session, quiet, onFinished, onError }: Props) {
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
    const R = size / 2 - 18
    const X = (x: number) => size / 2 + x * R
    const Y = (y: number) => size / 2 + y * R

    let rec = createRecorder()
    let cursor: [number, number] | null = null // latest measurement (rune units)
    let shown: [number, number] | null = null // smoothed, for drawing only
    let warnUntil = 0
    let pointer: [number, number] | null = null

    // ---- input -------------------------------------------------------------
    if (player === 'pointer') {
      const onMove = (e: PointerEvent) => {
        const rect = canvas.getBoundingClientRect()
        pointer = [
          ((e.clientX - rect.left) / rect.width) * (size / R) - size / 2 / R,
          ((e.clientY - rect.top) / rect.height) * (size / R) - size / 2 / R,
        ]
      }
      window.addEventListener('pointermove', onMove)
      cleanups.push(() => window.removeEventListener('pointermove', onMove))
    }

    let tracker: HandTracker | null = null
    let lastGood: [number, number] | null = null
    const preview = previewRef.current

    /** New measurement this frame: a point, 'none' (no usable hand), or null (nothing new). */
    function readHand(now: number, recording: boolean): [number, number] | 'none' | null {
      if (!tracker) return null
      const { hand, fresh } = tracker.poll(now)
      if (preview) drawPreview(preview, tracker.video, hand)
      if (!fresh) return null
      if (!hand) return 'none'
      if (recording) {
        const data: Record<string, number> = {}
        hand.forEach((p, i) => {
          data[`x${i}`] = Math.round(p.x * 1e4) / 1e4
          data[`y${i}`] = Math.round(p.y * 1e4) / 1e4
        })
        rec.record('hand', data)
      }
      const tip = fingertip(hand)
      if (!tip) {
        warnUntil = now + 600
        return 'none'
      }
      const c = handCursor(tip)
      const p: [number, number] = [c.ux, c.uy]
      // a jump of a quarter of the rune in one frame is a tracking glitch — skip it once
      if (lastGood && dist(p, lastGood) > 0.3) {
        lastGood = p
        return 'none'
      }
      lastGood = p
      return p
    }

    // ---- drawing -----------------------------------------------------------
    const stars = Array.from({ length: 60 }, (_, i) => [
      (Math.sin(i * 12.9898) * 43758.5453) % 1,
      (Math.sin(i * 78.233) * 12345.678) % 1,
    ])

    function stroke(rune: Rune, to: number, width: number, color: string, blur: number) {
      if (to < 2) return
      ctx.save()
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.shadowColor = color
      ctx.shadowBlur = blur
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.moveTo(X(rune.P[0][0]), Y(rune.P[0][1]))
      for (let i = 1; i < to; i++) ctx.lineTo(X(rune.P[i][0]), Y(rune.P[i][1]))
      ctx.stroke()
      ctx.restore()
    }

    function draw(
      now: number,
      rune: Rune | null,
      prog: number,
      trail: [number, number][],
      overlay?: string,
    ) {
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size * 0.7)
      g.addColorStop(0, '#1b1033')
      g.addColorStop(1, '#07040f')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.roundRect(0, 0, size, size, 24)
      ctx.fill()
      ctx.fillStyle = '#c4b5fd'
      stars.forEach(([a, b], i) => {
        ctx.globalAlpha = 0.25 + 0.25 * Math.sin(now / 1100 + i)
        ctx.fillRect(Math.abs(a) * size, Math.abs(b) * size, 1.5, 1.5)
      })
      ctx.globalAlpha = 1
      if (!rune) return

      stroke(rune, N, 14, 'rgba(139,92,246,.18)', 0)
      stroke(rune, N, 3, 'rgba(196,181,253,.55)', 10)
      if (prog > 1) stroke(rune, prog + 1, 6, 'rgba(250,204,21,.95)', 18)

      // start dot + arrow, end ring
      const s = rune.P[0]
      const a = rune.P[6]
      const ang = Math.atan2(a[1] - s[1], a[0] - s[0])
      ctx.save()
      ctx.shadowColor = '#f5c542'
      ctx.shadowBlur = 16
      ctx.fillStyle = '#f5c542'
      ctx.beginPath()
      ctx.arc(X(s[0]), Y(s[1]), 9 * (1 + 0.2 * Math.sin(now / 180)), 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
      ctx.save()
      ctx.translate(X(s[0]) + Math.cos(ang) * 24, Y(s[1]) + Math.sin(ang) * 24)
      ctx.rotate(ang)
      ctx.fillStyle = 'rgba(245,197,66,.8)'
      ctx.beginPath()
      ctx.moveTo(8, 0)
      ctx.lineTo(-5, -6)
      ctx.lineTo(-5, 6)
      ctx.fill()
      ctx.restore()
      const e = rune.P[N - 1]
      ctx.strokeStyle = 'rgba(245,197,66,.6)'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(X(e[0]), Y(e[1]), 8, 0, Math.PI * 2)
      ctx.stroke()

      if (trail.length > 1) {
        ctx.save()
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.shadowColor = '#fb923c'
        ctx.shadowBlur = 10
        ctx.strokeStyle = 'rgba(251,146,60,.85)'
        ctx.lineWidth = 2.5
        ctx.beginPath()
        ctx.moveTo(X(trail[0][0]), Y(trail[0][1]))
        for (const p of trail) ctx.lineTo(X(p[0]), Y(p[1]))
        ctx.stroke()
        ctx.restore()
      }
      if (shown) {
        const on = dist(shown, rune.P[Math.min(N - 1, prog + 3)]) < TOL || prog === 0
        ctx.save()
        ctx.shadowColor = on ? '#fde68a' : '#f87171'
        ctx.shadowBlur = 14
        ctx.fillStyle = on ? 'rgba(255,251,235,.95)' : 'rgba(248,113,113,.9)'
        ctx.beginPath()
        ctx.arc(X(shown[0]), Y(shown[1]), 6, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
      ctx.fillStyle = 'rgba(237,233,254,.9)'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      if (overlay) {
        ctx.font = '600 22px -apple-system, system-ui, sans-serif'
        ctx.fillText(overlay, size / 2, 26)
      }
      if (now < warnUntil) {
        ctx.fillStyle = 'rgba(251,146,60,.95)'
        ctx.font = '600 15px -apple-system, system-ui, sans-serif'
        ctx.fillText('☝ finger up, not at the camera', size / 2, size - 22)
      }
    }

    function drawCast(now: number, rune: Rune, k: number, ok: boolean, sparks: number[][]) {
      draw(now, rune, ok ? N - 1 : 0, [])
      if (ok) {
        stroke(rune, N, 8 + 18 * (1 - k), `rgba(255,236,170,${1 - k * 0.6})`, 36)
        ctx.fillStyle = `rgba(255,240,200,${0.2 * (1 - k)})`
        ctx.fillRect(0, 0, size, size)
        for (const [x, y, vx, vy, life] of sparks) {
          ctx.fillStyle = `rgba(253,224,71,${Math.max(0, 1 - k / life)})`
          ctx.fillRect(X(x + vx * k * 0.6), Y(y + vy * k * 0.6), 3, 3)
        }
      }
      ctx.fillStyle = ok ? 'rgba(255,247,205,.95)' : 'rgba(248,113,113,.9)'
      ctx.font = '700 28px -apple-system, system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(ok ? '✨ Spell cast!' : 'The spell fizzled…', size / 2, size / 2)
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
      .then(() => (cancelled ? null : api.newChallenge('rune', session)))
      .then((challenge) => {
        if (cancelled || !challenge) return
        const rune = makeRune(challenge.seed)
        const bot = player === 'bot' || player === 'sneaky' ? makeRuneBot(player, rune) : null
        let mode: 'aim' | 'playing' | 'cast' = 'aim'
        let aimSince = 0
        let t0 = 0
        let lastBot = 0
        let prog = 0
        let castAt = 0
        let ok = false
        const trail: [number, number][] = []
        let sparks: number[][] = []
        setPhase('aim')

        const frame = (now: number) => {
          if (cancelled) return
          // one new measurement per camera frame (hand) / ~30 per second (mouse, bots)
          let m: [number, number] | 'none' | null = null
          if (tracker) m = readHand(now, mode === 'playing')
          else if (now - lastBot >= 33) {
            lastBot = now
            m = bot ? (mode === 'playing' ? bot(now - t0) : rune.P[0]) : pointer
          }
          if (m && m !== 'none') {
            cursor = m
            shown = shown ? [shown[0] * 0.5 + m[0] * 0.5, shown[1] * 0.5 + m[1] * 0.5] : m
          }

          if (mode === 'aim') {
            const onStart = m !== 'none' && cursor && dist(cursor, rune.P[0]) < TOL * 0.8
            if (onStart) {
              if (!aimSince) aimSince = now
              const k = Math.min(1, (now - aimSince) / AIM_MS)
              draw(now, rune, 0, [], 'Trace the rune')
              ctx.strokeStyle = '#fde68a'
              ctx.lineWidth = 3
              ctx.beginPath()
              ctx.arc(
                X(rune.P[0][0]),
                Y(rune.P[0][1]),
                18,
                -Math.PI / 2,
                -Math.PI / 2 + k * Math.PI * 2,
              )
              ctx.stroke()
              if (k >= 1) {
                mode = 'playing'
                t0 = now
                rec = createRecorder(t0)
                if (tracker) rec.record('env', environmentFlags(tracker.cameraLabel), 0)
                setPhase('playing')
              }
            } else {
              aimSince = 0
              draw(now, rune, 0, [], tracker && !cursor ? '✋' : 'Trace the rune')
            }
            raf = requestAnimationFrame(frame)
            return
          }

          if (mode === 'playing') {
            const t = now - t0
            if (m && m !== 'none') {
              rec.record('frame', { x: r3(m[0]), y: r3(m[1]) }, t)
              prog = advance(rune, prog, m)
              trail.push(m)
            }
            draw(now, rune, prog, trail, `${Math.round((prog / (N - 1)) * 100)}%`)
            if (prog >= N - 6 || t > MAX_MS) {
              ok = prog >= N - 6
              mode = 'cast'
              castAt = now
              if (ok)
                sparks = Array.from({ length: 160 }, () => {
                  const p = rune.P[Math.floor(Math.random() * N)] // visual only, not game state
                  const a = Math.random() * Math.PI * 2
                  const v = 0.2 + Math.random() * 0.9
                  return [p[0], p[1], Math.cos(a) * v, Math.sin(a) * v, 0.6 + Math.random() * 0.9]
                })
              tracker?.stop()
              setPhase('cast')
            }
            raf = requestAnimationFrame(frame)
            return
          }

          // cast: short celebration, then score
          const k = (now - castAt) / CAST_MS
          drawCast(now, rune, Math.min(1, k), ok, sparks)
          if (k < 1) {
            raf = requestAnimationFrame(frame)
            return
          }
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
                    kind: 'rune',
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
            className={`max-w-xs text-sm opacity-70 ${player === 'hand' ? 'text-left' : 'text-center'}`}
          >
            {phase === 'playing'
              ? 'Follow the line to the ring at the end.'
              : phase === 'scoring' || phase === 'cast'
                ? 'Scoring…'
                : phase === 'error'
                  ? `Error: ${error}`
                  : phase === 'loading' && player === 'hand'
                    ? status || 'Starting…'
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
  )
}
