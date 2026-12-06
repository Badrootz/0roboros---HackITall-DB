// Demo games: pick any of our games and play it in the WebView, on the web demo page (/?game=…&play=hand).
// Played WITHOUT the device token, so these games never count for this phone's trust (a bad round on stage
// can't hurt the demo phone) and the page may show its verdict — it's the demo page, not a verification.
import { useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { API_URL } from '../config'
import { clearRounds, exportLog, onRounds, roundCount } from '../demoLog'
import { Brand, Button, colors, Screen } from '../ui'

export const DEMO_GAMES = [
  ['tilt-ball', 'Ring in the wind', 'Keep the ball in the ring with your hand while gusts push it away.'],
  ['sword', 'Catch the sword', 'Slide the sheath under each falling sword — the wind flips some mid-air.'],
  ['rune', 'Draw the rune', 'Trace the glowing rune in the air with your index finger.'],
  ['zone', 'Find the zone', 'Keep the ball in a patch that only motion reveals — one frame is pure noise.'],
  ['light', 'Light check', "Hand signs while the screen's light plays on your face."],
] as const

export const demoUrl = (game: string) => `${API_URL}/?game=${encodeURIComponent(game)}&play=hand`

export default function Games({ onPlay, onBack }: { onPlay: (game: string) => void; onBack: () => void }) {
  const [rounds, setRounds] = useState(roundCount())
  const [status, setStatus] = useState('')
  useEffect(() => {
    const off = onRounds(setRounds)
    return () => void off()
  }, [])

  async function doExport() {
    setStatus('sending…')
    setStatus(await exportLog().catch((e) => `failed: ${e.message ?? e} (adb reverse tcp:8799 + receiver running?)`))
  }

  return (
    <Screen scroll>
      <Brand sub="Demo: play any of our games. These rounds don't count for this phone." />
      {DEMO_GAMES.map(([id, title, text], i) => (
        <Pressable
          key={id}
          onPress={() => onPlay(id)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 14,
            backgroundColor: colors.card,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 18,
            padding: 16,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              backgroundColor: colors.accentSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: colors.text, fontSize: 17, fontWeight: '800' }}>{i + 1}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: colors.text, fontSize: 17, fontWeight: '700' }}>{title}</Text>
            <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{text}</Text>
          </View>
          <Text style={{ color: colors.muted, fontSize: 22 }}>›</Text>
        </Pressable>
      ))}
      <View style={{ gap: 8, paddingTop: 4 }}>
        <Text style={{ color: colors.muted, fontSize: 13, textAlign: 'center' }}>
          {rounds} round{rounds === 1 ? '' : 's'} recorded{status ? ` · ${status}` : ''}
        </Text>
        <Button title="Export JSON to laptop" kind="secondary" onPress={doExport} />
        {rounds > 0 && <Button title="Clear recorded rounds" kind="secondary" onPress={() => (clearRounds(), setStatus(''))} />}
      </View>
      <Button title="Back" kind="secondary" onPress={onBack} />
    </Screen>
  )
}
