// Scan the site's QR → biometric confirm → claim the session → tell App what to do next.
// Biometrics happen BEFORE claiming, so a claimed session always means "the owner confirmed".
import { CameraView } from 'expo-camera'
import * as LocalAuthentication from 'expo-local-authentication'
import { useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { api, ApiError, parseVerifyQr, type ClaimResponse } from '../api'

// Backend claim errors (docs/API.md) in words a person understands.
function claimError(e: unknown) {
  if (e instanceof ApiError) {
    if (e.status === 409) return 'This code was already used. Ask the site for a new one.'
    if (e.status === 410 || e.status === 404) return 'This code expired. Ask the site for a new one.'
    if (e.status === 401) return 'This phone is not registered with the server. Use "Forget this device" and set up again.'
  }
  return e instanceof Error ? e.message : String(e)
}
import { MOCK } from '../config'
import { Button, colors, ErrorText, Screen } from '../ui'

export default function Scan({
  token,
  onClaimed,
  onCancel,
}: {
  token: string
  onClaimed: (sessionId: string, claim: ClaimResponse) => void
  onCancel: () => void
}) {
  const handling = useRef(false)
  const [status, setStatus] = useState('Point the camera at the code on the site.')
  const [error, setError] = useState('')

  async function handle(data: string) {
    if (handling.current) return
    const sessionId = parseVerifyQr(data)
    if (!sessionId) return setStatus('That is not a 0roboros code.')
    handling.current = true
    setError('')
    try {
      setStatus('Confirm it is you…')
      const auth = await LocalAuthentication.authenticateAsync({ promptMessage: 'Confirm it is you' })
      if (!auth.success) throw new Error('Biometric check cancelled.')
      setStatus('Checking…')
      onClaimed(sessionId, await api.claimSession(sessionId, token))
    } catch (e) {
      setError(claimError(e))
      setStatus('Point the camera at the code on the site.')
      handling.current = false
    }
  }

  return (
    <Screen style={{ padding: 0, paddingTop: 0 }}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => handle(data)}
      />
      <View style={styles.frame} pointerEvents="none" />
      <View style={styles.panel}>
        <Text style={styles.status}>{status}</Text>
        <ErrorText>{error}</ErrorText>
        {MOCK && <Button title="Simulate a scan (mock)" kind="secondary" onPress={() => handle('oroboros://verify/s_mock')} />}
        <Button title="Cancel" kind="secondary" onPress={onCancel} />
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  frame: {
    position: 'absolute',
    alignSelf: 'center',
    top: '22%',
    width: 240,
    height: 240,
    borderRadius: 24,
    borderWidth: 4,
    borderColor: '#fff',
  },
  panel: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 32,
    backgroundColor: colors.card,
    borderRadius: 20,
    padding: 16,
    gap: 12,
  },
  status: { fontSize: 16, fontWeight: '600', color: colors.text, textAlign: 'center' },
})
