import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { API_URL } from './src/config'

// Placeholder: proves the app can reach the backend. P3 replaces this with the real screens
// (onboarding → scan QR → Face ID → game in WebView), see docs/PLAN.md.
export default function App() {
  const [backend, setBackend] = useState('checking…')

  useEffect(() => {
    if (!API_URL) return setBackend('EXPO_PUBLIC_API_URL not set (see .env.example)')
    fetch(`${API_URL}/api/health`)
      .then((r) => r.json())
      .then((h) => setBackend(h.status))
      .catch((e) => setBackend(`unreachable: ${e}`))
  }, [])

  return (
    <View style={styles.container}>
      <Text style={styles.title}>0roboros</Text>
      <Text style={styles.sub}>backend: {backend}</Text>
      <Text style={styles.sub}>{API_URL || '—'}</Text>
      <StatusBar style="auto" />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24 },
  title: { fontSize: 34, fontWeight: '600' },
  sub: { fontSize: 13, opacity: 0.6, textAlign: 'center' },
})
