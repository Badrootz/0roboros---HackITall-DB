// JS face of the Kotlin module (android/src/main/java/com/team0roboros/ble/OroborosBleModule.kt).
// Optional: the app still runs (without Bluetooth) on a build made before this module existed.
import { requireOptionalNativeModule } from 'expo'

export type ContactEvent = { peerId: string; rssi: number; seenAt: number }
type Subscription = { remove(): void }

export type OroborosBleNative = {
  isAvailable(): boolean
  newRotatingId(): string // 16 hex chars (8 random bytes)
  startAdvertising(idHex: string): Promise<void>
  stopAdvertising(): void
  startScanning(): void
  stopScanning(): void
  addListener(event: 'onContact', listener: (e: ContactEvent) => void): Subscription
  addListener(event: 'onError', listener: (e: { message: string }) => void): Subscription
}

export const SERVICE_UUID = '6f726f62-6f72-6f73-2d62-6c652d763031'

export default requireOptionalNativeModule<OroborosBleNative>('OroborosBle')
