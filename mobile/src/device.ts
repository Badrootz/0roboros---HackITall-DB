// Device identity: the token lives in SecureStore (Android Keystore-backed), never in a URL.
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'
import Native from '../modules/oroboros-ble'
import { api, type DeviceCredentials } from './api'

// Fixed app salt for hardware_id (docs/API.md "Re-link after reinstall"). Changing it = every phone looks new.
const HARDWARE_SALT = '0roboros-hardware-v1'

/** hex sha256(ANDROID_ID + salt), or undefined on a build without the native module. */
function hardwareId(): string | undefined {
  try {
    return Native?.hardwareId?.(HARDWARE_SALT) ?? undefined
  } catch {
    return undefined
  }
}

const KEY = 'oroboros.device'

export async function loadDevice(): Promise<DeviceCredentials | null> {
  const raw = await SecureStore.getItemAsync(KEY)
  return raw ? (JSON.parse(raw) as DeviceCredentials) : null
}

export async function registerDevice(): Promise<DeviceCredentials> {
  const c = Platform.constants as { Model?: string; Brand?: string }
  const model = [c.Brand, c.Model].filter(Boolean).join(' ') || 'unknown'
  // Known phone (reinstall / "Forget this device") → same device_id + history, new token, relinked: true.
  // The Bluetooth service picks up the new token when Home starts it again (startBle saves it).
  const creds = await api.registerDevice({ platform: 'android', model, hardware_id: hardwareId() })
  await SecureStore.setItemAsync(KEY, JSON.stringify(creds))
  return creds
}

export async function forgetDevice() {
  await SecureStore.deleteItemAsync(KEY)
}
