# Employee Android app (Phase 3)

**STATUS: UNTESTED / NEVER COMPILED.** This code was written on a PC without Java or the Android SDK.
It has not been built, run on a phone, or unit-tested. Expect a few compile errors on first build.

## Open and build
1. Install Android Studio (it bundles JDK 17 and the SDK).
2. File > Open > this `employee-app` folder. Accept "Gradle sync". If it asks about the Gradle wrapper, let it
   download/create it (the `gradle-wrapper.jar` is not included).
3. Start the backend (`backend/`, `npm run dev`; seed dummy data with `npm run seed:dev`).
4. Run on the emulator. Debug builds call `http://10.0.2.2:3000` (the emulator's name for your PC).
   For a real phone on the same Wi-Fi, set `API_BASE_URL_DEBUG=http://<your PC LAN IP>:3000` in `gradle.properties`.
5. Dummy login: mobile `9000000101`, password `Test@12345`.
6. Unit tests: `./gradlew testDebugUnitTest` (pure functions only: WhatsApp link/number/message, image scaling).

## Release
Set `API_BASE_URL_RELEASE=https://your-api-domain` (https is mandatory; cleartext is debug-only). Sign with your own keystore.

## What it does
Login > search (flat/building/name/mobile/vehicle, 300 ms debounce, offline fallback to customers seen before)
> customer > HISTORY or TAKE TODAY'S PHOTO (1-2 photos) > saved on the phone first > uploaded in the background
(WorkManager, retry with backoff, idempotent so no duplicates) > success screen with WhatsApp message + share photo.

## First things to check on a real phone
- Airplane mode: take a photo, confirm it says "Saved on this phone", turn network on, confirm it uploads once.
- Kill the app mid-upload; reopen; confirm no duplicate in History.
- Camera orientation and photo size (should be <= 1600 px JPEG).
- WhatsApp opens with the text filled in; cancelling does not affect the saved record.
