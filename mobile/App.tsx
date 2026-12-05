// Screen flow (plain state, no router — a handful of screens):
// loading → onboarding (first launch) → home → scan → [play] → result → home
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Text } from 'react-native'
import type { ChallengeKind, ClaimResponse, DeviceCredentials, PlayMessage } from './src/api'
import { stopBle } from './src/ble'
import { forgetDevice, loadDevice } from './src/device'
import Home from './src/screens/Home'
import Onboarding from './src/screens/Onboarding'
import Play from './src/screens/Play'
import Scan from './src/screens/Scan'
import { Button, colors, Screen, Title } from './src/ui'

type View_ =
  | { name: 'loading' }
  | { name: 'onboarding' }
  | { name: 'home' }
  | { name: 'scan' }
  | { name: 'play'; sessionId: string; kind: ChallengeKind | null }
  | { name: 'result'; ok: boolean; text: string }

export default function App() {
  const [device, setDevice] = useState<DeviceCredentials | null>(null)
  const [view, setView] = useState<View_>({ name: 'loading' })

  useEffect(() => {
    loadDevice()
      .then((d) => {
        setDevice(d)
        setView(d ? { name: 'home' } : { name: 'onboarding' })
      })
      .catch(() => setView({ name: 'onboarding' }))
  }, [])

  const home = () => setView({ name: 'home' })
  const done = { name: 'result', ok: true, text: 'Verified. You can go back to the site.' } as const

  function onClaimed(sessionId: string, claim: ClaimResponse) {
    // allow / tarpit look the same here on purpose: the phone never learns it was tarpitted.
    if (claim.decision === 'challenge' || claim.decision === 'step_up')
      setView({ name: 'play', sessionId, kind: claim.challenge_kind })
    else setView(done)
  }

  function onPlayed(msg: PlayMessage) {
    setView(msg.type === 'done' ? done : { name: 'result', ok: false, text: msg.message })
  }

  let screen
  switch (view.name) {
    case 'loading':
      screen = (
        <Screen style={{ justifyContent: 'center' }}>
          <ActivityIndicator />
        </Screen>
      )
      break
    case 'onboarding':
      screen = (
        <Onboarding
          onDone={(d) => {
            setDevice(d)
            home()
          }}
        />
      )
      break
    case 'home':
      screen = (
        <Home
          onScan={() => setView({ name: 'scan' })}
          onForget={() => {
            stopBle() // the background service holds the old token
            forgetDevice().then(() => {
              setDevice(null)
              setView({ name: 'onboarding' })
            })
          }}
        />
      )
      break
    case 'scan':
      screen = <Scan token={device!.device_token} onClaimed={onClaimed} onCancel={home} />
      break
    case 'play':
      screen = (
        <Play
          sessionId={view.sessionId}
          kind={view.kind}
          token={device!.device_token}
          onDone={onPlayed}
          onCancel={home}
        />
      )
      break
    case 'result':
      screen = (
        <Screen style={{ justifyContent: 'center' }}>
          <Text style={{ fontSize: 64, textAlign: 'center', color: view.ok ? colors.ok : colors.bad }}>
            {view.ok ? '✓' : '✗'}
          </Text>
          <Title sub={view.text}>{view.ok ? 'Done' : 'Something went wrong'}</Title>
          <Button title="Back" onPress={home} />
        </Screen>
      )
      break
  }

  return (
    <>
      {screen}
      <StatusBar style="dark" />
    </>
  )
}
