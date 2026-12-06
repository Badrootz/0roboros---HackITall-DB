// Backend URL. Set EXPO_PUBLIC_API_URL in mobile/.env (copy .env.example) — must be HTTPS
// (the camera inside the WebView only works on HTTPS). Restart `npm start` after changing it.
// Without mobile/.env the app uses the team's shared URL (P1's Mac, `make share`), so `make android` just works.
const SHARED_URL = 'https://oroboros.taila0b243.ts.net'
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || SHARED_URL).replace(/\/$/, '')

// EXPO_PUBLIC_MOCK=1 → the app uses canned API answers (test screens before the backend is ready).
export const MOCK = process.env.EXPO_PUBLIC_MOCK === '1'

// EXPO_PUBLIC_DEMO=1 → extra demo-only buttons on Home ("Getting to know you" replay). Restart Metro after changing.
export const DEMO = process.env.EXPO_PUBLIC_DEMO === '1'
