# games/

One folder per challenge. `tilt-ball/` is the first demo — copy its structure.

Each game:

- gets a `Challenge` (id + seed) from `api.newChallenge(kind, session?)`
- draws on a `<canvas>` (game state lives only in canvas/JS, never in the DOM — bots read the DOM)
- takes all randomness (timing, feints, positions) from `challenge.seed`, not `Math.random()`
- records raw input with `createRecorder()` from `lib/telemetry.ts`
- sends it with `api.verify(challenge_id, events)` (demo `/`, onboarding) or `api.verifySession(…)` (in a session — answer is only `{ok: true}`)

Props every game component should accept (see `TiltBall.tsx`), so `/` and `/play` can both use it:

| prop | used by | meaning |
|---|---|---|
| `player` | both | `'hand'` (camera) or a bot kind for the demo |
| `onExit` | `/` | "Back" button |
| `session` | `/play`, `/phone` | verify with `api.verifySession` — no verdict exists on the page (tarpit rule) |
| `quiet` | `/play?onboarding=1` | no session, plain `api.verify`, but show nothing |
| `onFinished()` / `onError(msg)` | `/play`, `/phone` | `/play` turns these into `postMessage` for the app |

Use the `add-challenge` Claude skill to scaffold one.
