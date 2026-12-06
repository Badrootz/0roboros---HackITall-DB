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
import { createRecorder, downloadRecording, type RecordingDraft } from '../../lib/telemetry'
import { makeBot, type BotKind } from './bots'
import {
  BALL_R,
  TARGET_R,
  gustSchedule,
  ropeForce,
  ropeTaut,
  step,
  targetAt,
  targetSpots,
  windAt,
  type Gust,
  type State,
} from './world'

export type Player = 'hand' | 'tilt' | 'pointer' | BotKind
type Phase = 'loading' | 'practice' | 'countdown' | 'playing' | 'scoring' | 'done' | 'error'

const COUNTDOWN_MS = 2500
// Camera players first pull the ball into these two spots (no wind, nothing recorded or scored),
// so a first-timer learns the string before the real game starts.
const PRACTICE: [number, number][] = [
  [-0.45, 0],
  [0.45, 0],
]
const PRACTICE_HIT = 0.12
const clamp = (v: number) => Math.max(-1, Math.min(1, v))
const r3 = (v: number) => Math.round(v * 1000) / 1000

const HINT: Record<Player, string> = {
  hand: 'Raise one hand. The ring cursor follows it and is tied to the ball by a string — when the wind blows it away or the ring jumps, pull it back in. Video stays on your device.',
  tilt: 'Hold your phone the way that feels level — that is "neutral". Tilt to roll the ball.',
  pointer:
    'The ring cursor follows your mouse and is tied to the ball by a string — when the wind blows it away or the ring jumps, pull it back in.',
  bot: 'A perfect bot is playing (reacts on the very next frame).',
  sneaky: 'A sneaky bot is playing (adds a 250 ms delay + random jitter to look human).',
}

type Props = {
  player: Player
  onExit?: () => void
  /** In the app (/play, /phone) the page never learns or shows a verdict (tarpit rule):
   * with `session` the game is checked with api.verifySession (answer: {ok: true} only);
   * with `quiet` (onboarding games, no session) it uses api.verify but shows nothing. */
  session?: string
  quiet?: boolean
  onFinished?: () => void
  onError?: (message: string) => void
}

export default function TiltBall({ player, onExit, session, quiet, onFinished, onError }: Props) {
  const inApp = Boolean(session || quiet)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLCanvasElement>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [draft, setDraft] = useState<RecordingDraft | null>(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [run, setRun] = useState(0)
  // latest callbacks without restarting the game when the parent re-renders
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

    const s: State = { x: 0, y: 0, vx: 0, vy: 0 }
    const input = { ux: 0, uy: 0 }
    let rec = createRecorder()
    let playing = false
    let t0 = 0

    // ---- input -------------------------------------------------------------
    if (player === 'tilt') {
      let base = { beta: 0, gamma: 0 }
      const onOrientation = (e: DeviceOrientationEvent) => {
        const beta = e.beta ?? 0
        const gamma = e.gamma ?? 0
        if (!playing) {
          base = { beta, gamma } // calibrate until the game starts
          return
        }
        input.ux = clamp((gamma - base.gamma) / 25)
        input.uy = clamp((beta - base.beta) / 25)
        rec.record('orientation', { beta: r3(beta), gamma: r3(gamma) })
      }
      window.addEventListener('deviceorientation', onOrientation)
      cleanups.push(() => window.removeEventListener('deviceorientation', onOrientation))
    } else if (player === 'pointer') {
      const onMove = (e: PointerEvent) => {
        const rect = canvas.getBoundingClientRect()
        const x = e.clientX - rect.left
        const y = e.clientY - rect.top
        input.ux = clamp((x / rect.width) * 2 - 1) // cursor position in the arena
        input.uy = clamp((y / rect.height) * 2 - 1)
        if (playing) rec.record('pointer', { x: Math.round(x), y: Math.round(y) })
      }
      window.addEventListener('pointermove', onMove)
      cleanups.push(() => window.removeEventListener('pointermove', onMove))
    }
    const bot = player === 'bot' || player === 'sneaky' ? makeBot(player) : null
    // Phone tilt: input IS the force. Everything else: input is a cursor tied to the ball by a string.
    const magnet = player !== 'tilt'

    // ---- drawing -----------------------------------------------------------
    function circle(x: number, y: number, r: number) {
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
    }

    function draw(
      t: number,
      gusts: Gust[],
      progress: number,
      overlay?: string,
      goal?: [number, number],
    ) {
      const c = size / 2
      const R = size / 2 - 8
      ctx.clearRect(0, 0, size, size)

      circle(c, c, R)
      ctx.fillStyle = dark ? '#1c1c1e' : '#f2f2f7'
      ctx.fill()

      // wind streaks while a gust blows
      const [gx, gy] = windAt(gusts, targetSpots(gusts), t)
      if (gx || gy) {
        const a = Math.atan2(gy, gx)
        const dx = Math.cos(a)
        const dy = Math.sin(a)
        ctx.save()
        circle(c, c, R)
        ctx.clip()
        ctx.strokeStyle = 'rgba(10,132,255,0.5)'
        ctx.lineCap = 'round'
        for (let k = -4; k <= 4; k++) {
          for (let j = 0; j < 4; j++) {
            const along = ((t * 0.9 + j * R * 0.5 + (k + 4) * 37) % (R * 2.4)) - R * 1.2
            const ox = c - dy * k * R * 0.22 + dx * along
            const oy = c + dx * k * R * 0.22 + dy * along
            ctx.lineWidth = 1.5 + ((k + j) % 2)
            ctx.beginPath()
            ctx.moveTo(ox, oy)
            ctx.lineTo(ox + dx * 30, oy + dy * 30)
            ctx.stroke()
          }
        }
        ctx.restore()
      }

      // practice spot
      if (goal) {
        circle(c + goal[0] * R, c + goal[1] * R, (PRACTICE_HIT + BALL_R) * R)
        ctx.fillStyle = 'rgba(10,132,255,0.12)'
        ctx.fill()
        ctx.setLineDash([5, 5])
        ctx.strokeStyle = '#0a84ff'
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.setLineDash([])
      }

      // target ring: jumps to a new spot at each scheduled moment
      const [tx, ty] = targetAt(gusts, targetSpots(gusts), t)
      const inside = Math.hypot(s.x - tx, s.y - ty) < TARGET_R
      circle(c + tx * R, c + ty * R, TARGET_R * R)
      ctx.strokeStyle = inside ? '#34c759' : dark ? '#48484a' : '#c7c7cc'
      ctx.lineWidth = 3
      ctx.stroke()

      // progress arc
      if (progress > 0) {
        ctx.beginPath()
        ctx.arc(c, c, R + 4, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2)
        ctx.strokeStyle = '#0a84ff'
        ctx.lineWidth = 3
        ctx.stroke()
      }

      // cursor + the string to the ball (faint and dashed while slack, solid while it pulls)
      if (magnet) {
        const kx = c + input.ux * R
        const ky = c + input.uy * R
        const taut = ropeTaut(input.ux, input.uy, s)
        ctx.beginPath()
        ctx.moveTo(kx, ky)
        ctx.lineTo(c + s.x * R, c + s.y * R)
        ctx.setLineDash(taut ? [] : [4, 6])
        ctx.strokeStyle = taut ? 'rgba(10,132,255,0.85)' : 'rgba(10,132,255,0.3)'
        ctx.lineWidth = taut ? 2.5 : 1.5
        ctx.stroke()
        ctx.setLineDash([])
        circle(kx, ky, BALL_R * R * 1.6)
        ctx.strokeStyle = '#0a84ff'
        ctx.lineWidth = 2.5
        ctx.stroke()
      }

      // ball
      circle(c + s.x * R, c + s.y * R, BALL_R * R)
      ctx.fillStyle = dark ? '#f5f5f7' : '#1d1d1f'
      ctx.fill()

      if (overlay) {
        ctx.fillStyle = dark ? '#f5f5f7' : '#1d1d1f'
        ctx.font = '600 56px -apple-system, system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(overlay, c, c - R * 0.55)
      }
    }

    // ---- hand tracking (camera) ---------------------------------------------
    let tracker: HandTracker | null = null
    let handSmooth: { x: number; y: number } | null = null
    const preview = previewRef.current

    function readHand(now: number) {
      if (!tracker) return null
      const { hand, fresh } = tracker.poll(now)
      if (preview) drawPreview(preview, tracker.video, hand)
      if (!hand) return null
      const c = palmCenter(hand)
      // light smoothing against detection jitter (keeps the slow, human part of the motion)
      handSmooth = handSmooth
        ? {
            x: handSmooth.x + 0.5 * (c.x - handSmooth.x),
            y: handSmooth.y + 0.5 * (c.y - handSmooth.y),
          }
        : c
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
      if (cancelled) tracker.stop() // effect was torn down while the camera was starting
      cleanups.push(() => tracker?.stop())
    }

    // ---- game loop ---------------------------------------------------------
    setup()
      .then(() => (cancelled ? null : api.newChallenge('tilt-ball', session)))
      .then((challenge) => {
        if (cancelled || !challenge) return
        const { gusts, durationMs } = gustSchedule(challenge.seed)
        const spots = targetSpots(gusts)
        let start = performance.now()
        let last = start
        let practice = player === 'hand' ? 0 : PRACTICE.length // index of the current spot
        setPhase(practice < PRACTICE.length ? 'practice' : 'countdown')

        const frame = (now: number) => {
          if (cancelled) return
          const palm = readHand(now)
          if (palm) Object.assign(input, handCursor(palm)) // fixed zone in the middle of the camera

          if (!playing) {
            if (practice < PRACTICE.length) {
              // practice: free movement, no wind, nothing recorded
              const dt = Math.min((now - last) / 1000, 0.05)
              last = now
              if (palm) step(s, ...ropeForce(input.ux, input.uy, s), 0, 0, dt)
              const [px, py] = PRACTICE[practice]
              if (Math.hypot(s.x - px, s.y - py) < PRACTICE_HIT) practice++
              if (practice === PRACTICE.length) {
                Object.assign(s, { x: 0, y: 0, vx: 0, vy: 0 }) // the real game starts centred
                start = now
                setPhase('countdown')
              } else {
                draw(
                  0,
                  gusts,
                  0,
                  palm ? `${practice + 1}/${PRACTICE.length}` : '✋',
                  PRACTICE[practice],
                )
              }
              raf = requestAnimationFrame(frame)
              return
            }
            if (tracker && !palm) start = now // no hand → countdown waits
            const left = COUNTDOWN_MS - (now - start)
            if (left > 0) {
              draw(0, gusts, 0, tracker && !palm ? '✋' : String(Math.ceil(left / 1000)))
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

          const target = targetAt(gusts, spots, t)
          if (bot) [input.ux, input.uy] = bot(s, t, target)
          // (camera: input was set from the hand above; if the hand is lost the cursor just stays put)
          const [fx, fy] = magnet ? ropeForce(input.ux, input.uy, s) : [input.ux, input.uy]
          const [gx, gy] = windAt(gusts, spots, t)
          step(s, fx, fy, gx, gy, dt)
          // tx/ty: the target (the server recomputes it from the seed; recorded so offline tools
          // can tell jump games from the old wind games)
          rec.record(
            'frame',
            {
              bx: r3(s.x),
              by: r3(s.y),
              ux: r3(input.ux),
              uy: r3(input.uy),
              tx: r3(target[0]),
              ty: r3(target[1]),
            },
            t,
          )

          draw(t, gusts, Math.min(1, t / durationMs), tracker && !palm ? '✋' : undefined)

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
                    kind: 'tilt-ball',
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

    function fail(message: string) {
      setError(message)
      setPhase('error')
      cb.current.onError?.(message)
    }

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
      <div ref={cardRef} className="relative transition-transform duration-75 ease-out">
        <canvas ref={canvasRef} className="touch-none rounded-full" />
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
              ? 'Keep the ball inside the ring. When the wind blows or the ring jumps, pull the ball back in.'
              : phase === 'scoring'
                ? 'Scoring…'
                : phase === 'error'
                  ? `Error: ${error}`
                  : phase === 'loading' && player === 'hand'
                    ? status || 'Starting…'
                    : phase === 'practice'
                      ? 'Practice (no wind yet): the blue ring follows your hand and pulls the ball. Pull the ball into the dashed circle — left, then right.'
                      : phase === 'countdown' && player === 'hand'
                        ? 'Show one hand to the camera. The blue ring follows it and is tied to the ball by a string. When the wind blows it away or the ring jumps, pull it back in.'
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

const LABELS: Record<string, [string, (v: number) => string]> = {
  reaction_ms: ['Reaction time', (v) => `${Math.round(v)} ms`],
  retarget_ms: ['Turning after a feint', (v) => `${Math.round(v)} ms`],
  catches: ['Swords caught', (v) => `${v} / 6`],
  reaction_cv: ['Reaction variability', (v) => `${Math.round(v * 100)}%`],
  smoothness: ['Hand-like motion', (v) => v.toFixed(2)],
  corrections: ['Corrections after gust', (v) => v.toFixed(1)],
  exploration: ['Exploring at start', (v) => `${Math.round(v * 100)}%`],
  env_flags: ['Suspicious environment', (v) => `${v} flag${v === 1 ? '' : 's'}`],
  gusts_noticed: ['Gusts noticed', (v) => `${v} / 7`],
  on_target: ['Time on target', (v) => `${Math.round(v * 100)}%`],
  curve_slowdown: ['Slows down in curves', (v) => `${v.toFixed(2)} (people −0.14 … −0.33)`],
  law_fit: ['Fits the curve law', (v) => v.toFixed(2)],
  speed_cv: ['Speed variation', (v) => `${Math.round(v * 100)}%`],
  traced: ['Rune traced', (v) => `${Math.round(v * 100)}%`],
  reflection_z: ['Screen light on the face', (v) => `z ${v.toFixed(1)} (real ≥ 4.5)`],
  reflection_corr: ['Follows the screen colour', (v) => v.toFixed(2)],
  signs_done: ['Hand signs made', (v) => `${v} / 3`],
  sign_reaction_ms: ['Time to make a sign', (v) => `${Math.round(v)} ms`],
}

const VERDICT = {
  human: ['Human', 'Late, uneven, slightly clumsy reactions — very human.', 'text-green-600'],
  bot: ['Bot', 'Too fast, too regular or too jittery to be a person.', 'text-red-500'],
  unsure: [
    'Not sure',
    'Could be either — a real system would ask for one more challenge.',
    'text-amber-500',
  ],
} as const

/** "Save recording" for collecting real players (demo page only). Only hand points, no video. */
export function SaveRecording({ draft }: { draft: RecordingDraft }) {
  const [tag, setTag] = useState(() => localStorage.getItem('oroboros.tag') ?? 'p01')
  const [saved, setSaved] = useState(false)
  function save() {
    localStorage.setItem('oroboros.tag', tag)
    downloadRecording(draft, tag)
    setSaved(true)
  }
  return (
    <div className="flex w-full max-w-xs items-center gap-2 text-sm">
      <input
        value={tag}
        onChange={(e) => setTag(e.target.value)}
        title="Who played — a code like p01, no real names"
        className="w-20 rounded-full border border-black/10 bg-transparent px-3 py-1.5 font-mono dark:border-white/20"
      />
      <button
        onClick={save}
        className="flex-1 rounded-full bg-black/5 px-4 py-1.5 font-medium active:scale-95 dark:bg-white/10"
      >
        {saved ? 'Saved ✓ (again?)' : 'Save recording ⬇'}
      </button>
    </div>
  )
}

/** `lines` lets a game explain the verdict in its own words (default: the reaction-time wording). */
export function Result({
  verdict,
  lines,
}: {
  verdict: Verdict
  lines?: Partial<Record<Verdict['verdict'], string>>
}) {
  const [title, defaultLine, color] = VERDICT[verdict.verdict]
  const line = lines?.[verdict.verdict] ?? defaultLine
  return (
    <div className="w-full max-w-xs rounded-2xl bg-black/5 p-5 dark:bg-white/10">
      <div className="flex items-baseline justify-between">
        <span className={`text-2xl font-semibold ${color}`}>{title}</span>
        <span className="font-mono text-sm opacity-60">
          {Math.round(verdict.human_score * 100)}% human
        </span>
      </div>
      <p className="mt-1 text-sm opacity-70">{line}</p>
      <dl className="mt-4 grid grid-cols-2 gap-y-1.5 text-sm">
        {Object.entries(verdict.signals)
          .filter(([k]) => k in LABELS)
          .map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="opacity-60">{LABELS[k][0]}</dt>
              <dd className="text-right font-mono">{LABELS[k][1](v)}</dd>
            </div>
          ))}
      </dl>
    </div>
  )
}
