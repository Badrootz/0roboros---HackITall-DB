// "People met" signal: advertise a rotating random id, scan for other 0roboros phones, report contacts.
// Native part: modules/oroboros-ble (Kotlin). Contract: docs/API.md → /api/signals/rotating-id and /ble.
import { PermissionsAndroid, Platform } from 'react-native'
import Ble, { type ContactEvent } from '../modules/oroboros-ble'
import { api, type BleContact } from './api'
import { loadDevice } from './device'

const ROTATE_MS = (Number(process.env.EXPO_PUBLIC_BLE_ROTATE_MIN ?? 15) || 15) * 60_000
const FLUSH_MS = 60_000
const NEARBY_MS = 2 * 60_000 // "nearby now" = seen in the last 2 minutes

export type BleState = {
  running: boolean
  myId: string | null
  nearby: number // distinct peers seen in the last 2 minutes
  metToday: number // distinct peers seen since the app started today
  error: string | null
}

let state: BleState = { running: false, myId: null, nearby: 0, metToday: 0, error: null }
const listeners = new Set<(s: BleState) => void>()
const lastSeen = new Map<string, number>() // peerId → ms
const pending = new Map<string, BleContact>() // not yet sent to the backend
let timers: ReturnType<typeof setInterval>[] = []
let subs: { remove(): void }[] = []

function set(patch: Partial<BleState>) {
  const now = Date.now()
  const nearby = [...lastSeen.values()].filter((t) => now - t < NEARBY_MS).length
  state = { ...state, ...patch, nearby, metToday: lastSeen.size }
  listeners.forEach((l) => l(state))
}

export function subscribe(listener: (s: BleState) => void) {
  listeners.add(listener)
  listener(state)
  return () => listeners.delete(listener)
}

export const bleSupported = () => Platform.OS === 'android' && Ble != null

async function requestPermissions() {
  const P = PermissionsAndroid.PERMISSIONS
  const wanted = [P.BLUETOOTH_SCAN, P.BLUETOOTH_ADVERTISE, P.BLUETOOTH_CONNECT].filter(Boolean)
  const res = await PermissionsAndroid.requestMultiple(wanted)
  return wanted.every((p) => res[p] === PermissionsAndroid.RESULTS.GRANTED)
}

async function rotate() {
  if (!Ble) return
  const id = Ble.newRotatingId()
  await Ble.startAdvertising(id)
  set({ myId: `r_${id}` })
  const device = await loadDevice()
  if (device)
    await api
      .sendRotatingId({ rotating_id: `r_${id}`, valid_from: new Date().toISOString() }, device.device_token)
      .catch(() => {})
}

async function flush() {
  if (!pending.size) return set({})
  const device = await loadDevice()
  if (!device) return
  const contacts = [...pending.values()]
  pending.clear()
  await api.sendBle(contacts, device.device_token).catch(() => contacts.forEach((c) => pending.set(c.peer_id, c)))
  set({})
}

function onContact(e: ContactEvent) {
  lastSeen.set(e.peerId, e.seenAt)
  const prev = pending.get(e.peerId)
  // one entry per peer per flush: keep the strongest signal (closest moment)
  if (!prev || e.rssi > prev.rssi)
    pending.set(e.peerId, { peer_id: e.peerId, seen_at: new Date(e.seenAt).toISOString(), rssi: e.rssi })
  set({})
}

export async function startBle() {
  if (state.running) return
  if (!Ble) return set({ error: 'Bluetooth module missing — rebuild the app (npx expo run:android).' })
  if (!(await requestPermissions())) return set({ error: 'Bluetooth permission denied.' })
  if (!Ble.isAvailable()) return set({ error: 'Turn Bluetooth on.' })
  try {
    subs = [
      Ble.addListener('onContact', onContact),
      Ble.addListener('onError', ({ message }) => set({ error: message })),
    ]
    await rotate()
    Ble.startScanning()
    timers = [
      setInterval(() => rotate().catch((e) => set({ error: String(e?.message ?? e) })), ROTATE_MS),
      setInterval(flush, FLUSH_MS),
      setInterval(() => set({}), 10_000), // refresh the "nearby now" count
    ]
    set({ running: true, error: null })
  } catch (e) {
    stopBle()
    set({ error: e instanceof Error ? e.message : String(e) })
  }
}

export function stopBle() {
  timers.forEach(clearInterval)
  timers = []
  subs.forEach((s) => s.remove())
  subs = []
  Ble?.stopScanning()
  Ble?.stopAdvertising()
  flush().catch(() => {})
  set({ running: false, myId: null })
}
