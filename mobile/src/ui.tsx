// Tiny shared UI kit — enough for a few screens, nothing more.
import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native'

export const colors = {
  bg: '#F6F7FB',
  card: '#FFFFFF',
  text: '#14151A',
  muted: '#6B6F7B',
  accent: '#3B5BFF',
  ok: '#1E9E5A',
  bad: '#D64545',
  border: '#E3E5EC',
}

export function Screen({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[s.screen, style]}>{children}</View>
}

export function Title({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.title}>{children}</Text>
      {sub ? <Text style={s.sub}>{sub}</Text> : null}
    </View>
  )
}

export function Button({
  title,
  onPress,
  kind = 'primary',
  busy = false,
  disabled = false,
}: {
  title: string
  onPress: () => void
  kind?: 'primary' | 'secondary' | 'danger'
  busy?: boolean
  disabled?: boolean
}) {
  const primary = kind !== 'secondary' // filled button, white text
  return (
    <Pressable
      onPress={onPress}
      disabled={busy || disabled}
      style={({ pressed }) => [
        s.button,
        kind === 'danger' ? { backgroundColor: colors.bad } : primary ? s.primary : s.secondary,
        (pressed || busy || disabled) && { opacity: 0.6 },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={primary ? '#fff' : colors.text} />
      ) : (
        <Text style={[s.buttonText, { color: primary ? '#fff' : colors.text }]}>{title}</Text>
      )}
    </Pressable>
  )
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={s.card}>{children}</View>
}

export function Row({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'bad' }) {
  return (
    <View style={s.row}>
      <Text style={s.rowLabel}>{label}</Text>
      <Text style={[s.rowValue, tone && { color: tone === 'ok' ? colors.ok : colors.bad }]}>
        {value}
      </Text>
    </View>
  )
}

export function ErrorText({ children }: { children?: ReactNode }) {
  return children ? <Text style={s.error}>{children}</Text> : null
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: 24, paddingTop: 64, gap: 20 },
  title: { fontSize: 30, fontWeight: '700', color: colors.text },
  sub: { fontSize: 15, lineHeight: 21, color: colors.muted },
  button: { height: 54, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  primary: { backgroundColor: colors.accent },
  secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  buttonText: { fontSize: 16, fontWeight: '600' },
  card: { backgroundColor: colors.card, borderRadius: 18, padding: 16, gap: 10, borderWidth: 1, borderColor: colors.border },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  rowLabel: { color: colors.muted, fontSize: 14 },
  rowValue: { color: colors.text, fontSize: 14, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  error: { color: colors.bad, fontSize: 14, lineHeight: 20 },
})
