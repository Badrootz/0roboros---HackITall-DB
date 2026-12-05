// Background GPS → daily routine summary, computed ON THE PHONE. Coordinates never leave the device:
// only the numbers in LocationDaySummary are sent (docs/API.md → POST /api/signals/location).
//
// Must be imported from index.ts before the app registers, so the task exists when Android wakes
// the JS runtime in the background.
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Location from 'expo-location'
import * as TaskManager from 'expo-task-manager'
import { PermissionsAndroid, Platform } from 'react-native'
import Native from '../modules/oroboros-ble'
import { api, type LocationDaySummary } from './api'
import { loadDevice } from './device'

export const LOCATION_TASK = 'oroboros-location'
const INTERVAL_MIN = Number(process.env.EXPO_PUBLIC_LOCATION_INTERVAL_MIN ?? 15) || 15
const PLACE_RADIUS_M = 150 // samples closer than this are "the same place"
const MOVING_SPEED = 0.6 // m/s — slower than this counts as staying put
const MAX_GAP_MS = 45 * 60_000 // don't count time across long gaps (phone off, no fix)
const HISTORY_DAYS = 7

type Point = { lat: number; lon: number }
type Sample = Point & { t: number; mocked: boolean }
type Place = Point & { n: number; night: number }
type DayState = {
  day: string
  samples: number
  mocked: number
  movingMs: number
  last?: Sample
  places: Place[]
  steps?: number // steps today (hardware step counter), sent as `steps`
  counter?: number // last raw step-counter value (steps since reboot)
}
type History = { home?: Point; days: { day: string; places: Point[] }[] }

const DAY_KEY = 'oroboros.loc.day'
const HISTORY_KEY = 'oroboros.loc.history'
// Dev builds only: every raw fix, to check accuracy on a map. Stays on the phone, never sent; release builds
// don't keep it. Read it with: adb exec-out run-as com.team0roboros.app cat databases/RKStorage
const DEBUG_POINTS_KEY = 'oroboros.loc.debugPoints'
const DEBUG_POINTS_MAX = 5000

// ---- geometry -----------------------------------------------------------------
function distanceM(a: Point, b: Point) {
  const R = 6371e3
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
const near = (a: Point, b: Point) => distanceM(a, b) < PLACE_RADIUS_M
const localDay = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const isNight = (t: number) => new Date(t).getHours() < 6

// ---- state on the phone -------------------------------------------------------
async function read<T>(key: string, fallback: T): Promise<T> {
  const raw = await AsyncStorage.getItem(key)
  return raw ? (JSON.parse(raw) as T) : fallback
}
const write = (key: string, v: unknown) => AsyncStorage.setItem(key, JSON.stringify(v))
const emptyDay = (day: string): DayState => ({ day, samples: 0, mocked: 0, movingMs: 0, places: [] })
const frequentPlaces = (d: DayState) => d.places.filter((p) => p.n >= 2)

function addSample(d: DayState, s: Sample) {
  d.samples++
  if (s.mocked) d.mocked++
  let moving = false
  if (d.last && s.t > d.last.t) {
    const dt = s.t - d.last.t
    if (dt < MAX_GAP_MS && distanceM(d.last, s) / (dt / 1000) > MOVING_SPEED) {
      d.movingMs += dt
      moving = true
    }
  }
  if (!moving) {
    const p = d.places.find((q) => near(q, s))
    if (p) {
      p.lat += (s.lat - p.lat) / (p.n + 1)
      p.lon += (s.lon - p.lon) / (p.n + 1)
      p.n++
      if (isNight(s.t)) p.night++
    } else d.places.push({ lat: s.lat, lon: s.lon, n: 1, night: isNight(s.t) ? 1 : 0 })
  }
  d.last = s
}

/** Close a finished day: remember its places (on the phone) and where the nights are spent. */
function archiveDay(h: History, d: DayState) {
  const places = frequentPlaces(d)
  if (places.length) h.days = [...h.days.filter((x) => x.day !== d.day), { day: d.day, places }].slice(-HISTORY_DAYS)
  const nightSpot = [...d.places].sort((a, b) => b.night - a.night)[0]
  if (nightSpot?.night) h.home = { lat: nightSpot.lat, lon: nightSpot.lon }
}

export function summarize(d: DayState, h: History): LocationDaySummary {
  const today = frequentPlaces(d)
  const past = h.days.filter((x) => x.day !== d.day).flatMap((x) => x.places)
  const regularity = today.length && past.length ? today.filter((p) => past.some((q) => near(p, q))).length / today.length : 0
  const nightSpots = d.places.filter((p) => p.night > 0)
  return {
    day: d.day,
    samples: d.samples,
    places: today.length,
    regularity: Math.round(regularity * 100) / 100,
    moving_minutes: Math.round(d.movingMs / 60_000),
    night_home: nightSpots.length > 0 && (!h.home || nightSpots.some((p) => near(p, h.home!))),
    mocked_samples: d.mocked,
    steps: d.steps ?? null, // null = not measured (no sensor / permission, or no reading yet today)
  }
}

/** Feed new fixes into today's summary, roll over at midnight, send what changed. */
export async function ingest(locations: Location.LocationObject[]) {
  if (__DEV__) console.log(`[gps] ${locations.length} new fix(es)`)
  let day = await read<DayState>(DAY_KEY, emptyDay(localDay(Date.now())))
  const history = await read<History>(HISTORY_KEY, { days: [] })
  const toSend: LocationDaySummary[] = []

  const sorted = [...locations].sort((a, b) => a.timestamp - b.timestamp)
  for (const l of sorted) {
    const s: Sample = { t: l.timestamp, lat: l.coords.latitude, lon: l.coords.longitude, mocked: !!l.mocked }
    const d = localDay(s.t)
    if (d !== day.day) {
      archiveDay(history, day)
      if (day.samples) toSend.push(summarize(day, history)) // final version of yesterday
      day = { ...emptyDay(d), counter: day.counter } // keep the step baseline across midnight
    }
    addSample(day, s)
  }
  await addSteps(day)
  toSend.push(summarize(day, history)) // today so far (backend keeps the latest per day)
  if (__DEV__) await keepDebugPoints(sorted, day.steps)

  await write(DAY_KEY, day)
  await write(HISTORY_KEY, history)

  const device = await loadDevice()
  if (!device) {
    if (__DEV__) console.warn("[gps] no device registered, not sending")
    return toSend
  }
  for (const s of toSend)
    await api
      .sendLocation(s, device.device_token)
      .then(() => debugLastSend(`sent ${s.day}: ${s.samples} fixes, ${s.steps ?? '?'} steps`))
      .catch((e) => debugLastSend(`send failed: ${e instanceof Error ? e.message : e}`))
  return toSend
}

/** Steps since the last reading go to today. The counter restarts at 0 after a reboot. */
async function addSteps(day: DayState) {
  const c = await stepCounter()
  if (c == null) return
  if (day.counter != null) day.steps = (day.steps ?? 0) + (c >= day.counter ? c - day.counter : c)
  else day.steps ??= 0 // first reading today: only a baseline
  day.counter = c
}

/** Dev only: log + remember the last send (the background task's logs don't always reach Metro). */
async function debugLastSend(text: string) {
  if (!__DEV__) return
  console.log(`[gps] ${text}`)
  await write('oroboros.loc.debugLastSend', { at: new Date().toISOString(), text })
}

async function keepDebugPoints(locations: Location.LocationObject[], steps?: number) {
  const pts = await read<unknown[]>(DEBUG_POINTS_KEY, [])
  for (const l of locations)
    pts.push({
      t: l.timestamp,
      lat: l.coords.latitude,
      lon: l.coords.longitude,
      acc: l.coords.accuracy,
      speed: l.coords.speed,
      mocked: !!l.mocked,
      steps, // steps today when this batch came in
    })
  await write(DEBUG_POINTS_KEY, pts.slice(-DEBUG_POINTS_MAX))
}

/** Raw hardware step counter (steps since reboot), or null without sensor / permission / native module. */
export async function stepCounter(): Promise<number | null> {
  if (Platform.OS !== 'android' || !Native?.stepCounter) return null
  const ok = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACTIVITY_RECOGNITION).catch(() => false)
  return ok ? Native.stepCounter().catch(() => null) : null
}

/** Ask for "Physical activity" (Android 10+). Optional: the routine works without steps. */
export async function requestStepPermission() {
  if (Platform.OS !== 'android' || !Native?.stepCounter) return false
  const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACTIVITY_RECOGNITION).catch(() => 'denied')
  return r === PermissionsAndroid.RESULTS.GRANTED
}

/** Steps today, read now (also between fixes) — for the home screen. */
export async function todaySteps() {
  const day = await read<DayState>(DAY_KEY, emptyDay(localDay(Date.now())))
  if (day.day !== localDay(Date.now())) return null
  await addSteps(day) // on a copy only: the background task owns DAY_KEY (writing here could drop its fixes)
  return day.steps ?? null
}

/** Today's summary as it would be sent — for the home screen. */
export async function todaySummary() {
  const day = await read<DayState>(DAY_KEY, emptyDay(localDay(Date.now())))
  return summarize(day, await read<History>(HISTORY_KEY, { days: [] }))
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return
  await ingest(data.locations)
})

/** Ask for "allow all the time". Android asks for foreground first, then sends the user to settings. */
export async function requestLocationPermissions() {
  const fg = await Location.requestForegroundPermissionsAsync()
  if (fg.status !== 'granted') return 'denied' as const
  const bg = await Location.requestBackgroundPermissionsAsync()
  return bg.status === 'granted' ? ('always' as const) : ('foreground' as const)
}

export async function startTracking() {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) return
  const every = INTERVAL_MIN * 60_000
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.Balanced,
    timeInterval: every,
    distanceInterval: 0,
    deferredUpdatesInterval: every,
    pausesUpdatesAutomatically: false,
    foregroundService: {
      notificationTitle: '0roboros',
      notificationBody: 'Learning your daily routine. Your locations never leave this phone.',
    },
  })
}

export const isTracking = () => Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)
