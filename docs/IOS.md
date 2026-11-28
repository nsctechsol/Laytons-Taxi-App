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

## 4. Install on an iPhone with TestFlight

The signed upload is the **iOS TestFlight** workflow. It uses seven GitHub Actions secrets. Create those on the Apple site and in the repository settings. Do not send the certificate, the `.p12` password, or the API key to anyone in chat.

Use these exact names:

| Item | Name |
| --- | --- |
| Bundle id | `com.laytons.taxi` |
| Provisioning profile | `Laytons Taxi` |
| App name in App Store Connect | `Laytons Taxi` |
| SKU | `laytons-taxi` |

Signing files stay in `C:\Users\ALI\laytons-ios-signing`, outside the git project.

### Apple Developer

1. Open [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources). Copy the **Team ID** from Membership details.
2. Identifiers → App IDs → register an explicit App ID, `com.laytons.taxi`.
3. On the laptop, in PowerShell, create a certificate request. Replace the email with the Apple ID email:

```powershell
New-Item -ItemType Directory -Force C:\Users\ALI\laytons-ios-signing | Out-Null
cd C:\Users\ALI\laytons-ios-signing
& "C:\Program Files\Git\usr\bin\openssl.exe" req -new -newkey rsa:2048 -nodes -keyout distribution.key -out distribution.csr -subj "/emailAddress=you@example.com/CN=Laytons Taxi Distribution/C=CA"
```

4. Certificates → add **Apple Distribution** → upload `distribution.csr` → download `distribution.cer` into the same folder.
5. Turn that certificate and the private key into a `.p12`. Choose a password and keep it:

```powershell
cd C:\Users\ALI\laytons-ios-signing
& "C:\Program Files\Git\usr\bin\openssl.exe" x509 -in distribution.cer -inform DER -out distribution.pem -outform PEM
& "C:\Program Files\Git\usr\bin\openssl.exe" pkcs12 -export -inkey distribution.key -in distribution.pem -out distribution.p12 -passout pass:YOUR_PASSWORD
```

6. Profiles → add an **App Store Connect** profile named exactly `Laytons Taxi`. Choose the `com.laytons.taxi` App ID and the certificate from step 4. Download the `.mobileprovision` file into the same folder.

### App Store Connect

1. [App Store Connect](https://appstoreconnect.apple.com/apps) → New App → iOS. Name `Laytons Taxi`, bundle id `com.laytons.taxi`, SKU `laytons-taxi`. The TestFlight workflow writes the missing Test Information (beta description and feedback email `admin@laytonstaxi.com`) before it uploads. Change that email later under the app’s TestFlight → Test Information page.
2. Users and Access → Integrations → App Store Connect API → generate a key with the **App Manager** role. Download the `.p8` file once. Copy the Key ID and the Issuer ID.

### GitHub secrets

Open [the repository secrets page](https://github.com/nsctechsol/Laytons-Taxi-App/settings/secrets/actions) and add:

| Secret | Value |
| --- | --- |
| `IOS_TEAM_ID` | Team ID |
| `IOS_DIST_P12_PASSWORD` | Password chosen for the `.p12` |
| `IOS_DIST_P12_BASE64` | One-line base64 of `distribution.p12` |
| `IOS_PROVISIONING_PROFILE_BASE64` | One-line base64 of the `.mobileprovision` file |
| `APPSTORE_ISSUER_ID` | Issuer ID |
| `APPSTORE_API_KEY_ID` | Key ID |
| `APPSTORE_API_PRIVATE_KEY` | Full text of the `.p8` file, including the BEGIN and END lines |

Base64 for the two files, pasted only into GitHub:

```powershell
cd C:\Users\ALI\laytons-ios-signing
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$pwd\distribution.p12")) | Set-Clipboard
```

Paste that into `IOS_DIST_P12_BASE64`, then run the same command with the `.mobileprovision` file name and paste it into `IOS_PROVISIONING_PROFILE_BASE64`.

### Run it

Actions → **iOS TestFlight** → **Run workflow** on `main`. A green run uploads build number 1 of version 1.0. Install Apple's TestFlight app on the iPhone, and add that Apple ID as an internal tester on the app's TestFlight tab.
