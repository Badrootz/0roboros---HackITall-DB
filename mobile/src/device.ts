// Device identity: the token lives in SecureStore (Android Keystore-backed), never in a URL.
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'
import { api, type DeviceCredentials } from './api'

const KEY = 'oroboros.device'

export async function loadDevice(): Promise<DeviceCredentials | null> {
  const raw = await SecureStore.getItemAsync(KEY)
  return raw ? (JSON.parse(raw) as DeviceCredentials) : null
}

export async function registerDevice(): Promise<DeviceCredentials> {
  const c = Platform.constants as { Model?: string; Brand?: string }
  const model = [c.Brand, c.Model].filter(Boolean).join(' ') || 'unknown'
  const creds = await api.registerDevice({ platform: 'android', model })
  await SecureStore.setItemAsync(KEY, JSON.stringify(creds))
  return creds
}

export async function forgetDevice() {
  await SecureStore.deleteItemAsync(KEY)
}
