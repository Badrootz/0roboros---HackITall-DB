// Webcam face + hand-gesture tracking (MediaPipe), fully on device — video never leaves the browser.
// Used by the light check: we only read the average skin colour of three small face patches and
// the name of the gesture shown.
import {
  FaceLandmarker,
  FilesetResolver,
  GestureRecognizer,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision'

const WASM = '/mediapipe/wasm'
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
const GESTURE_MODEL =
  'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task'

export type Face = NormalizedLandmark[]

export type Gesture = { name: string; score: number } | null

export type FaceTracker = {
  video: HTMLVideoElement
  /** Run detection on a new camera frame: the face (or null), the gesture shown, whether it's new. */
  poll(nowMs: number): { face: Face | null; gesture: Gesture; fresh: boolean }
  cameraLabel: string
  stop(): void
}

let model: Promise<FaceLandmarker> | null = null
export function preloadFaceModel(): Promise<FaceLandmarker> {
  model ??= (async () => {
    const vision = await FilesetResolver.forVisionTasks(WASM)
    const make = (delegate: 'GPU' | 'CPU') =>
      FaceLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL, delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
      })
    return make('GPU').catch(() => make('CPU'))
  })()
  model.catch(() => (model = null))
  return model
}

let gestureModel: Promise<GestureRecognizer> | null = null
export function preloadGestureModel(): Promise<GestureRecognizer> {
  gestureModel ??= (async () => {
    const vision = await FilesetResolver.forVisionTasks(WASM)
    const make = (delegate: 'GPU' | 'CPU') =>
      GestureRecognizer.createFromOptions(vision, {
        baseOptions: { modelAssetPath: GESTURE_MODEL, delegate },
        runningMode: 'VIDEO',
        numHands: 1,
      })
    return make('GPU').catch(() => make('CPU'))
  })()
  gestureModel.catch(() => (gestureModel = null))
  return gestureModel
}

export async function startFaceTracker(onStatus: (s: string) => void = () => {}) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw new Error('Camera needs HTTPS (or localhost). On a phone use `make tunnel`.')
  const landmarker = preloadFaceModel()
  const recognizer = preloadGestureModel()
  onStatus('Starting camera… (allow camera access)')
  const stream = await navigator.mediaDevices
    .getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    })
    .catch((e) => {
      throw new Error(
        e?.name === 'NotAllowedError'
          ? 'Camera access denied — the camera is the only way through this check.'
          : `Could not start the camera (${e?.name ?? e}).`,
      )
    })
  // automatic white balance / exposure fight the signal: lock them where the camera allows it
  try {
    // not in the TS DOM types yet (Image Capture spec), Chrome/Android support them
    const lock = { advanced: [{ whiteBalanceMode: 'manual' }, { exposureMode: 'manual' }] }
    await stream.getVideoTracks()[0].applyConstraints(lock as unknown as MediaTrackConstraints)
  } catch {
    /* not supported — the scorer removes slow drift anyway */
  }
  const video = document.createElement('video')
  video.srcObject = stream
  video.muted = true
  video.playsInline = true
  await video.play()

  onStatus('Loading face + gesture tracking…')
  let lm: FaceLandmarker
  let gr: GestureRecognizer
  try {
    ;[lm, gr] = await Promise.all([landmarker, recognizer])
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop())
    throw new Error(`Could not load the tracking models (needs internet). (${e})`)
  }

  let lastVideoTime = -1
  let face: Face | null = null
  let gesture: Gesture = null
  let stopped = false
  return {
    video,
    cameraLabel: stream.getVideoTracks()[0]?.label ?? '',
    poll(nowMs: number) {
      if (stopped || video.currentTime === lastVideoTime) return { face, gesture, fresh: false }
      lastVideoTime = video.currentTime
      face = lm.detectForVideo(video, nowMs).faceLandmarks[0] ?? null
      const top = gr.recognizeForVideo(video, nowMs).gestures[0]?.[0]
      gesture = top ? { name: top.categoryName, score: top.score } : null
      return { face, gesture, fresh: true }
    },
    stop() {
      if (stopped) return
      stopped = true
      stream.getTracks().forEach((t) => t.stop())
    },
  } satisfies FaceTracker
}

const SKIN = [151, 50, 280] // forehead, left cheek, right cheek (Face Mesh indices)

/** Mean RGB of the forehead + cheek patches in the current frame (or null). */
export function skinColor(
  video: HTMLVideoElement,
  face: Face,
  sampler: CanvasRenderingContext2D,
): [number, number, number] | null {
  const { width: W, height: H } = sampler.canvas
  sampler.drawImage(video, 0, 0, W, H)
  const data = sampler.getImageData(0, 0, W, H).data
  const half = Math.max(2, Math.round(Math.abs(face[454].x - face[234].x) * W * 0.07))
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  for (const idx of SKIN) {
    const cx = Math.round(face[idx].x * W)
    const cy = Math.round(face[idx].y * H)
    for (let y = cy - half; y <= cy + half; y++)
      for (let x = cx - half; x <= cx + half; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue
        const i = (y * W + x) * 4
        r += data[i]
        g += data[i + 1]
        b += data[i + 2]
        n++
      }
  }
  return n ? [r / n, g / n, b / n] : null
}

/** Small mirrored preview with the three skin patches marked. */
export function drawFacePreview(c: HTMLCanvasElement, video: HTMLVideoElement, face: Face | null) {
  const ctx = c.getContext('2d')
  if (!ctx || !video.videoWidth) return
  const fit = Math.round((c.width * video.videoHeight) / video.videoWidth)
  if (c.height !== fit) c.height = fit
  const { width: w, height: h } = c
  ctx.save()
  ctx.translate(w, 0)
  ctx.scale(-1, 1)
  ctx.drawImage(video, 0, 0, w, h)
  if (face) {
    const half = Math.abs(face[454].x - face[234].x) * w * 0.07
    ctx.strokeStyle = '#fde047'
    ctx.lineWidth = 2
    for (const i of SKIN)
      ctx.strokeRect(face[i].x * w - half, face[i].y * h - half, half * 2, half * 2)
  }
  ctx.restore()
}
