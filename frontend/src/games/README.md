# games/

One folder per challenge. `tilt-ball/` is the first demo — copy its structure.

Each game:

- gets a `Challenge` (id + seed) from `api.newChallenge(kind)`
- draws on a `<canvas>` (game state lives only in canvas/JS, never in the DOM — bots read the DOM)
- records raw input with `createRecorder()` from `lib/telemetry.ts`
- sends it with `api.verify(...)` and shows the verdict

Use the `add-challenge` Claude skill to scaffold one.
