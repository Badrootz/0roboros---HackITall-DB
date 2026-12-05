// Home: device status + "Scan code". Never shows the trust score (rule: only /judge sees it).
import { useEffect, useState } from 'react'
import { Alert, Text } from 'react-native'
import { api, type LocationDaySummary } from '../api'
import { allowBackground, bleSupported, startBle, stopBle, subscribe, type BleState } from '../ble'
import { API_URL, MOCK } from '../config'
import { loadDevice } from '../device'
import { isTracking, requestStepPermission, startTracking, todaySteps, todaySummary } from '../location'
import { Button, Card, colors, Row, Screen, Title } from '../ui'

export default function Home({ onScan, onForget }: { onScan: () => void; onForget: () => void }) {
  const [backend, setBackend] = useState('checking…')
  const [tracking, setTracking] = useState<boolean | null>(null)
  const [today, setToday] = useState<LocationDaySummary | null>(null)
  const [steps, setSteps] = useState<number | null>(null)
  const [deviceId, setDeviceId] = useState('')

  async function refresh() {
    api
      .health()
      .then((h) => setBackend(h.status))
      .catch((e) => setBackend(`unreachable (${e.message ?? e})`))
    setTracking(await isTracking().catch(() => false))
    setToday(await todaySummary().catch(() => null))
    setSteps(await todaySteps().catch(() => null))
    if (__DEV__) setDeviceId((await loadDevice().catch(() => null))?.device_id ?? '')
  }

  const [ble, setBle] = useState<BleState | null>(null)

  useEffect(() => {
    refresh()
    requestStepPermission().then((ok) => {
      if (ok) refresh()
    }) // "Physical activity": optional, adds steps to the routine
    const unsubscribe = subscribe(setBle)
    if (bleSupported()) startBle() // StreetPass-style: on by default, then keeps running in the background
    return () => {
      unsubscribe()
    }
  }, [])

  return (
    <Screen>
      <Title sub="This phone is registered. Scan the code a site shows you to verify.">0roboros</Title>

      <Button title="Scan verification code" onPress={onScan} />

      <Card>
        <Row label="Backend" value={backend} tone={backend.startsWith('ok') ? 'ok' : 'bad'} />
        <Row
          label="Daily routine"
          value={tracking === null ? '…' : tracking ? 'learning' : 'off'}
          tone={tracking ? 'ok' : 'bad'}
        />
        {today && (
          <Text style={{ color: colors.muted, fontSize: 13 }}>
            Today on this phone: {today.samples} fixes · {today.places} places · {today.moving_minutes} min
            moving{steps != null ? ` · ${steps} steps` : ''}
            {today.mocked_samples ? ` · ${today.mocked_samples} fake-GPS fixes!` : ''}
          </Text>
        )}
        {tracking === false && (
          <Button title="Turn on routine learning" kind="secondary" onPress={() => startTracking().then(refresh)} />
        )}
      </Card>

      <Card>
        <Row
          label="People nearby"
          value={!bleSupported() ? 'needs rebuild' : ble?.running ? `${ble.nearby} now · ${ble.metToday} met` : 'off'}
          tone={ble?.running ? 'ok' : 'bad'}
        />
        {ble?.running && (
          <Text style={{ color: colors.muted, fontSize: 13 }}>
            Keeps running with the app closed (notification "0roboros active").{' '}
            {ble.pending ? `${ble.pending} waiting to send` : 'All sent'}
            {ble.lastSentAt ? ` · last sent ${new Date(ble.lastSentAt).toLocaleTimeString()}` : ''}
          </Text>
        )}
        {ble?.myId && (
          <Text style={{ color: colors.muted, fontSize: 12 }}>Your anonymous id (changes every 15 min): {ble.myId}</Text>
        )}
        {ble?.error && <Text style={{ color: colors.bad, fontSize: 13 }}>{ble.error}</Text>}
        {ble?.running && !ble.background && (
          <Button title="Allow running in the background" kind="secondary" onPress={allowBackground} />
        )}
        {bleSupported() && (
          <Button
            title={ble?.running ? 'Stop Bluetooth' : 'Start Bluetooth'}
            kind="secondary"
            onPress={() => (ble?.running ? stopBle() : startBle())}
          />
        )}
      </Card>

      <Text style={{ color: colors.muted, fontSize: 12 }}>
        {MOCK ? 'MOCK API · ' : ''}
        {API_URL || 'EXPO_PUBLIC_API_URL not set'}
        {deviceId ? ` · ${deviceId}` : ''}
      </Text>
      <Button title="Refresh" kind="secondary" onPress={refresh} />
      <Button
        title="Forget this device (dev)"
        kind="danger"
        onPress={() =>
          Alert.alert(
            'Forget this device?',
            'This phone logs out of 0roboros and Bluetooth stops. Registering again brings back the same device and its history.',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Forget', style: 'destructive', onPress: onForget },
            ],
            { cancelable: true },
          )
        }
      />
    </Screen>
  )
}
