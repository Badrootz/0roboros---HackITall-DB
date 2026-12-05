# Bluetooth (StreetPass) test — how to run it

What it proves: two phones near each other see each other's rotating id, the background service sends
the contacts itself, and the backend counts the meeting only when **both** phones saw each other.

Backend: the shared URL `https://oroboros.taila0b243.ts.net` (P1 runs `make share`).
Metro on the laptop with `EXPO_PUBLIC_API_URL` set to that URL.

## 1. Install the app on a second Android

On the second phone: Settings → About phone → Software information → tap **Build number** 7×
→ Developer options → **USB debugging** on → plug into the laptop → **Allow**.

On the laptop (Windows, Git Bash; adb is in `%LOCALAPPDATA%\Android\Sdk\platform-tools`):

```bash
adb devices -l                                   # note the serial of the 2nd phone
S=<serial>
adb -s $S install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb -s $S reverse tcp:8081 tcp:8081              # app code from Metro over USB
adb -s $S shell am start -a android.intent.action.VIEW \
  -d "exp+oroboros://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081" com.team0roboros.app
```

No rebuild needed: the debug APK already contains the Bluetooth service.

**Network:** eduroam refuses connections to the shared URL (Tailscale Funnel → "Failed to connect").
Put the phone on mobile data or a hotspot. Check from the laptop:
`adb -s $S shell curl -s -m 10 -o /dev/null -w "%{http_code}\n" https://oroboros.taila0b243.ts.net/api/health` → `200`.
(In Git Bash prefix `adb shell …` commands with `MSYS_NO_PATHCONV=1`.)

On the phone: **Get started** → allow everything (location **all the time**, **Nearby devices**,
notifications) → **Later** on the tutorial. Home shows "People nearby" and the notification
"0roboros active". The phone can be unplugged after this — the service is native and runs with the app closed
(reopening the app from scratch needs USB/Metro again, it is a dev build).

## 2. Two-phone test (real, reciprocal)

1. Both phones registered, both on Home once, screens unlocked, side by side.
2. Within ~1 min: Home on both shows **"1 now · 1 met"** (tap Refresh).
3. Within ~5 min: "1 waiting to send" → **"All sent"** (the service flushes every 5 min).
4. Check the backend:

```bash
curl -s https://oroboros.taila0b243.ts.net/api/judge/devices | python -c "
import json,sys
for d in json.load(sys.stdin): print(d['label'], d['trust'], '|', d['parts']['people']['reason'])"
```

Pass: `people` for both phones mentions a **confirmed / reciprocal** contact, not "one-sided".
Ids rotate every 15 min; the backend accepts a contact if the other phone saw our id within ±30 min.

## 3. One-way test with an iPhone (nRF Connect)

iOS can't put our id in an advertisement, so this only proves the radio + sending path.

nRF Connect → **Advertiser** → **+** → record "Complete list of 128-bit Service UUIDs" =
`6F726F62-6F72-6F73-2D62-6C652D763031` → save → toggle on (keep nRF Connect open, phone unlocked).

Expected: Android Home shows "1 now"; after ~5 min `/judge` says
`only contacts nobody confirms (1 one-sided contact(s) ignored)`. In nRF Connect **Scanner** the Android
shows up with the same UUID.

**Side effect:** one-sided contacts set `people` to 0 at full weight for 7 days (trust 58 → 49 on our demo
phone). Before the demo, P1 runs `scripts/seed_demo.py --device <demo phone>` (Q9) or deletes the contact.

## Results

| date | test | result |
|---|---|---|
| 12-05 | iPhone nRF Connect → SM-A566B | ✅ seen, sent, backend stores it as one-sided (ignored) |
| 12-05 | SM-A566B ↔ SM-S948B (both registered the same day) | ✅ both: `met 1 people in person (both phones saw each other)`; anti-sybil rule also fired as designed: `suspicious: all created within one hour and only ever seen by each other` (×0.3) |

Known cosmetic issue: the notification text updates once a minute, so right after a new peer it can show
"0 today" while the app already shows 1.
