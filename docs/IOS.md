# Layton's Taxi — iOS app

The iPhone app is the same React site as the Android app, wrapped with Capacitor. One app covers customers and drivers. The bundle id is `com.laytons.taxi`.

This is not a React Native or Expo project. `eas build` does not apply. The Android project stays as it is.

Xcode does not run on Windows. The laptop edits the code. A Mac in GitHub Actions compiles the iOS app.

## 1. What is already in the repository

| Path | What it is |
| --- | --- |
| `ios/` | Xcode project generated for Capacitor 6 |
| `ios/App/App/Info.plist` | Location, camera, photo library, and local-network permission text. Plain `http://` server addresses are allowed, matching the Android app. |
| `src/lib/deviceLocation.ts` | Uses the Capacitor GPS plugin inside the iOS and Android apps, and the browser GPS API on the website |

GPS works while the app is open. A driver who locks the phone or swipes the app away will not keep broadcasting until a later background-location step. Test an active trip with the screen on first.

## 2. Build on your Windows laptop

From `C:\Users\ALI\Downloads\taxiapp\taxiapp`, after you pull this branch:

```powershell
git fetch origin
git checkout cursor/ios-capacitor-a485
git pull
npm install --legacy-peer-deps
npm run ios:sync
```

`npm run ios:sync` builds the website and copies it into `ios/`. It does not produce an iPhone install file. That compile happens on the Mac runner in the next section.

## 3. Compile with GitHub Actions

You need a free GitHub account, which you already have. Open the repository on GitHub, choose **Actions**, open **iOS simulator build**, and press **Run workflow** on branch `cursor/ios-capacitor-a485`.

The workflow builds the app for the iOS Simulator. It does not sign an iPhone install file. A green run means the Xcode project compiles.

## 4. Install on an iPhone

That step needs:

- An Apple ID
- Apple Developer Program membership, US$99 per year
- The iPhone you will test on

After the membership is active, the signed build can be uploaded to TestFlight and installed on the phone. Say when the Apple Developer membership is active and the signing setup is the next step.

Until then, the app on a phone browser still works over `https://`. The iOS shell is what the App Store listing will use.
