# ROADMate Android

Expo **Development Build** (React Native) — required because MapLibre RN and
background location are native modules. It will not run in Expo Go.

## Windows development
1. Install Node 20+, Android Studio (SDK + emulator or a real phone with USB debugging), JDK 17 (bundled with Android Studio).
2. ```powershell
   cd apps\android
   npm install
   npx expo install --fix   # align native module versions with the Expo SDK
   npx expo run:android     # builds + installs the dev client, then starts Metro
   ```
3. Set `extra.apiUrl` / `extra.valhallaUrl` in `app.json` (or EAS env) to your servers. On an emulator, `10.0.2.2` reaches your PC's localhost.

## What the app does now
Search with suggestions (Vietnam, diacritics optional) or tap the map →
route drawn on the map (main + alternatives, tap to switch) with distance/
duration and a steps list → **Bắt đầu dẫn đường**: maneuver banner with
distance to next turn, remaining distance/time/ETA, GPS speedometer
(verified speed-limit badge when the API provides one), Vietnamese voice
guidance, automatic rerouting when you leave the route, arrival detection,
and direction-aware alert announcements when `extra.apiUrl` is configured.
Without a Valhalla server it uses the public OSRM demo and says so in the UI
(car profile only — not a motorcycle route).

## Background GPS (implemented, needs device verification)
- `src/locationTask.ts` defines the task at entry, requests foreground +
  background ("always") permission, and starts location updates with a
  **foreground service** + persistent notification — guidance continues with
  the screen off. Permissions are declared in `app.json`
  (`ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE_LOCATION`, …).
- Android 11+ sends users to Settings for "Allow all the time" — the UI must
  explain why before prompting (copy is in the permission strings).
- Battery: 5 m / 1 s updates while navigating only; stop the service on
  arrival/exit. Ask users to exempt ROADMate from battery optimisation on
  aggressive OEM ROMs (Xiaomi/Oppo/Vivo) — document, don't hack around it.
- **Not yet verified on a physical device** in this environment (no Android
  SDK here). Test: lock screen 10 min, kill app mid-route, tunnel GPS loss,
  incoming call audio focus, OEM battery saver.

## Builds
```bash
npm i -g eas-cli && eas login
eas build --platform android --profile development   # debug/dev APK
eas build --platform android --profile preview       # internal APK
eas build --platform android --profile production    # release AAB (Play)
```
Local release without EAS: `npx expo prebuild --platform android`, then
`cd android && gradlew bundleRelease` with your own signing config in
`android/gradle.properties` (keystore outside the repo — never commit keys).
