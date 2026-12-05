// Backend URL. Set EXPO_PUBLIC_API_URL in mobile/.env (copy .env.example) — must be HTTPS
// (the camera inside the WebView only works on HTTPS). Restart `npm start` after changing it.
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/$/, '')

// EXPO_PUBLIC_MOCK=1 → the app uses canned API answers (test screens before the backend is ready).
export const MOCK = process.env.EXPO_PUBLIC_MOCK === '1'
