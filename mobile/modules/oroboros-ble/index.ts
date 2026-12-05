// JS face of the Kotlin module (android/src/main/java/com/team0roboros/ble/). The real work happens in
// BleService, a foreground service that keeps running with the app closed (StreetPass-style).
// Optional: the app still runs (without Bluetooth) on a build made before this module existed.
import { requireOptionalNativeModule } from 'expo'

export type NativeBleStatus = {
  running: boolean
  myId: string | null // "r_<16 hex>", changes every rotateMin minutes
  nearby: number // distinct peers seen in the last 2 minutes
  metToday: number // distinct peers seen since midnight
  pending: number // contacts not sent to the backend yet
  lastSentAt: number // ms, 0 = never
  error: string | null
}

export type OroborosBleNative = {
  isAvailable(): boolean
  /** Saves the config (token encrypted with the Android Keystore) and starts / restarts the service. */
  start(apiUrl: string, token: string, rotateMin: number): void
  stop(): void
  status(): NativeBleStatus
  ignoresBatteryOptimizations(): boolean
  openBatterySettings(): void
  /** Steps since reboot from the hardware step counter; null = no sensor / no permission / no answer. */
  stepCounter(): Promise<number | null>
  /** Q18: hex sha256(ANDROID_ID + salt) — same phone after a reinstall → same device on the backend. */
  hardwareId(salt: string): string | null
}

export const SERVICE_UUID = '6f726f62-6f72-6f73-2d62-6c652d763031'

export default requireOptionalNativeModule<OroborosBleNative>('OroborosBle')
