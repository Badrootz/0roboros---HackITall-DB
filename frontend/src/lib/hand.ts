// Webcam hand tracking (MediaPipe Hand Landmarker), fully on device — video never leaves the browser.
// Only landmark coordinates are used by the game and sent as telemetry.
import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision'

const WASM = '/mediapipe/wasm' // copied from node_modules on npm install (see package.json postinstall)
const MODEL_LOCAL = '/models/hand_landmarker.task' // downloaded by `make` (see Makefile)
const MODEL_REMOTE =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

export type Hand = NormalizedLandmark[] // 21 points, x/y in 0..1 of the (unmirrored) frame

export type HandTracker = {
  video: HTMLVideoElement
  /** Run detection if the camera produced a new frame. Returns the latest hand (or null) and whether it is fresh. */
  poll(nowMs: number): { hand: Hand | null; fresh: boolean }
  cameraLabel: string
  stop(): void
}

async function modelPath() {
  try {
    const r = await fetch(MODEL_LOCAL, { method: 'HEAD' })
    if (r.ok && !r.headers.get('content-type')?.includes('text/html')) return MODEL_LOCAL
  } catch {
    /* fall through */
  }
  return MODEL_REMOTE
}

let landmarkerPromise: Promise<HandLandmarker> | null = null

/** Load the model once, in the background (no camera needed). Call early, e.g. when the page opens. */
export function preloadHandModel(): Promise<HandLandmarker> {
  landmarkerPromise ??= (async () => {
    const vision = await FilesetResolver.forVisionTasks(WASM)
    return HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: await modelPath(), delegate: 'GPU' },
      runningMode: 'VIDEO',
      numHands: 1,
      // keep following a hand that is partly out of the frame / moving fast (defaults are 0.5)
      minHandPresenceConfidence: 0.3,
      minTrackingConfidence: 0.3,
    })
  })()
  landmarkerPromise.catch(() => (landmarkerPromise = null)) // allow a retry after a failure
  return landmarkerPromise
}

export async function startHandTracker(
  onStatus: (s: string) => void = () => {},
): Promise<HandTracker> {
  if (!navigator.mediaDevices?.getUserMedia)
    throw new Error('Camera needs HTTPS (or localhost). On a phone use `make tunnel`.')
  const model = preloadHandModel() // usually already loaded by the time the user clicks

  onStatus('Starting camera… (allow camera access)')
  const stream = await navigator.mediaDevices
    .getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    })
    .catch((e) => {
      throw new Error(
        e?.name === 'NotAllowedError'
          ? 'Camera access denied — the camera is the only way through this CAPTCHA.'
          : `Could not start the camera (${e?.name ?? e}).`,
      )
    })
  const video = document.createElement('video')
  video.srcObject = stream
  video.muted = true
  video.playsInline = true
  await video.play()

  onStatus('Loading hand tracking…')
  let landmarker: HandLandmarker
  try {
    landmarker = await model
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop())
    throw new Error(
      `Could not load the hand-tracking model — re-run \`make dev\` with internet. (${e})`,
    )
  }

  let lastVideoTime = -1
  let hand: Hand | null = null
  let stopped = false
  return {
    video,
    cameraLabel: stream.getVideoTracks()[0]?.label ?? '',
    poll(nowMs) {
      if (stopped || video.currentTime === lastVideoTime) return { hand, fresh: false }
      lastVideoTime = video.currentTime
      hand = landmarker.detectForVideo(video, nowMs).landmarks[0] ?? null
      return { hand, fresh: true }
    },
    stop() {
      // the model stays loaded for the next round; only the camera is turned off
      if (stopped) return
      stopped = true
      stream.getTracks().forEach((t) => t.stop())
    },
  }
}

/** Palm center = mean of wrist + the four finger bases. Steadier than any single point. */
export function palmCenter(h: Hand): { x: number; y: number } {
  const ids = [0, 5, 9, 13, 17]
  return {
    x: ids.reduce((s, i) => s + h[i].x, 0) / ids.length,
    y: ids.reduce((s, i) => s + h[i].y, 0) / ids.length,
  }
}

export const HAND_EDGES = HandLandmarker.HAND_CONNECTIONS

/** Play zone, fixed in the middle of the camera image (0..1 frame units). The palm at the zone's edge =
 * the arena's edge, so the whole game is reachable with the hand fully inside the frame. */
export const ZONE = { cx: 0.5, cy: 0.5, range: 0.25 }

/** Palm → cursor in -1..1 (x mirrored: the camera image is not, the screen is a selfie view). */
export function handCursor(p: { x: number; y: number }) {
  const c = (v: number) => Math.max(-1, Math.min(1, v))
  return { ux: c(-(p.x - ZONE.cx) / ZONE.range), uy: c((p.y - ZONE.cy) / ZONE.range) }
}

/** Cheap environment checks — lazy attackers get caught, careful ones can spoof these. */
export function environmentFlags(cameraLabel: string) {
  const gl = document.createElement('canvas').getContext('webgl')
  const dbg = gl?.getExtension('WEBGL_debug_renderer_info')
  const renderer = (dbg && gl?.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || ''
  return {
    webdriver: navigator.webdriver === true,
    software_gpu: /swiftshader|llvmpipe|software/i.test(renderer),
    virtual_camera: /virtual|obs|manycam|snap camera|xsplit|droidcam/i.test(cameraLabel),
  }
}

/** Small mirrored camera preview with the tracked hand drawn on top (selfie view). */
export function drawPreview(c: HTMLCanvasElement, video: HTMLVideoElement, hand: Hand | null) {
  const ctx = c.getContext('2d')
  if (!ctx || !video.videoWidth) return
  // keep the camera's own shape (portrait on a phone, landscape on a laptop) instead of stretching it
  const fit = Math.round((c.width * video.videoHeight) / video.videoWidth)
  if (c.height !== fit) c.height = fit
  const { width: w, height: h } = c
  ctx.save()
  ctx.translate(w, 0)
  ctx.scale(-1, 1)
  ctx.drawImage(video, 0, 0, w, h)
  // play zone: keep the palm inside this box
  const { cx, cy, range } = ZONE
  ctx.setLineDash([5, 4])
  ctx.strokeStyle = 'rgba(255,255,255,0.8)'
  ctx.lineWidth = 1.5
  ctx.strokeRect((cx - range) * w, (cy - range) * h, 2 * range * w, 2 * range * h)
  ctx.setLineDash([])
  if (hand) {
    ctx.strokeStyle = '#34c759'
    ctx.lineWidth = 2
    for (const { start, end } of HAND_EDGES) {
      ctx.beginPath()
      ctx.moveTo(hand[start].x * w, hand[start].y * h)
      ctx.lineTo(hand[end].x * w, hand[end].y * h)
      ctx.stroke()
    }
    const p = palmCenter(hand)
    ctx.fillStyle = '#0a84ff'
    ctx.beginPath()
    ctx.arc(p.x * w, p.y * h, 5, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}
