# 0roboros — Android app

Expo (React Native) + TypeScript. Owner: **P3**. Plan: [`../docs/PLAN.md`](../docs/PLAN.md) · API: [`../docs/API.md`](../docs/API.md)

What the app does: register the device → scan a verification QR → biometric confirm → play a game
(our web game in a full-screen WebView) → collect GPS routine + Bluetooth contacts in the background
and send **summaries only**.

Already configured in `app.json`: name `0roboros`, package `com.team0roboros.app`, permissions and
plugins for camera, background location, biometrics, secure storage, Bluetooth (`react-native-ble-plx`).
Installed: `expo-dev-client`, `expo-camera`, `expo-location`, `expo-task-manager`,
`expo-local-authentication`, `expo-secure-store`, `react-native-webview`, `react-native-ble-plx`.

> Bluetooth and background location do **not** work in Expo Go → we use a **development build**.

## Setup (Windows / Linux / Mac)

1. Install **Android Studio** → in its setup wizard install the Android SDK (default).
   Windows/Linux need **JDK 17** (Android Studio ships one; point `JAVA_HOME` to it if Gradle complains).
2. Set `ANDROID_HOME`:
   - Windows: `%LOCALAPPDATA%\Android\Sdk` · Mac: `~/Library/Android/sdk` · Linux: `~/Android/Sdk`
   - add `platform-tools` to `PATH` so `adb` works.
3. Phone: Settings → About → tap *Build number* 7× → Developer options → **USB debugging** on → plug in → accept. `adb devices` should list it.
4. In this folder:
   ```bash
   npm install
   cp .env.example .env        # put the backend HTTPS URL in it (ask P1)
   npx expo run:android        # first build: 5-15 min, installs the app on the phone
   ```
5. Day to day: `npm start` (Metro) → open the 0roboros app on the phone. JS changes reload live.
   **Only rebuild (`npx expo run:android`) after adding a native library or changing `app.json`.**

Add libraries with `npx expo install <pkg>` (picks SDK-compatible versions), not `npm install`.

### Plan B — no Android Studio (slow Wi-Fi)
```bash
npm i -g eas-cli && eas login            # free Expo account
eas build -p android --profile development   # cloud build, gives an APK link (queue can take 10-30 min)
```
Install the APK on the phone, then `npm start` as usual. (Needs an `eas.json`: `eas build:configure`.)

## Screens to build (keep navigation simple)

1. **Onboarding** — explain + ask permissions → `POST /api/devices` → save token in SecureStore
2. **Home** — "Verified device" status (never show the trust score), *Scan QR* button
3. **Scan** — `expo-camera` barcode scan → `POST /api/sessions/{id}/claim` → biometric (`expo-local-authentication`)
4. **Play** — `react-native-webview` on `${API_URL}/play?session=…` (**web side ready**: shows Start → game →
   "Thanks, all done"; test the WebView with any session id, e.g. `/play?session=test`):
   - `mediaCapturePermissionGrantType="grant"`, `allowsInlineMediaPlayback`, `javaScriptEnabled`
   - `injectedJavaScriptBeforeContentLoaded={"window.OROBOROS={token:'…'};true;"}`
   - `onMessage` → `{type:"done"|"error"}` → close
5. **Background** — `TaskManager.defineTask` + `Location.startLocationUpdatesAsync` (`timeInterval` 15 min,
   foreground service notification on Android) → aggregate per day on the phone → `POST /api/signals/location`
6. **Bluetooth** (timeboxed, go/no-go 20:00) — advertise a rotating random ID under our service UUID,
   scan for the same UUID, send contacts. `react-native-ble-plx` only **scans**; for advertising pick a
   library that supports Android advertising (e.g. `react-native-ble-advertiser`) and check it builds with
   our React Native version first. Second device: borrow an Android, or nRF Connect (iPhone) advertising our UUID.

## Notes

- Never send raw coordinates — only the daily summary in `API.md`.
- The backend URL must be HTTPS (camera in WebView). After it changes, edit `.env` and restart `npm start`.
- Template `AGENTS.md` has Expo's advice for coding agents (check versioned docs, use `npx expo install`).
  Its Expo Router advice is optional — a few screens with simple state are fine for the hackathon.
- Optional: Expo's official Claude Code plugin → `/plugin install expo@claude-plugins-official`.
