// Screen flow (plain state, no router — a handful of screens):
// loading → onboarding (first launch) → tutorial (3 games) → home → scan → [play] → result → home
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Image, Text } from 'react-native'
import { api, onboardingUrl, playUrl, type ClaimResponse, type DeviceCredentials, type PlayMessage } from './src/api'
import { stopBle } from './src/ble'
import { forgetDevice, loadDevice } from './src/device'
import { addRound } from './src/demoLog'
import Games, { demoUrl } from './src/screens/Games'
import Home from './src/screens/Home'
import Onboarding from './src/screens/Onboarding'
import Play from './src/screens/Play'
import Scan from './src/screens/Scan'
import Tutorial from './src/screens/Tutorial'
import { Button, colors, LOGO, Screen, Title } from './src/ui'

type View_ =
  | { name: 'loading' }
  | { name: 'onboarding' }
  | { name: 'tutorial'; replay?: number } // replay = demo "Getting to know you" (local step 0..3, no token)
  | { name: 'home' }
  | { name: 'scan' }
  | { name: 'games' }
  | { name: 'demo'; uri: string }
  | { name: 'play'; uri: string; tutorial: boolean; replay?: number }
  | { name: 'result'; ok: boolean; text: string }

export default function App() {
  const [device, setDevice] = useState<DeviceCredentials | null>(null)
  const [view, setView] = useState<View_>({ name: 'loading' })

  useEffect(() => {
    loadDevice()
      .then((d) => {
        setDevice(d)
        setView(d ? { name: 'home' } : { name: 'onboarding' })
        // Tutorial not finished yet (app closed halfway)? Offer it again. Offline → just stay on home.
        if (d)
          api
            .onboarding(d.device_token)
            .then((o) => !o.done && setView((v) => (v.name === 'home' ? { name: 'tutorial' } : v)))
            .catch(() => {})
      })
      .catch(() => setView({ name: 'onboarding' }))
  }, [])

  const home = () => setView({ name: 'home' })
  // Never a verdict (human / bot / unsure) — the same neutral text for everyone, tarpitted bots included.
  const done = { name: 'result', ok: true, text: 'You can go back to the site.' } as const

  function onClaimed(sessionId: string, claim: ClaimResponse) {
    // The backend never says "tarpit" to the phone (a sure bot gets a normal-looking game instead).
    if (claim.decision === 'challenge' || claim.decision === 'step_up')
      setView({ name: 'play', uri: playUrl(sessionId, claim.challenge_kind), tutorial: false })
    else setView(done) // allow (biometric was already confirmed before the claim)
  }

  function onPlayed(msg: PlayMessage, tutorial: boolean, replay?: number) {
    // replay: the app counts the step itself (a failed round just offers the same game again)
    if (replay !== undefined) return setView({ name: 'tutorial', replay: msg.type === 'done' ? replay + 1 : replay })
    if (tutorial) return setView({ name: 'tutorial' }) // Tutorial reloads progress → next game or home
    setView(msg.type === 'done' ? done : { name: 'result', ok: false, text: msg.message })
  }

  let screen
  switch (view.name) {
    case 'loading':
      screen = (
        <Screen style={{ justifyContent: 'center', alignItems: 'center' }}>
          <Image source={LOGO} style={{ width: 160, height: 160 }} />
          <ActivityIndicator color={colors.accent} />
        </Screen>
      )
      break
    case 'onboarding':
      screen = (
        <Onboarding
          onDone={(d) => {
            setDevice(d)
            setView({ name: 'tutorial' })
          }}
        />
      )
      break
    case 'tutorial': {
      const { replay } = view
      screen = (
        <Tutorial
          token={device!.device_token}
          replay={replay}
          onPlay={(kind) => setView({ name: 'play', uri: onboardingUrl(kind), tutorial: true, replay })}
          onDone={home}
        />
      )
      break
    }
    case 'home':
      screen = (
        <Home
          onScan={() => setView({ name: 'scan' })}
          onGames={() => setView({ name: 'games' })}
          onReplay={() => setView({ name: 'tutorial', replay: 0 })}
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
    case 'games':
      screen = <Games onPlay={(g) => setView({ name: 'demo', uri: demoUrl(g) })} onBack={home} />
      break
    case 'demo':
      // no token: demo rounds never count for this phone (see Games.tsx)
      screen = (
        <Play
          uri={view.uri}
          token=""
          onDone={() => setView({ name: 'games' })}
          onCancel={() => setView({ name: 'games' })}
          showCancel={false}
          onLog={addRound}
        />
      )
      break
    case 'scan':
      screen = <Scan token={device!.device_token} onClaimed={onClaimed} onCancel={home} />
      break
    case 'play': {
      const { uri, tutorial, replay } = view
      screen = (
        <Play
          uri={uri}
          // replay: no token (like the demo games list) → scored by the server, never counts for this phone
          token={replay !== undefined ? '' : device!.device_token}
          onDone={(msg) => onPlayed(msg, tutorial, replay)}
          onCancel={tutorial ? () => setView({ name: 'tutorial', replay }) : home}
        />
      )
      break
    }
    case 'result':
      screen = (
        <Screen style={{ justifyContent: 'center' }}>
          <Text style={{ fontSize: 64, textAlign: 'center', color: view.ok ? colors.ok : colors.bad }}>
            {view.ok ? '✓' : '✗'}
          </Text>
          <Title sub={view.text}>{view.ok ? 'Task completed' : 'Something went wrong'}</Title>
          <Button title="Back" onPress={home} />
        </Screen>
      )
      break
  }

  return (
    <>
      {screen}
      <StatusBar style="light" />
    </>
  )
}
