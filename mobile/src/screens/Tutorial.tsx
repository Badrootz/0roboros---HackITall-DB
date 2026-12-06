// Tutorial right after registering: 3 short games (docs/API.md "Onboarding"). Presented as "getting to
// know you", not as a test — the app never learns how the games went (no verdict, no trust score).
import { useEffect, useState } from 'react'
import { ActivityIndicator, Text } from 'react-native'
import { api, type ChallengeKind, type Onboarding } from '../api'
import { Button, Card, colors, ErrorText, Screen, Title } from '../ui'

const KIND_TEXT: Record<ChallengeKind, string> = {
  // tutorial order (backend next_kind): rune → zone → light
  rune: 'Raise your index finger and trace the glowing rune in the air.',
  zone: 'Keep the ball inside the patch of moving dots with your hand — only motion shows it.',
  light: 'Turn the brightness up, look at the screen and make the hand signs it asks for.',
  // tilt-ball, sword: bank QR games only, never in the tutorial; here so the Record type is complete
  'tilt-ball': 'Guide a ball with your hand in front of the camera.',
  sword: 'Swipe through targets with your hand in front of the camera.',
}

export default function Tutorial({
  token,
  onPlay,
  onDone,
}: {
  token: string
  onPlay: (kind: ChallengeKind) => void
  onDone: () => void
}) {
  const [progress, setProgress] = useState<Onboarding | null>(null)
  const [error, setError] = useState('')

  function load() {
    setError('')
    api
      .onboarding(token)
      .then((o) => (o.done ? onDone() : setProgress(o)))
      .catch((e) => setError(`Could not reach the server (${e instanceof Error ? e.message : e}).`))
  }

  useEffect(load, [])

  const kind = progress?.next_kind ?? 'rune'
  return (
    <Screen>
      <Title sub="Play a few short games so 0roboros learns how you move. It's not a test — just be yourself.">
        Getting to know you
      </Title>
      {!progress && !error && <ActivityIndicator />}
      {progress && (
        <Card>
          <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text }}>
            Game {progress.games_done + 1} of {progress.games_needed}
          </Text>
          <Text style={{ color: colors.muted, fontSize: 15 }}>{KIND_TEXT[kind]}</Text>
          <Button title="Play" onPress={() => onPlay(kind)} />
        </Card>
      )}
      <ErrorText>{error}</ErrorText>
      {error ? <Button title="Try again" kind="secondary" onPress={load} /> : null}
      {/* Skipping is allowed: until the tutorial is done, every verification asks for a game anyway. */}
      <Button title="Later" kind="secondary" onPress={onDone} />
    </Screen>
  )
}
