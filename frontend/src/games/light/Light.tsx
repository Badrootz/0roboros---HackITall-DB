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

const WHY = {
  human: 'Your face lit up with our colours and you made the signs — a real person, right here.',
  bot: "The face didn't light up with our colours (or no signs) — a photo, a recording or a fake camera.",
  unsure: 'Only part of it was clear — a real system would ask once more.',
}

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
  const hudRef = useRef<HTMLCanvasElement>(null)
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

    // ---- the round HUD in the middle (canvas: the sign asked for isn't put in the DOM) ----
    const hud = hudRef.current!
    const hctx = hud.getContext('2d')!
    const HW = 280
    const HH = 330
    const hdpr = window.devicePixelRatio || 1
    hud.width = HW * hdpr
    hud.height = HH * hdpr
    hud.style.width = `${HW}px`
    hud.style.height = `${HH}px`
    hctx.setTransform(hdpr, 0, 0, hdpr, 0, 0)
    const dark = matchMedia('(prefers-color-scheme: dark)').matches
    const EMOJI = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'
    const CX = HW / 2
    const CY = 140
    const R = 118

    function text(s: string, x: number, y: number, font: string, color: string) {
      hctx.font = font
      hctx.fillStyle = color
      hctx.textAlign = 'center'
      hctx.textBaseline = 'middle'
      hctx.fillText(s, x, y)
    }

    function drawIdle(now: number, faceSeen: boolean) {
      hctx.clearRect(0, 0, HW, HH)
      const pulse = 0.5 + 0.5 * Math.sin(now / 450)
      hctx.save()
      hctx.shadowColor = 'rgba(250,204,21,0.7)'
      hctx.shadowBlur = 20 + 20 * pulse
      hctx.fillStyle = `rgba(250,204,21,${0.1 + 0.08 * pulse})`
      hctx.beginPath()
      hctx.arc(CX, CY, R, 0, Math.PI * 2)
      hctx.fill()
      hctx.restore()
      hctx.strokeStyle = 'rgba(250,204,21,0.7)'
      hctx.lineWidth = 2
      hctx.beginPath()
      hctx.arc(CX, CY, R, 0, Math.PI * 2)
      hctx.stroke()
      text('💡', CX, CY - 14, `84px ${EMOJI}`, '#000')
      text(
        faceSeen ? 'Hold still…' : 'Show your face',
        CX,
        CY + 62,
        '600 18px -apple-system, system-ui, sans-serif',
        dark ? '#f5f5f7' : '#1d1d1f',
      )
    }

    function drawPlaying(t: number, cmds: Command[], idx: number, ok: boolean[], doneAt: number[]) {
      hctx.clearRect(0, 0, HW, HH)
      hctx.fillStyle = 'rgba(0,0,0,0.32)'
      hctx.beginPath()
      hctx.arc(CX, CY, R, 0, Math.PI * 2)
      hctx.fill()
      hctx.strokeStyle = 'rgba(255,255,255,0.35)'
      hctx.lineWidth = 2
      hctx.stroke()
      const white = '#ffffff'
      const font = (px: number, w = 600) => `${w} ${px}px -apple-system, system-ui, sans-serif`
      text(
        `${Math.max(0, Math.ceil((DUR - t) / 1000))}s`,
        CX,
        CY - R + 24,
        font(14),
        'rgba(255,255,255,0.85)',
      )

      const c = idx >= 0 ? cmds[idx] : null
      if (c) {
        // time left for this sign
        const frac = Math.min(1, (t - c.start) / (c.end - c.start))
        hctx.lineCap = 'round'
        hctx.lineWidth = 7
        hctx.strokeStyle = 'rgba(255,255,255,0.15)'
        hctx.beginPath()
        hctx.arc(CX, CY, R - 12, 0, Math.PI * 2)
        hctx.stroke()
        hctx.strokeStyle = ok[idx] ? '#22c55e' : white
        hctx.beginPath()
        hctx.arc(CX, CY, R - 12, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2)
        hctx.stroke()
        if (ok[idx]) {
          const pop = 1 + 0.35 * Math.max(0, 1 - (t - doneAt[idx]) / 250)
          hctx.fillStyle = '#22c55e'
          hctx.beginPath()
          hctx.arc(CX, CY - 8, 46 * pop, 0, Math.PI * 2)
          hctx.fill()
          text('✓', CX, CY - 6, font(56 * pop, 800), white)
          text('Got it!', CX, CY + 64, font(20, 700), white)
        } else {
          text(c.icon, CX, CY - 10, `92px ${EMOJI}`, '#000')
          text(c.label, CX, CY + 64, font(20, 700), white)
        }
      } else {
        text('👀', CX, CY - 10, `76px ${EMOJI}`, '#000')
        text(t < cmds[0].start ? 'Get ready…' : 'Keep looking', CX, CY + 60, font(18), white)
      }

      // the three signs: done / missed / now / still hidden
      cmds.forEach((cm, i) => {
        const x = CX + (i - 1) * 58
        const y = 302
        const past = t >= cm.end
        hctx.lineWidth = 3
        if (ok[i]) {
          hctx.fillStyle = '#22c55e'
          hctx.beginPath()
          hctx.arc(x, y, 20, 0, Math.PI * 2)
          hctx.fill()
          text('✓', x, y + 1, font(20, 800), white)
        } else if (past) {
          hctx.fillStyle = '#ef4444'
          hctx.beginPath()
          hctx.arc(x, y, 20, 0, Math.PI * 2)
          hctx.fill()
          text('✕', x, y + 1, font(18, 800), white)
        } else if (i === idx) {
          hctx.fillStyle = 'rgba(0,0,0,0.35)'
          hctx.strokeStyle = white
          hctx.beginPath()
          hctx.arc(x, y, 20, 0, Math.PI * 2)
          hctx.fill()
          hctx.stroke()
          text(cm.icon, x, y + 1, `20px ${EMOJI}`, '#000')
        } else {
          hctx.fillStyle = 'rgba(0,0,0,0.25)'
          hctx.beginPath()
          hctx.arc(x, y, 20, 0, Math.PI * 2)
          hctx.fill()
          text('?', x, y + 1, font(18, 700), 'rgba(255,255,255,0.8)')
        }
      })
    }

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
      const doneAt = cmds.map(() => 0)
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
          drawIdle(now, seen > 0)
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
                doneAt[idx] = t
              }
            } else hold = 0
          }
        }
        drawPlaying(t, cmds, idx, ok, doneAt)
        if (t < DUR) {
          raf = requestAnimationFrame(frame)
          return
        }

        setGlow(null)
        hctx.clearRect(0, 0, HW, HH)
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
    setPhase('loading')
    setRun((r) => r + 1)
  }

  const playing = phase === 'playing'
  const intro = phase === 'loading' || phase === 'aim'
  return (
    <>
      {/* the whole screen is the light source */}
      <div ref={glowRef} className="pointer-events-none fixed inset-0" />
      <div className="relative flex w-full max-w-md flex-col items-center gap-5">
        {intro && (
          <div className="w-full max-w-xs rounded-2xl bg-black/5 p-4 text-sm dark:bg-white/10">
            <p className="font-semibold">Light check — about 15 seconds</p>
            <ol className="mt-2 space-y-1.5 opacity-80">
              <li>🙂 Face in the camera, screen brightness up</li>
              <li>🌈 The screen changes colour (at most twice a second)</li>
              <li>✌️ Show each hand sign that appears, next to your face</li>
            </ol>
            <p className="mt-2 text-xs opacity-60">
              Skip this if flashing colours bother you. Video never leaves your device.
            </p>
          </div>
        )}
        <canvas
          ref={hudRef}
          className={phase === 'done' || phase === 'scoring' || phase === 'error' ? 'hidden' : ''}
        />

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
              className={`max-w-xs text-sm ${playing ? 'rounded-full bg-black/30 px-3 py-1 font-medium text-white' : 'opacity-70'} ${player === 'hand' ? 'text-left' : 'text-center'}`}
            >
              {phase === 'scoring'
                ? 'Checking…'
                : phase === 'error'
                  ? `Error: ${error}`
                  : phase === 'loading' && player === 'hand'
                    ? status || 'Starting…'
                    : phase === 'aim' && player === 'hand'
                      ? 'It starts by itself once it sees your face.'
                      : playing && player === 'hand'
                        ? 'Look at the screen'
                        : HINT[player]}
            </p>
          </div>
        )}

        {verdict && <Result verdict={verdict} lines={WHY} />}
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
