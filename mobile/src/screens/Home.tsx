// Home: device status + "Scan code". Never shows the trust score (rule: only /judge sees it).
import { useEffect, useState } from 'react'
import { Alert, Text, View } from 'react-native'
import { api, type LocationDaySummary, type PeopleMet } from '../api'
import { allowBackground, bleSupported, startBle, stopBle, subscribe, type BleState } from '../ble'
import { API_URL, DEMO, MOCK } from '../config'
import { loadDevice } from '../device'
import { isTracking, requestStepPermission, startTracking, todaySteps, todaySummary } from '../location'
import { Brand, Button, Card, colors, Row, Screen } from '../ui'

export default function Home({
  onScan,
  onGames,
  onReplay,
  onForget,
}: {
  onScan: () => void
  onGames: () => void
  /** Demo only (EXPO_PUBLIC_DEMO=1): replay the new-account tutorial; rounds don't count for this phone. */
  onReplay: () => void
  onForget: () => void
}) {
  const [backend, setBackend] = useState('checking…')
  const [tracking, setTracking] = useState<boolean | null>(null)
  const [today, setToday] = useState<LocationDaySummary | null>(null)
  const [steps, setSteps] = useState<number | null>(null)
  const [deviceId, setDeviceId] = useState('')
  const [people, setPeople] = useState<PeopleMet | null>(null)

  async function refresh() {
    api
      .health()
      .then((h) => setBackend(h.status))
      .catch((e) => setBackend(`unreachable (${e.message ?? e})`))
    setTracking(await isTracking().catch(() => false))
    setToday(await todaySummary().catch(() => null))
    setSteps(await todaySteps().catch(() => null))
    const device = await loadDevice().catch(() => null)
    if (__DEV__) setDeviceId(device?.device_id ?? '')
    // People met = the server's count (devices, both phones saw each other). Until P1 ships it: '–'.
    if (device) api.peopleMet(device.device_token).then(setPeople).catch(() => setPeople(null))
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
    <Screen scroll>
      <Brand sub="This phone is registered. Scan the code a site shows you to verify." />

      <Button title="Scan verification code" onPress={onScan} />
      <Button title="Demo: play our games" kind="secondary" onPress={onGames} />
      {DEMO && <Button title="Getting to know you" kind="secondary" onPress={onReplay} />}

      <Card title="Your routine">
        <Row
          label="Daily routine"
          value={tracking === null ? '…' : tracking ? 'learning' : 'off'}
          tone={tracking ? 'ok' : 'bad'}
        />
        {today && (
          <View style={{ gap: 8 }}>
            <Stat value={today.samples} label="Location fixes" />
            <Stat value={today.places} label="Places visited" />
            <Stat value={today.moving_minutes} label="Minutes moving" />
            <Stat value={steps ?? '–'} label="Steps" />
          </View>
        )}
        {today?.mocked_samples ? (
          <Text style={{ color: colors.bad, fontSize: 13, fontWeight: '600' }}>
            {today.mocked_samples} fake-GPS fixes today!
          </Text>
        ) : null}
        {tracking === false && (
          <Button title="Turn on routine learning" kind="secondary" onPress={() => startTracking().then(refresh)} />
        )}
      </Card>

      <Card title="People around you">
        <Row
          label="Bluetooth"
          value={!bleSupported() ? 'needs rebuild' : ble?.running ? 'on' : 'off'}
          tone={ble?.running ? 'ok' : 'bad'}
        />
        {ble?.running && (
          <View style={{ gap: 8 }}>
            <Stat value={ble.nearby} label="Nearby now" />
            <Stat value={people?.met_24h ?? '–'} label="People met today" />
            <Stat value={people?.met_7d ?? '–'} label="People met this week" />
          </View>
        )}
        {ble?.running && (
          <Text style={{ color: colors.muted, fontSize: 13 }}>
            {ble.pending ? `${ble.pending} waiting to send` : 'All sent'}
            {ble.lastSentAt ? ` · last sent ${new Date(ble.lastSentAt).toLocaleTimeString()}` : ''}
          </Text>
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

      <Card title="This device">
        <Row label="Backend" value={backend} tone={backend.startsWith('ok') ? 'ok' : 'bad'} />
        <Text style={{ color: colors.muted, fontSize: 12 }}>
          {MOCK ? 'MOCK API · ' : ''}
          {API_URL || 'EXPO_PUBLIC_API_URL not set'}
          {deviceId ? ` · ${deviceId}` : ''}
        </Text>
        <Button title="Refresh" kind="secondary" onPress={refresh} />
      </Card>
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
      {/* required by the logo's free license (Freepik / Magnific, "ouroboros symbol illustration" #37368357) */}
      <Text style={{ color: colors.muted, fontSize: 11, textAlign: 'center' }}>
        Logo: ouroboros designed by Freepik - Magnific.com
      </Text>
    </Screen>
  )
}

/** One row of the "Your routine" card: caption left, big number right. */
function Stat({ value, label }: { value: number | string; label: string }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: colors.accentSoft,
        borderRadius: 14,
        paddingVertical: 12,
        paddingHorizontal: 16,
      }}
    >
      <Text style={{ color: colors.muted, fontSize: 15 }}>{label}</Text>
      <Text style={{ color: colors.text, fontSize: 22, fontWeight: '800' }}>{value}</Text>
    </View>
  )
}
