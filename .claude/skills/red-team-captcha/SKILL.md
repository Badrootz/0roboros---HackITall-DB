---
name: red-team-captcha
description: Attack this repo's own CAPTCHA the way a judge or a real attacker would — API bypasses, replay, fake telemetry, scripted and AI-agent players — then report which attacks pass and the cheapest fix. Use when the user asks "can this be bypassed?", wants to harden a challenge, or prepares answers/demo for the jury.
---

# Red-team our CAPTCHA

Only against our own local/dev deployment. Goal: find what breaks before the jury does, and turn
the failures of weak bots into demo material.

## Attack ladder (cheapest first — stop and fix at the first one that passes)
1. **API bypass**: call `/api/verify` without playing. Unknown/expired/reused challenge ids must be rejected.
2. **Replay**: resubmit a real human's telemetry for a new challenge. Must fail because the game
   depends on the server `seed` (gusts, targets differ).
3. **Synthetic-perfect**: straight lines, fixed 16 ms intervals, instant reactions. Must score bot.
4. **Synthetic-noisy**: same as 3 plus Gaussian noise and a constant 200 ms delay. Should still
   lean bot — humans' delays vary and their corrections come in sub-movements.
5. **Browser bot**: Playwright plays the real UI; fakes sensors with `window.dispatchEvent(new DeviceOrientationEvent(...))`.
   Check it can't read game state from the DOM.
6. **LLM agent**: screenshot → model → action loop. Usually too slow for closed-loop games; measure it.
7. **QR / session abuse**: claim someone else's session, claim twice, reuse an expired one, poll a session
   from another site, play with one device and claim with another. Each must fail (or tarpit).
8. **Trust farming**: a fresh device with fake GPS summaries (`mocked_samples` > 0, too-regular routine) and
   BLE contacts only with its own sibling devices. Should stay low trust.
9. **Tarpit leaks**: can the site/bot tell `tarpit` from a real success (timing, response shape, status codes)? It must not.

Write each attack as a small script in `bots/` so it can be re-run and shown live.

## Report (keep it short)
| attack | result (score / verdict) | fix (cheapest) | fixed? |
|---|---|---|---|

Then list the **honest limits** for the pitch (e.g. "a human click-farm passes — we raise cost,
we don't claim to stop them"). Judges respect known limits more than claimed perfection.
