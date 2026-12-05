# mobile/ — 0roboros Android app (owner: P3)

@AGENTS.md

Read `README.md` here, `../docs/PLAN.md` (P3 tasks) and `../docs/API.md` (contract) before building.

- Android only. Expo **development build** (Bluetooth + background location don't run in Expo Go).
- Add packages with `npx expo install`. Rebuild (`npx expo run:android`) only after native changes.
- Backend URL comes from `src/config.ts` (`EXPO_PUBLIC_API_URL`). Put API calls in `src/api.ts`,
  matching `../docs/API.md` exactly — if you need a contract change, use the `api-contract` skill.
- Games are NOT reimplemented natively: they run in a WebView on `/play` (owned by P2).
- Privacy: GPS is summarised on the phone; only the daily summary is sent. Never send coordinates.
- Device token lives in SecureStore and is only handed to the WebView via injected JS, never in a URL.
- Before saying a task is done: `npm run typecheck`.
