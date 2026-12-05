// Tiny shared UI kit — enough for a few screens, nothing more.
import type { ReactNode } from 'react'
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from 'react-native'

export const LOGO = require('../assets/logo.png')
const LOGO_ICON = require('../assets/logo-icon.png') // same colours as the app icon (Home header)

export const colors = {
  bg: '#0B0F1F',
  card: '#151B33',
  text: '#EEF1FF',
  muted: '#8E96B8',
  accent: '#4F6FFF',
  accentSoft: '#1E2756',
  navy: '#05081A',
  ok: '#34C77B',
  bad: '#F06464',
  border: '#252D50',
}

export function Screen({ children, style, scroll }: { children: ReactNode; style?: ViewStyle; scroll?: boolean }) {
  if (scroll)
    return (
      <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={[s.screen, s.scroll, style]}>
        {children}
      </ScrollView>
    )
  return <View style={[s.screen, style]}>{children}</View>
}

/** Logo + wordmark. `big` = centred hero (onboarding), otherwise a compact header row. */
export function Brand({ sub, big }: { sub?: ReactNode; big?: boolean }) {
  if (big)
    return (
      <View style={{ alignItems: 'center', gap: 4 }}>
        <Image source={LOGO} style={{ width: 200, height: 200 }} />
        <Text style={[s.wordmark, { fontSize: 36 }]}>0roboros</Text>
        {sub ? <Text style={[s.sub, { textAlign: 'center' }]}>{sub}</Text> : null}
      </View>
    )
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Image source={LOGO_ICON} style={{ width: 64, height: 64, marginLeft: -6 }} />
        <Text style={s.wordmark}>0roboros</Text>
      </View>
      {sub ? <Text style={s.sub}>{sub}</Text> : null}
    </View>
  )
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

export function Card({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <View style={s.card}>
      {title ? <Text style={s.cardTitle}>{title}</Text> : null}
      {children}
    </View>
  )
}

export function Row({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'bad' }) {
  return (
    <View style={s.row}>
      <Text style={s.rowLabel}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
        {tone && <View style={[s.dot, { backgroundColor: tone === 'ok' ? colors.ok : colors.bad }]} />}
        <Text style={[s.rowValue, tone && { color: tone === 'ok' ? colors.ok : colors.bad }]}>{value}</Text>
      </View>
    </View>
  )
}

export function ErrorText({ children }: { children?: ReactNode }) {
  return children ? <Text style={s.error}>{children}</Text> : null
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: 24, paddingTop: 64, gap: 20 },
  scroll: { flex: 0, flexGrow: 1, paddingBottom: 40 },
  wordmark: { fontSize: 28, fontWeight: '800', color: colors.text, letterSpacing: 0.5 },
  cardTitle: { fontSize: 12, fontWeight: '700', color: '#8FA4FF', letterSpacing: 1.2, textTransform: 'uppercase' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  title: { fontSize: 30, fontWeight: '700', color: colors.text },
  sub: { fontSize: 15, lineHeight: 21, color: colors.muted },
  button: { minHeight: 54, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  primary: {
    backgroundColor: colors.accent,
    shadowColor: colors.accent,
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  buttonText: { fontSize: 16, fontWeight: '600' },
  card: {
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: colors.navy,
    shadowOpacity: 0.5,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  rowLabel: { color: colors.muted, fontSize: 14 },
  rowValue: { color: colors.text, fontSize: 14, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  error: { color: colors.bad, fontSize: 14, lineHeight: 20 },
})
