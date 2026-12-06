import { useEffect, useRef, useState } from 'react'
import { drawPreview, handCursor, palmCenter, startHandTracker, type HandTracker } from '../../lib/hand'

// "Find the zone" (prototype, demo page only — not in the challenge rotation, not scored by the server yet).
// A round patch of fine noise slides against the rest; keep the ball (your palm) inside it.
// Any single frame is the same random dots everywhere, so a model that looks at one screenshot has
// nothing to go on — only motion shows the zone. The background slides too (opposite way, same speed),
// so subtracting two frames shows nothing either, and dots live only ~0.3 s.
// A dedicated optical-flow attacker can still find it: that's the accepted trade-off for a human-friendly look.

export type NoisePlayer = 'hand' | 'pointer'
type Phase = 'loading' | 'intro' | 'playing' | 'done' | 'error'

// ---- tunables ---------------------------------------------------------------------------------------------
const GRAIN = Math.max(1, Number(new URLSearchParams(location.search).get('grain')) || 1) // dot size, CSS px
const PLAY_MS = 12000
const INTRO_MS = 3000 // zone outlined, fading out (starts once the hand is seen)
const PASS_RATIO = 0.6
const ZONE_F = 0.28 // zone radius / arena radius
const BALL_F = 0.055
const PATH_SPEED = 1 // zone wander speed (tuned up from 0.45 / 0.6 / 0.85 by playing with the hand; mouse prototype: 0.7)
// Noise speed: at least one whole dot per frame along the main axis (= 60-85 dots/s, depending on the
// direction). Slower, some frames would shift nothing and subtracting two of them would show a faint ring
// at the zone's edge (measured: 9.8% vs 6.4% changed); this way every frame changes ~50% everywhere.
const LIFETIME_FLIP = 0.06 // share of dots redrawn per tick (~0.3 s average life)
const SPRING = 60 // a little inertia: critically damped, ~0.1 s lag, no overshoot
const DAMP = 15.5
const TICK = 1000 / 60
const DARK = [28, 30, 44]
const LIGHT = [92, 116, 196]

const wrap = (v: number, m: number) => ((v % m) + m) % m

export default function Noise({ player, onExit }: { player: NoisePlayer; onExit?: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const previewRef = useRef<HTMLCanvasElement>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [status, setStatus] = useState('')
  const [result, setResult] = useState<{ pct: number; lag: number } | null>(null)
  const [error, setError] = useState('')
  const [run, setRun] = useState(0)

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

    // ---- noise buffers ----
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

    // ---- game state ----
    const a = Math.random() * Math.PI * 2
    const dir = [Math.cos(a), Math.sin(a)]
    const zoff = [0, 0]
    const boff = [0, 0]
    const f = () => (0.35 + Math.random() * 0.6) * PATH_SPEED
    const ph = () => Math.random() * Math.PI * 2
    const path = [f(), f() * 1.7, f(), f() * 1.7, ph(), ph(), ph(), ph()]
    const zone = { x: C, y: C }
    const ball = { x: C, y: C, vx: 0, vy: 0 }
    const target = { x: C, y: C }
    let tick = 0
    let current: Phase = 'loading'
    let phaseTick = 0
    let inside = 0
    let total = 0
    const log: number[][] = []
    let handSeen = false
    let handSmooth: { x: number; y: number } | null = null

    const go = (p: Phase) => {
      current = p
      phaseTick = 0
      if (!cancelled) setPhase(p)
    }

    if (player === 'pointer') {
      const onMove = (e: PointerEvent) => {
        const r = canvas.getBoundingClientRect()
        target.x = e.clientX - r.left
        target.y = e.clientY - r.top
        handSeen = true
      }
      window.addEventListener('pointermove', onMove)
      cleanups.push(() => window.removeEventListener('pointermove', onMove))
    }

    function readHand(now: number) {
      if (!tracker) return
      const { hand } = tracker.poll(now)
      if (previewRef.current) drawPreview(previewRef.current, tracker.video, hand)
      if (!hand) {
        handSeen = false
        return
      }
      const p = palmCenter(hand)
      handSmooth = handSmooth ? { x: handSmooth.x + 0.5 * (p.x - handSmooth.x), y: handSmooth.y + 0.5 * (p.y - handSmooth.y) } : p
      const { ux, uy } = handCursor(handSmooth)
      target.x = C + ux * R * 0.92
      target.y = C + uy * R * 0.92
      handSeen = true
    }

    function step() {
      tick++
      phaseTick++
      const v = 1 / Math.max(Math.abs(dir[0]), Math.abs(dir[1])) // dots per tick (see above)
      zoff[0] += dir[0] * v
      zoff[1] += dir[1] * v
      boff[0] -= dir[0] * v
      boff[1] -= dir[1] * v
      flip(bgTex)
      flip(fgTex)

      const t = tick / 60
      const A = R - ZONE_F * R - 6
      let x = A * (0.6 * Math.sin(path[0] * t + path[4]) + 0.4 * Math.sin(path[1] * t + path[5]))
      let y = A * (0.6 * Math.sin(path[2] * t + path[6]) + 0.4 * Math.sin(path[3] * t + path[7]))
      const d = Math.hypot(x, y)
      if (d > A) {
        x *= A / d
        y *= A / d
      }
      zone.x = C + x
      zone.y = C + y

      const dt = 1 / 60
      ball.vx += (SPRING * (target.x - ball.x) - DAMP * ball.vx) * dt
      ball.vy += (SPRING * (target.y - ball.y) - DAMP * ball.vy) * dt
      ball.x += ball.vx * dt
      ball.y += ball.vy * dt
      const br = Math.hypot(ball.x - C, ball.y - C)
      const bmax = R - BALL_F * R
      if (br > bmax) {
        ball.x = C + ((ball.x - C) * bmax) / br
        ball.y = C + ((ball.y - C) * bmax) / br
      }

      if (current === 'intro') {
        if (!handSeen) phaseTick = 0 // the intro waits for the hand
        if (phaseTick * TICK >= INTRO_MS) go('playing')
      } else if (current === 'playing') {
        if (Math.hypot(ball.x - zone.x, ball.y - zone.y) < ZONE_F * R - BALL_F * R * 0.5) inside++
        total++
        log.push([zone.x, zone.y, target.x, target.y])
        if (phaseTick * TICK >= PLAY_MS) {
          tracker?.stop()
          setResult({ pct: Math.round((100 * inside) / Math.max(1, total)), lag: lagMs(log) })
          go('done')
        }
      }
    }

    function render() {
      const zr = (ZONE_F * R) / GRAIN
      const R2 = zr * zr
      const cx = zone.x / GRAIN
      const cy = zone.y / GRAIN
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
          const on = dx * dx + dy * dy < R2 ? fgTex[rowF + wrap(x - zx, G)] : bgTex[rowB + wrap(x - bx, G)]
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
      if (current === 'intro') o = Math.max(0, 1 - (phaseTick * TICK) / (INTRO_MS * 0.85))
      if (current === 'done') o = 1
      if (o > 0) {
        ctx.beginPath()
        ctx.arc(zone.x, zone.y, ZONE_F * R, 0, Math.PI * 2)
        ctx.setLineDash([6, 6])
        ctx.lineWidth = 2.5
        ctx.strokeStyle = current === 'done' ? 'rgba(52,199,89,0.95)' : `rgba(255,255,255,${o * 0.9})`
        ctx.stroke()
        ctx.setLineDash([])
      }
      ctx.restore()

      if (current === 'playing' || current === 'done') {
        const p = current === 'done' ? 1 : (phaseTick * TICK) / PLAY_MS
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
        ctx.arc(ball.x, ball.y, BALL_F * R, 0, Math.PI * 2)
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

    // ---- start ----
    ;(async () => {
      try {
        if (player === 'hand') {
          tracker = await startHandTracker((s) => !cancelled && setStatus(s))
          if (cancelled) return tracker.stop()
          cleanups.push(() => tracker?.stop())
        }
        go('intro')
        let last = performance.now()
        let acc = 0
        const frame = (now: number) => {
          if (cancelled) return
          readHand(now)
          acc += Math.min(250, now - last)
          last = now
          while (acc >= TICK) {
            step()
            acc -= TICK
          }
          render()
          if (current !== 'done') raf = requestAnimationFrame(frame)
        }
        raf = requestAnimationFrame(frame)
      } catch (e) {
        if (!cancelled) {
          setError(String((e as Error)?.message ?? e))
          setPhase('error')
        }
      }
    })()

    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      cleanups.forEach((fn) => fn())
    }
  }, [player, run])

  const pass = result ? result.pct >= PASS_RATIO * 100 : false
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
                : phase === 'intro'
                  ? 'Follow the outlined patch with your palm — the outline fades, the motion stays.'
                  : 'Keep the ball in the sliding patch.'}
          </p>
        </div>
      )}

      {result && (
        <p className="text-center text-sm">
          <span className={`font-semibold ${pass ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
            {pass ? '✓ Passed' : '✗ Not quite'}
          </span>{' '}
          — {result.pct}% of the time in the zone (need {PASS_RATIO * 100}%) · reaction ≈ {result.lag} ms
          <br />
          <span className="text-xs opacity-60">Prototype: scored on this page only. Green = where the zone really is.</span>
        </p>
      )}

      {(phase === 'done' || phase === 'error') && (
        <div className="flex gap-3">
          <button
            onClick={() => {
              setResult(null)
              setPhase('loading')
              setRun((r) => r + 1)
            }}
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

/** How far the hand trails the zone, in ms (cross-correlation of velocities; humans ~100-300 ms). */
function lagMs(log: number[][]) {
  const v = (i: number, j: number) => log[i][j] - log[i - 3][j]
  let best = 0
  let bestC = -Infinity
  for (let L = 0; L <= 45; L++) {
    let c = 0
    for (let i = 3; i + L < log.length; i++) c += v(i, 0) * v(i + L, 2) + v(i, 1) * v(i + L, 3)
    if (c > bestC) {
      bestC = c
      best = L
    }
  }
  return Math.round(best * TICK)
}
