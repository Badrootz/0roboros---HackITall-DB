// First launch: explain, ask permissions, register the device.
import { useCameraPermissions } from 'expo-camera'
import * as LocalAuthentication from 'expo-local-authentication'
import { useState } from 'react'
import { Text, View } from 'react-native'
import type { DeviceCredentials } from '../api'
import { registerDevice } from '../device'
import { requestLocationPermissions, startTracking } from '../location'
import { Button, Card, colors, ErrorText, Screen, Title } from '../ui'

const POINTS = [
  ['📷', 'Camera', 'Scan verification codes and play short hand games. Video never leaves your phone.'],
  ['📍', 'Location, all the time', 'Learns your daily routine on this phone. Only a daily summary is sent, never your locations.'],
  ['🔒', 'Fingerprint / screen lock', 'Confirms it is really you before every verification.'],
] as const

export default function Onboarding({ onDone }: { onDone: (d: DeviceCredentials) => void }) {
  const [, requestCamera] = useCameraPermissions()
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState('')
  const [error, setError] = useState('')

  async function start() {
    setBusy(true)
    setError('')
    try {
      setStep('Camera permission…')
      const cam = await requestCamera()
      if (!cam.granted) throw new Error('The camera is needed to scan codes and play the games.')

      setStep('Location permission…')
      const loc = await requestLocationPermissions()
      if (loc !== 'denied') await startTracking().catch(() => {}) // works best with "always"

      setStep('Checking screen lock…')
      // Fingerprint/face when the device has it; otherwise the screen-lock PIN/pattern (e.g. a handheld
      // without biometrics). authenticateAsync falls back to the PIN by itself.
      const level = await LocalAuthentication.getEnrolledLevelAsync()
      if (level === LocalAuthentication.SecurityLevel.NONE)
        throw new Error('Set up a screen lock (PIN, pattern or fingerprint) on this device first.')

      setStep('Registering this device…')
      onDone(await registerDevice())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      setStep('')
    }
  }

  return (
    <Screen>
      <Title sub="Prove you're human by living like one. No puzzles.">0roboros</Title>
      <Card>
        {POINTS.map(([icon, title, text]) => (
          <View key={title} style={{ flexDirection: 'row', gap: 12 }}>
            <Text style={{ fontSize: 22 }}>{icon}</Text>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontWeight: '600', color: colors.text }}>{title}</Text>
              <Text style={{ color: colors.muted, lineHeight: 19 }}>{text}</Text>
            </View>
          </View>
        ))}
      </Card>
      <View style={{ flex: 1 }} />
      {step ? <Text style={{ color: colors.muted, textAlign: 'center' }}>{step}</Text> : null}
      <ErrorText>{error}</ErrorText>
      <Button title="Get started" onPress={start} busy={busy} />
    </Screen>
  )
}
