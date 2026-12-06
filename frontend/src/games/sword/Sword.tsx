import { useEffect, useRef, useState } from 'react'
import { api, type Verdict } from '../../lib/api'
import {
  drawPreview,
  environmentFlags,
  handCursor,
  palmCenter,
  startHandTracker,
  type HandTracker,
} from '../../lib/hand'
import { createRecorder, type RecordingDraft } from '../../lib/telemetry'
import { Result, SaveRecording } from '../tilt-ball/TiltBall'
import { mulberry32 } from '../tilt-ball/world'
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

    let ux = 0 // sheath x, -1..1
    let rec = createRecorder()
    let playing = false
    let t0 = 0
    const results: boolean[] = [] // caught or not, per finished sword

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

    // ---- drawing (cosmetic only: nothing here feeds the game or the score) --
    // A dojo at dusk. Petals, sparks etc. use a PRNG from the challenge seed (no Math.random).
    const X = (x: number) => size / 2 + x * (size / 2 - 24)
    const Y = (y: number) => size / 2 + y * (size / 2 - 8)
    const floorY = Y(CATCH_Y) + 20
    let fx = mulberry32(1)
    let petals: { x: number; y: number; s: number; sp: number; ph: number }[] = []
    let ridgeFar: number[] = []
    let ridgeNear: number[] = []
    let sparks: { x: number; y: number; vx: number; vy: number; t0: number; c: string }[] = []
    let stuck: { x: number; tilt: number }[] = []
    let popups: { x: number; t0: number; ok: boolean }[] = []
    let shakeAt = -1e9
    let wind = 0 // petals' sideways push while the wind throws a sword

    function initScene(seed: number) {
      fx = mulberry32((seed ^ 0x2545f491) >>> 0)
      petals = Array.from({ length: 22 }, () => ({
        x: fx(),
        y: fx(),
        s: 2.5 + fx() * 2.5,
        sp: 0.6 + fx() * 0.8,
        ph: fx() * Math.PI * 2,
      }))
      ridgeFar = Array.from({ length: 9 }, () => 0.25 + fx() * 0.35)
      ridgeNear = Array.from({ length: 7 }, () => 0.12 + fx() * 0.22)
      sparks = []
      stuck = []
      popups = []
      shakeAt = -1e9
    }

    /** Effects when a sword reaches the sheath line (called by the game loop). */
    function onJudged(x: number, ok: boolean, t: number) {
      const n = ok ? 28 : 14
      for (let i = 0; i < n; i++) {
        const a = -Math.PI * (0.1 + 0.8 * fx())
        const v = (ok ? 90 : 50) + fx() * (ok ? 160 : 70)
        sparks.push({
          x: X(x),
          y: ok ? Y(CATCH_Y) : floorY,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v,
          t0: t,
          c: ok ? (fx() < 0.5 ? '#fde68a' : '#f59e0b') : '#a8a29e',
        })
      }
      popups.push({ x: X(x), t0: t, ok })
      if (!ok) {
        stuck.push({ x, tilt: (fx() - 0.5) * 0.5 })
        shakeAt = t
      }
    }

    function drawSky(now: number) {
      const horizon = floorY - size * 0.05
      const g = ctx.createLinearGradient(0, 0, 0, horizon)
      g.addColorStop(0, '#1e1b4b')
      g.addColorStop(0.55, '#831843')
      g.addColorStop(1, '#f59e0b')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, size, floorY)
      // moon
      ctx.save()
      ctx.shadowColor = 'rgba(254,243,199,0.9)'
      ctx.shadowBlur = 30
      ctx.fillStyle = '#fef3c7'
      ctx.beginPath()
      ctx.arc(size * 0.72, size * 0.24, size * 0.075, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
      // mountains
      const ridge = (hs: number[], base: number, amp: number, color: string) => {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.moveTo(0, floorY)
        hs.forEach((h, i) => ctx.lineTo((i / (hs.length - 1)) * size, base - h * amp))
        ctx.lineTo(size, floorY)
        ctx.closePath()
        ctx.fill()
      }
      ridge(ridgeFar, horizon, size * 0.55, 'rgba(76,29,149,0.55)')
      ridge(ridgeNear, horizon, size * 0.45, '#2e1065')
      // paper lanterns, swaying
      for (const [lx, ph] of [
        [0.13, 0],
        [0.87, 1.7],
      ]) {
        const sway = Math.sin(now / 900 + ph) * 0.08
        ctx.save()
        ctx.translate(size * lx, 0)
        ctx.rotate(sway)
        ctx.strokeStyle = 'rgba(0,0,0,0.5)'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.lineTo(0, 22)
        ctx.stroke()
        ctx.shadowColor = 'rgba(251,146,60,0.9)'
        ctx.shadowBlur = 22
        ctx.fillStyle = '#dc2626'
        ctx.beginPath()
        ctx.ellipse(0, 40, 13, 18, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.shadowBlur = 0
        ctx.fillStyle = '#1c1917'
        ctx.fillRect(-7, 21, 14, 4)
        ctx.fillRect(-7, 56, 14, 4)
        ctx.strokeStyle = 'rgba(254,215,170,0.5)'
        ctx.beginPath()
        ctx.moveTo(0, 25)
        ctx.lineTo(0, 56)
        ctx.stroke()
        ctx.restore()
      }
    }

    function drawPetals(now: number) {
      ctx.fillStyle = 'rgba(251,207,232,0.85)'
      for (const p of petals) {
        const x = (((p.x * size + now * 0.012 * p.sp + wind * p.sp) % size) + size) % size
        const y = (p.y * floorY + now * 0.025 * p.sp) % floorY
        ctx.save()
        ctx.translate(x + Math.sin(now / 600 + p.ph) * 6, y)
        ctx.rotate(now / 700 + p.ph)
        ctx.beginPath()
        ctx.ellipse(0, 0, p.s, p.s * 0.55, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
    }

    function drawFloor() {
      const g = ctx.createLinearGradient(0, floorY, 0, size)
      g.addColorStop(0, '#92400e')
      g.addColorStop(1, '#451a03')
      ctx.fillStyle = g
      ctx.fillRect(0, floorY, size, size - floorY)
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'
      ctx.lineWidth = 1
      for (let k = 1; k < 4; k++) {
        const y = floorY + ((size - floorY) * k) / 4
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(size, y)
        ctx.stroke()
      }
      ctx.fillStyle = 'rgba(254,215,170,0.25)' // edge highlight
      ctx.fillRect(0, floorY, size, 2)
    }

    /** Katana, tip at (px, py) pointing down. */
    function katana(px: number, py: number, alpha = 1, tilt = 0) {
      const blade = size * 0.21
      ctx.save()
      ctx.globalAlpha = alpha
      ctx.translate(px, py)
      ctx.rotate(tilt)
      const g = ctx.createLinearGradient(-5, 0, 5, 0)
      g.addColorStop(0, '#9ca3af')
      g.addColorStop(0.5, '#f9fafb')
      g.addColorStop(1, '#6b7280')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.quadraticCurveTo(-6, -10, -5, -blade)
      ctx.lineTo(5, -blade)
      ctx.quadraticCurveTo(5, -12, 0, 0)
      ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.7)' // hamon / edge
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(-1, -6)
      ctx.lineTo(-2, -blade + 4)
      ctx.stroke()
      ctx.fillStyle = '#d97706' // tsuba
      ctx.beginPath()
      ctx.ellipse(0, -blade - 3, 13, 4.5, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#111827' // grip
      ctx.fillRect(-4, -blade - 30, 8, 26)
      ctx.strokeStyle = '#b45309'
      ctx.lineWidth = 1
      for (let k = 0; k < 4; k++) {
        const y = -blade - 8 - k * 6
        ctx.beginPath()
        ctx.moveTo(-4, y)
        ctx.lineTo(4, y - 5)
        ctx.moveTo(4, y)
        ctx.lineTo(-4, y - 5)
        ctx.stroke()
      }
      ctx.fillStyle = '#d97706'
      ctx.fillRect(-4.5, -blade - 33, 9, 3)
      ctx.restore()
    }

    function drawSheath(glow: boolean) {
      const w = CATCH_W * (size / 2 - 24) * 2
      const px = X(ux)
      const py = Y(CATCH_Y)
      ctx.save()
      if (glow) {
        ctx.shadowColor = 'rgba(253,224,71,0.9)'
        ctx.shadowBlur = 18
      }
      const g = ctx.createLinearGradient(0, py, 0, py + 20)
      g.addColorStop(0, '#7f1d1d')
      g.addColorStop(1, '#1c1917')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.roundRect(px - w / 2, py, w, 20, 8)
      ctx.fill()
      ctx.restore()
      ctx.fillStyle = '#d97706' // gold bands
      ctx.fillRect(px - w / 2 + w * 0.18, py, 3, 20)
      ctx.fillRect(px + w / 2 - w * 0.18 - 3, py, 3, 20)
      ctx.fillStyle = '#0c0a09' // the mouth
      ctx.beginPath()
      ctx.ellipse(px, py + 2, 7, 3.5, 0, 0, Math.PI * 2)
      ctx.fill()
    }

    function drawEffects(t: number) {
      sparks = sparks.filter((p) => t - p.t0 < 700)
      for (const p of sparks) {
        const k = (t - p.t0) / 1000
        const x = p.x + p.vx * k
        const y = p.y + p.vy * k + 260 * k * k
        ctx.globalAlpha = Math.max(0, 1 - (t - p.t0) / 700)
        ctx.fillStyle = p.c
        ctx.fillRect(x - 1.5, y - 1.5, 3, 3)
      }
      ctx.globalAlpha = 1
      popups = popups.filter((p) => t - p.t0 < 900)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = '700 20px -apple-system, system-ui, sans-serif'
      for (const p of popups) {
        const k = (t - p.t0) / 900
        ctx.globalAlpha = 1 - k
        ctx.fillStyle = p.ok ? '#fde68a' : '#fca5a5'
        ctx.fillText(p.ok ? 'Caught!' : 'Missed', p.x, Y(CATCH_Y) - 36 - k * 30)
      }
      ctx.globalAlpha = 1
    }

    function draw(t: number, drops: Drop[], progress: number, overlay?: string, goal?: number) {
      const now = performance.now()
      ctx.clearRect(0, 0, size, size)
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(0, 0, size, size, 24)
      ctx.clip()
      const shake = t - shakeAt < 250 ? (1 - (t - shakeAt) / 250) * 5 : 0
      if (shake) ctx.translate(Math.sin(t * 0.9) * shake, Math.cos(t * 1.3) * shake)

      const d = playing ? activeDrop(drops, t) : null
      const ms = d ? t - d.t : 0
      const feint =
        d && d.switchAt !== null && ms > d.switchAt - 60 && ms < d.switchAt + SWITCH_SLIDE_MS + 300
      if (feint && d) wind += Math.sign(d.x2 - d.x) * 6
      drawSky(now)
      drawPetals(now)
      for (const s of stuck) katana(X(s.x), floorY + 16, 0.95, s.tilt)
      drawFloor()

      if (d) {
        // wind streaks while the feint throws the sword
        if (feint) {
          const dir = Math.sign(d.x2 - d.x)
          ctx.strokeStyle = 'rgba(255,255,255,0.55)'
          ctx.lineWidth = 2
          for (let k = 0; k < 7; k++) {
            const y = Y(swordY(ms)) - 70 + k * 16
            const x0 = X(d.x) - dir * 50 + ((ms * 0.9 + k * 23) % 70) * dir
            ctx.beginPath()
            ctx.moveTo(x0, y)
            ctx.quadraticCurveTo(x0 + dir * 18, y - 4, x0 + dir * 36, y)
            ctx.stroke()
          }
        }
        // motion trail, then the sword
        for (let k = 3; k >= 1; k--) {
          const m = Math.max(0, ms - k * 35)
          katana(X(swordX(d, m)), Y(swordY(m)), 0.12 * (4 - k))
        }
        katana(X(swordX(d, ms)), Y(swordY(ms)))
      }
      if (goal !== undefined) katana(X(goal), Y(CATCH_Y - 0.12), 0.35) // practice: where to go
      const target = d ? swordX(d, ms) : goal
      drawSheath(target !== undefined && Math.abs(ux - target) < CATCH_W)
      drawEffects(t)

      // swords so far: gold = caught, red = missed, faint = still to come
      for (let i = 0; i < drops.length; i++) {
        const ok = results[i]
        ctx.fillStyle = ok === undefined ? 'rgba(255,255,255,0.25)' : ok ? '#fbbf24' : '#ef4444'
        ctx.beginPath()
        ctx.roundRect(size / 2 - ((drops.length - 1) * 12) / 2 + i * 12 - 2.5, 14, 5, 20, 2)
        ctx.fill()
      }
      if (progress > 0) {
        ctx.fillStyle = '#fbbf24'
        ctx.fillRect(0, size - 3, size * progress, 3)
      }
      if (overlay) {
        ctx.save()
        ctx.shadowColor = 'rgba(0,0,0,0.6)'
        ctx.shadowBlur = 12
        ctx.fillStyle = '#fff7ed'
        ctx.font = '700 56px -apple-system, system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(overlay, size / 2, size / 2 - 40)
        ctx.restore()
      }
      ctx.restore()
    }

    // ---- hand tracking -----------------------------------------------------
    let tracker: HandTracker | null = null
    let handSmooth: number | null = null
    const preview = previewRef.current

    function readHand(now: number) {
      if (!tracker) return null
      const { hand, fresh } = tracker.poll(now)
      if (preview) drawPreview(preview, tracker.video, hand)
      if (!hand) return null
      const x = handCursor(palmCenter(hand)).ux // fixed zone in the middle of the camera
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
        initScene(challenge.seed)
        let start = performance.now()
        let last = start
        let judged = 0 // how many swords have reached the catch line
        let practice = player === 'hand' ? 0 : PRACTICE.length // index of the current spot
        setPhase(practice < PRACTICE.length ? 'practice' : 'countdown')

        const frame = (now: number) => {
          if (cancelled) return
          const palm = readHand(now)
          if (palm !== null) ux = palm

          if (!playing) {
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
            onJudged(drops[judged].x2, ok, t)
            judged++
          }

          draw(t, drops, Math.min(1, t / durationMs), tracker && palm === null ? '✋' : undefined)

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
