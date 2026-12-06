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
import { makeZoneBot, type ZoneBotKind } from './bots'
import {
  BALL_R,
  CURSOR_REACH,
  INSIDE_R,
  INTRO_MS,
  PLAY_MS,
  stepBall,
  TICK_MS,
  ZONE_R,
  zoneAt,
  zonePath,
  type Ball,
} from './world'

// "Find the zone" (kind "zone"). A round patch of fine noise slides against the rest; keep the ball
// (your palm) inside it. Any single frame is the same random dots everywhere, so a model that looks at
// one screenshot has nothing to go on — only motion shows the zone. The background slides too (opposite
// way, same speed), so subtracting two frames shows nothing either, and dots live only ~0.3 s.
// A dedicated optical-flow attacker can still find it: that's the accepted trade-off for a human-friendly look.
//
// The zone's path and the noise's sliding direction come from the challenge seed (world.ts), so the
// server rebuilds where the zone was. The zone centre is never sent. Game state lives only in this
// canvas/JS (never in the DOM).

export type NoisePlayer = 'hand' | 'pointer' | ZoneBotKind
type Phase = 'loading' | 'intro' | 'playing' | 'scoring' | 'done' | 'error'

// ---- look (not part of the game rules) -------------------------------------------------------------
const GRAIN = Math.max(1, Number(new URLSearchParams(location.search).get('grain')) || 1) // dot size, CSS px
// Noise speed: at least one whole dot per frame along the main axis (= 60-85 dots/s, depending on the
// direction). Slower, some frames would shift nothing and subtracting two of them would show a faint ring
// at the zone's edge (measured: 9.8% vs 6.4% changed); this way every frame changes ~50% everywhere.
const LIFETIME_FLIP = 0.06 // share of dots redrawn per tick (~0.3 s average life)
const DARK = [28, 30, 44]
const LIGHT = [92, 116, 196]
const r3 = (v: number) => Math.round(v * 1000) / 1000
const clamp = (v: number) => Math.max(-1, Math.min(1, v))
const wrap = (v: number, m: number) => ((v % m) + m) % m

const HINT: Record<NoisePlayer, string> = {
  hand: 'Follow the outlined patch with your palm — the outline fades, the motion stays.',
  pointer: 'Follow the outlined patch with the mouse — the outline fades, the motion stays.',
  bot: 'A perfect bot is playing (knows where the zone is, zero lag).',
  sneaky: 'A sneaky bot is playing (250 ms fake delay + jitter).',
}

type Props = {
  player: NoisePlayer
  onExit?: () => void
  /** Same contract as the other games: `session` → verifySession ({ok: true} only), `quiet` → no verdict shown. */
  session?: string
  quiet?: boolean
  onFinished?: () => void
  onError?: (message: string) => void
}

export default function Noise({ player, onExit, session, quiet, onFinished, onError }: Props) {
  const inApp = Boolean(session || quiet)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const previewRef = useRef<HTMLCanvasElement>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [status, setStatus] = useState('')
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [draft, setDraft] = useState<RecordingDraft | null>(null)
  const [error, setError] = useState('')
  const [run, setRun] = useState(0)
  const cb = useRef({ onFinished, onError })
  useEffect(() => {
    cb.current = { onFinished, onError }
  })

  useEffect(() => {
    let cancelled = false
    let raf = 0
    let tracker: HandTracker | null = null
    const cleanups: (() => void)[] = []

    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    const size = Math.min(window.innerWidth - 32, 420)
    const dpr = window.devicePixelRatio || 1
    canvas.width = canvas.height = Math.round(size * dpr)
    canvas.style.width = canvas.style.height = `${size}px`
    const C = size / 2
    const R = size / 2 - 8
    const PX = (v: number) => C + v * R // arena units → CSS px

    // ---- noise buffers: camouflage only, so Math.random is fine here (the seed decides the zone's
    // path and the sliding direction; which dots are light never matters to the game or the score) ----
    const G = Math.ceil(size / GRAIN)
    const N = G * G
    const off = document.createElement('canvas')
    off.width = off.height = G
    const octx = off.getContext('2d')!
    const img = octx.createImageData(G, G)
    const px = new Uint32Array(img.data.buffer)
    const bgTex = new Uint8Array(N)
    const fgTex = new Uint8Array(N)
    for (let i = 0; i < N; i++) {
      bgTex[i] = Math.random() < 0.5 ? 1 : 0
      fgTex[i] = Math.random() < 0.5 ? 1 : 0
    }
    const abgr = ([r, g, b]: number[]) => (0xff000000 | (b << 16) | (g << 8) | r) >>> 0
    const cDark = abgr(DARK)
    const cLight = abgr(LIGHT)
    const flip = (t: Uint8Array) => {
      const n = (t.length * LIFETIME_FLIP) | 0
      for (let i = 0; i < n; i++) t[(Math.random() * t.length) | 0] ^= 1
    }

    // ---- game state (arena units) ----
    const zoff = [0, 0]
    const boff = [0, 0]
    let zone: [number, number] = [0, 0]
    const ball: Ball = { x: 0, y: 0, vx: 0, vy: 0 }
    const cursor = { x: 0, y: 0 }
    let current: Phase = 'loading'
    let introTick = 0 // ticks since the hand was seen (intro)
    let playTick = 0 // ticks of the scored part
    let handSeen = false
    let handSmooth: { x: number; y: number } | null = null
    let rec = createRecorder()
    const bot = player === 'bot' || player === 'sneaky' ? makeZoneBot(player) : null
    if (bot) handSeen = true

    const go = (p: Phase) => {
      current = p
      if (!cancelled) setPhase(p)
    }
    function fail(message: string) {
      if (cancelled) return
      setError(message)
      go('error')
      cb.current.onError?.(message)
    }

    if (player === 'pointer') {
      const onMove = (e: PointerEvent) => {
        const r = canvas.getBoundingClientRect()
        cursor.x = clamp((e.clientX - r.left - C) / R)
        cursor.y = clamp((e.clientY - r.top - C) / R)
        handSeen = true
      }
      window.addEventListener('pointermove', onMove)
      cleanups.push(() => window.removeEventListener('pointermove', onMove))
    }

    function readHand(now: number) {
      if (!tracker) return
      const { hand, fresh } = tracker.poll(now)
      if (previewRef.current) drawPreview(previewRef.current, tracker.video, hand)
      if (!hand) {
        handSeen = false
        return
      }
      const p = palmCenter(hand)
      handSmooth = handSmooth
        ? {
            x: handSmooth.x + 0.5 * (p.x - handSmooth.x),
            y: handSmooth.y + 0.5 * (p.y - handSmooth.y),
          }
        : p
      const { ux, uy } = handCursor(handSmooth)
      cursor.x = ux * CURSOR_REACH
      cursor.y = uy * CURSOR_REACH
      handSeen = true
      if (current === 'playing' && fresh) {
        const data: Record<string, number> = {}
        hand.forEach((q, i) => {
          data[`x${i}`] = Math.round(q.x * 1e4) / 1e4
          data[`y${i}`] = Math.round(q.y * 1e4) / 1e4
        })
        rec.record('hand', data)
      }
    }

    // ---- start ----
    ;(async () => {
      try {
        if (player === 'hand') {
          tracker = await startHandTracker((s) => !cancelled && setStatus(s))
          if (cancelled) return tracker.stop()
          cleanups.push(() => tracker?.stop())
        }
        const challenge = await api.newChallenge('zone', session)
        if (cancelled) return
        const path = zonePath(challenge.seed)
        const dir = path.dir
        zone = zoneAt(path, -INTRO_MS)
        go('intro')

        function finish() {
          go('scoring')
          tracker?.stop()
          const events = rec.events()
          const done = () => {
            if (cancelled) return
            go('done')
            cb.current.onFinished?.()
          }
          if (session) {
            // app flow: the answer is only {ok: true} — nothing to show, nothing to learn
            api
              .verifySession(challenge.id, events, session)
              .then(done)
              .catch((e) => fail(String(e)))
          } else {
            api
              .verify(challenge.id, events)
              .then((v) => {
                if (cancelled) return
                if (!quiet) {
                  setVerdict(v)
                  // demo page only (never in the app flow): keep the raw game for "Save recording"
                  setDraft({
                    kind: 'zone',
                    seed: challenge.seed,
                    challenge_id: challenge.id,
                    player,
                    verdict: v.verdict,
                    human_score: v.human_score,
                    signals: v.signals,
                    events,
                  })
                }
                done()
              })
              .catch((e) => fail(String(e)))
          }
        }

        function step() {
          const v = 1 / Math.max(Math.abs(dir[0]), Math.abs(dir[1])) // dots per tick (see above)
          zoff[0] += dir[0] * v
          zoff[1] += dir[1] * v
          boff[0] -= dir[0] * v
          boff[1] -= dir[1] * v
          flip(bgTex)
          flip(fgTex)

          let t: number // zone time, ms (negative during the intro)
          if (current === 'intro') {
            introTick = handSeen ? introTick + 1 : 0 // the intro waits for the hand
            t = introTick * TICK_MS - INTRO_MS
            if (t >= 0) {
              go('playing')
              rec = createRecorder()
              if (tracker) rec.record('env', environmentFlags(tracker.cameraLabel), 0)
              playTick = 0
            }
          }
          if (current === 'playing') {
            playTick++
            t = playTick * TICK_MS
          } else {
            t = introTick * TICK_MS - INTRO_MS
          }
          zone = zoneAt(path, t)
          if (bot) [cursor.x, cursor.y] = bot(path, t, TICK_MS / 1000)
          stepBall(ball, cursor.x, cursor.y)

          if (current === 'playing') {
            const inside = Math.hypot(ball.x - zone[0], ball.y - zone[1]) < INSIDE_R
            rec.record(
              'frame',
              {
                ux: r3(cursor.x),
                uy: r3(cursor.y),
                bx: r3(ball.x),
                by: r3(ball.y),
                in: inside ? 1 : 0,
              },
              t,
            )
            if (t >= PLAY_MS) finish()
          }
        }

        let last = performance.now()
        let acc = 0
        const frame = (now: number) => {
          if (cancelled) return
          readHand(now)
          acc += Math.min(250, now - last)
          last = now
          while (acc >= TICK_MS && (current === 'intro' || current === 'playing')) {
            step()
            acc -= TICK_MS
          }
          render()
          if (current === 'intro' || current === 'playing') raf = requestAnimationFrame(frame)
        }
        raf = requestAnimationFrame(frame)
      } catch (e) {
        fail(String((e as Error)?.message ?? e))
      }
    })()

    function render() {
      const zr = (ZONE_R * R) / GRAIN
      const R2 = zr * zr
      const cx = PX(zone[0]) / GRAIN
      const cy = PX(zone[1]) / GRAIN
      const zx = Math.floor(zoff[0])
      const zy = Math.floor(zoff[1])
      const bx = Math.floor(boff[0])
      const by = Math.floor(boff[1])
      let i = 0
      for (let y = 0; y < G; y++) {
        const dy = y - cy
        const rowF = wrap(y - zy, G) * G
        const rowB = wrap(y - by, G) * G
        for (let x = 0; x < G; x++, i++) {
          const dx = x - cx
          const on =
            dx * dx + dy * dy < R2 ? fgTex[rowF + wrap(x - zx, G)] : bgTex[rowB + wrap(x - bx, G)]
          px[i] = on ? cLight : cDark
        }
      }
      octx.putImageData(img, 0, 0)

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, size, size)
      ctx.save()
      ctx.beginPath()
      ctx.arc(C, C, R, 0, Math.PI * 2)
      ctx.clip()
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(off, 0, 0, G * GRAIN, G * GRAIN)
      const vg = ctx.createRadialGradient(C, C, R * 0.6, C, C, R)
      vg.addColorStop(0, 'rgba(0,0,0,0)')
      vg.addColorStop(1, 'rgba(0,0,0,0.55)')
      ctx.fillStyle = vg
      ctx.fillRect(0, 0, size, size)
      // zone outline: fades during the intro, back in green at the end
      let o = 0
      if (current === 'intro') o = Math.max(0, 1 - (introTick * TICK_MS) / (INTRO_MS * 0.85))
      if (current === 'scoring' || current === 'done') o = 1
      if (o > 0) {
        ctx.beginPath()
        ctx.arc(PX(zone[0]), PX(zone[1]), ZONE_R * R, 0, Math.PI * 2)
        ctx.setLineDash([6, 6])
        ctx.lineWidth = 2.5
        ctx.strokeStyle =
          current === 'intro' ? `rgba(255,255,255,${o * 0.9})` : 'rgba(52,199,89,0.95)'
        ctx.stroke()
        ctx.setLineDash([])
      }
      ctx.restore()

      if (current !== 'intro') {
        const p = current === 'playing' ? (playTick * TICK_MS) / PLAY_MS : 1
        ctx.beginPath()
        ctx.arc(C, C, R + 4, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2)
        ctx.strokeStyle = '#0a84ff'
        ctx.lineWidth = 3
        ctx.stroke()
      }
      if (current === 'intro' || current === 'playing') {
        ctx.save()
        ctx.shadowColor = 'rgba(255,255,255,0.45)'
        ctx.shadowBlur = 12
        ctx.beginPath()
        ctx.arc(PX(ball.x), PX(ball.y), BALL_R * R, 0, Math.PI * 2)
        ctx.fillStyle = '#f5f5f7'
        ctx.fill()
        ctx.restore()
        if (!handSeen) {
          ctx.fillStyle = '#f5f5f7'
          ctx.font = '600 56px -apple-system, system-ui, sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText('✋', C, C - R * 0.55)
        }
      }
    }

    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      cleanups.forEach((fn) => fn())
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
      <canvas ref={canvasRef} className="touch-none" />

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
          <p className="max-w-xs text-sm opacity-70">
            {phase === 'error'
              ? `Error: ${error}`
              : phase === 'loading'
                ? status || 'Starting…'
                : phase === 'scoring'
                  ? 'Scoring…'
                  : phase === 'playing'
                    ? 'Keep the ball in the sliding patch.'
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
