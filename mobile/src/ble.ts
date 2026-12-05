// "People met" signal, StreetPass-style. The native foreground service (modules/oroboros-ble, BleService)
// advertises a rotating id, scans for other 0roboros phones and sends contacts to the backend itself —
// with the app open or closed. This file only starts/stops it and polls its status for the Home screen.
// Contract: docs/API.md → /api/signals/rotating-id and /api/signals/ble (sent by the service).
import { PermissionsAndroid, Platform } from 'react-native'
import Ble, { type NativeBleStatus } from '../modules/oroboros-ble'
import { API_URL, MOCK } from './config'
import { loadDevice } from './device'

const ROTATE_MIN = Number(process.env.EXPO_PUBLIC_BLE_ROTATE_MIN ?? 15) || 15
const POLL_MS = 5_000

export type BleState = NativeBleStatus & { background: boolean } // background = not killed by battery saver

let state: BleState = {
  running: false,
  myId: null,
  nearby: 0,
  metToday: 0,
  pending: 0,
  lastSentAt: 0,
  error: null,
  background: false,
}
let appError: string | null = null // problems on the JS side (permissions, not registered)
const listeners = new Set<(s: BleState) => void>()
let poll: ReturnType<typeof setInterval> | null = null

function refresh() {
  if (Ble) {
    const s = Ble.status()
    state = { ...s, error: appError ?? s.error, background: Ble.ignoresBatteryOptimizations() }
  } else state = { ...state, error: appError }
  listeners.forEach((l) => l(state))
}

export function subscribe(listener: (s: BleState) => void) {
  listeners.add(listener)
  refresh()
  poll ??= setInterval(refresh, POLL_MS)
  return () => {
    listeners.delete(listener)
    if (!listeners.size && poll) {
      clearInterval(poll)
      poll = null
    }
  }
}

export const bleSupported = () => Platform.OS === 'android' && Ble != null

async function requestPermissions() {
  const P = PermissionsAndroid.PERMISSIONS
  const needed = [P.BLUETOOTH_SCAN, P.BLUETOOTH_ADVERTISE, P.BLUETOOTH_CONNECT].filter(Boolean)
  // Notification: shows "0roboros active" while the service runs. Not required (the service runs anyway).
  const optional = Platform.OS === 'android' && Platform.Version >= 33 ? [P.POST_NOTIFICATIONS] : []
  const res = await PermissionsAndroid.requestMultiple([...needed, ...optional])
  return needed.every((p) => res[p] === PermissionsAndroid.RESULTS.GRANTED)
}

function fail(message: string) {
  appError = message
  refresh()
}

/** Start (or restart with the current token) the background service. Safe to call on every app start. */
export async function startBle() {
  if (!Ble) return fail('Bluetooth module missing — rebuild the app (npx expo run:android).')
  if (MOCK) return fail('Bluetooth is off in mock mode (no backend to send contacts to).')
  if (!(await requestPermissions())) return fail('Bluetooth permission denied.')
  if (!Ble.isAvailable()) return fail('Turn Bluetooth on.')
  const device = await loadDevice()
  if (!device) return fail('This phone is not registered yet.')
  try {
    Ble.start(API_URL, device.device_token, ROTATE_MIN)
    appError = null
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
  setTimeout(refresh, 1_500) // the service needs a moment to put the first id on air
}

export function stopBle() {
  Ble?.stop()
  appError = null
  setTimeout(refresh, 500)
}

/** Opens the system dialog "let 0roboros run in the background" (battery optimisation). */
export function allowBackground() {
  Ble?.openBatterySettings()
}
