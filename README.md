<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Laytons Taxi

Ride booking, driver dispatch and a back-office console in one codebase — with
**no Google Maps, Mapbox or API keys anywhere**. The map runs on ordinary
OpenStreetMap-compatible tiles out of the box, and can switch to the
**self-hosted ATLAS engine** that ships its own data and makes no outside
requests at all. Plus a real Android app built with Capacitor.

| Surface | Route | What it does |
| --- | --- | --- |
| Customer app | `/customer` | Pick-up / drop-off search, vehicle classes, fare estimate, live driver tracking |
| Driver app | `/driver` | Sign-in, documents, online toggle, incoming requests, navigation, earnings |
| Admin console | `/admin` | Fleet & driver approvals, bookings, reports, app settings (incl. **Map & Location**) |
| Android app | `android/` | Logo splash → the same Driver flow, packaged as an APK |

Night rides follow Nova Scotia time. They run from 5:00 PM until 6:00 AM unless
the office changes both times under **Admin → Settings → Night ride hours**.
Customers can book in the morning; the pickup-time list only offers times in that
evening window. Drivers go online when the window is open. A ride that is already
underway can still be finished.

| City overview (z12) | Neighbourhoods (z13) |
| --- | --- |
| ![ATLAS map at z12](docs/images/map-doha-z12.png) | ![ATLAS map at z13](docs/images/map-doha-z13.png) |

| Street level (z15) | Blocks and buildings (z16) |
| --- | --- |
| ![ATLAS map at z15](docs/images/map-doha-z15.png) | ![ATLAS map at z16](docs/images/map-doha-z16.png) |

## The map

Two back ends behind one component (`src/map/AtlasMap.tsx`), chosen in
**Admin Console → Settings → Map & Location → Map style**:

| Style | Looks like | Needs internet | Where the data comes from |
| --- | --- | --- | --- |
| **Street map** (default) | A normal map app — real streets, buildings, labels, park and water colours | yes, on every device | Any XYZ tile server; default `https://tile.openstreetmap.org/{z}/{x}/{y}.png`, changeable to your own |
| **Self-hosted ATLAS** | Clean vector map drawn from data inside the repo | no | `server/map/data/*` shipped with the app |

Same map controls, markers, routes and popups either way — only the background
changes. Markers, ride routes and the driver's position are always yours; they
are drawn on top of the tiles, never by a third party.

Typical tile choices:

```
https://tile.openstreetmap.org/{z}/{x}/{y}.png        public OSM (default)
http://192.168.90.123:8080/tiles/{z}/{x}/{y}.png      your own tile server
https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png  OSM France / HOT style
```

The attribution line at the bottom-right of the map comes from
`map_tile_attribution` — keep the tile provider's credit there.

If a tile server refuses the requests (blocked hotlinking, no internet, wrong
URL) the map automatically falls back to the built-in ATLAS map and says so, so
a page never ends up with an empty map box. Zooming never blanks either: a tile
that has not arrived yet is covered by its already-loaded parent tile, scaled
up, until it loads.

Search, reverse geocoding, fare distance and the driver's route line still come
from the app's own index (`/api/map/search|reverse|route`), so no address is
ever sent to a third party; only the background images are downloaded.

Search results are **scoped to the country and city configured in Admin →
Settings → Map & Location**: typing *Al* in a Qatar setup lists Al Wakrah, Al
Khawr and friends, not towns in Europe. A query with no match inside the country
still falls back to worldwide results, so nothing is unreachable.

## The self-hosted map (ATLAS)

`ATLAS` renders a map from public-domain geographic data that ships with the
repo — nothing leaves your server. Set *Map style* to **Self-hosted** to use it,
which is what you want on an offline installation.

```
server/map/data/basemap.json.gz    land / lakes / rivers  (Natural Earth 1:50m)
server/map/data/cities.json.gz     99,506 populated places (GeoNames, CC BY 4.0)
server/map/data/countries.json.gz  250 country outlines
        │
        ├── server/map/store.ts   geometry store, coastline clipping, land/water tests
        ├── server/map/fabric.ts  deterministic street lattice, blocks, parks, buildings,
        │                         address index and grid routing per city
        └── server/map/index.ts   /api/map/{scene,status,cities,countries,search,reverse,route,center}
                │
                └── src/map/engine.ts + AtlasMap.tsx   canvas renderer, gestures, labels
```

* Streets, blocks, parks and buildings are generated from the selected city —
  the same model powers the address search, reverse geocoding and the router, so
  a route always follows the streets drawn on the canvas.
* The view is centred on the **city and country chosen in Admin Console →
  Settings → Map & Location**, not on a hard-coded coordinate.
* Regenerate the atlas data (optional, needs internet):

  ```bash
  node scripts/build-atlas-data.mjs
  ```

* Render a preview PNG without a browser:

  ```bash
  npx tsx scripts/render-map-preview.ts 25.2854 51.531 15 1100 700 /tmp/doha.png
  ```

## Run locally

**Prerequisites:** Node.js 20+

```bash
npm install
npm run dev          # http://localhost:3000
```

`npm run lint` type-checks the whole project, `npm run build` produces the
static bundle in `dist/`.

The server listens on `0.0.0.0` and prints both addresses at startup:

```
  on this computer   http://localhost:3000
  from this network  http://192.168.90.123:3000     <- open this on your phone
```

Default admin login is seeded by `database.sql` (phone `+10000000000`); rotate
it before going live. The app logo, name, currency and map location are all
editable from the Admin Console.

## Use it from a phone on the same Wi-Fi

1. Start the server: `npm run dev`. Take the **"from this network"** address it
   prints — that is the one the phone must use, `localhost` will not work there.
2. Allow Node.js through the computer's firewall for **private** networks
   (Windows asks the first time; if you clicked Cancel, open
   *Windows Security → Firewall & network protection → Allow an app through
   firewall*). Guest/isolated Wi-Fi blocks phone↔computer traffic; use the
   normal network.
3. Pick how the phone runs the app:

| Option | How | GPS (driver) | Notes |
| --- | --- | --- | --- |
| **Android app** (best) | Install the APK, enter the printed address on the *Connect to your server* screen | works | Secure origin, installable, no certificate warnings |
| **Phone browser** | Open `http://<lan-ip>:3000` | blocked by Chrome/Firefox | Browsers only allow GPS on `https://` or `localhost`, so the driver flow cannot go online |
| **Phone browser + HTTPS** | `npm run dev:https` → open `https://<lan-ip>:3443`, accept the certificate warning once | works | Self-signed certificate generated into `certs/` (git-ignored) |

Not loading at all? Test from the computer with the LAN address
(`http://192.168.90.123:3000`) — if that works locally but not on the phone, it
is the firewall or the Wi-Fi network, not the app.

The API accepts cross-origin calls from the packaged app
(`https://localhost`) and, in development, from any origin; add production
domains with `CORS_ORIGINS=https://taxi.example.com npm start`.

## Android app

**Build an APK without Node.js.** The download already contains everything
Gradle needs: the Capacitor libraries in `android/vendor/`, the compiled web
bundle in `android/app/src/main/assets/public/` and the generated Gradle files.

1. Unzip the download.
2. Android Studio → **Open** → the **`android`** folder (not the repository root).
3. Gradle JDK 17, wait for the sync, press **Run ▶**.

On first launch the app asks for your **server address**
(`http://192.168.1.20:3000` for a LAN server), verifies it against
`/api/map/status`, and remembers it. The **Server** button in the driver app
changes it later.

Only needed when you change the web code:

```bash
npm install
npm run android:doctor                 # optional pre-flight report
npm run android:assets                 # launcher icons + splash from public/icon.svg
VITE_API_BASE=https://your-server npm run build   # optional: bake the server in
npm run android:sync                   # copies the bundle into android/
npm run android:open                   # opens Android Studio
```

The app opens with the Laytons Taxi logo splash, then a chooser: **Customer**
or **Driver**, each with login *and* registration — one APK for both sides of
the business. The header's **Switch** button returns to the chooser at any time.
Use `node scripts/generate-android-assets.mjs path/to/your-logo.png` to bake your
own logo into the APK. Full instructions (vendored modules, signing, release
bundle, troubleshooting): [`docs/ANDROID.md`](docs/ANDROID.md).

## iOS app

The iPhone app is the same Capacitor shell as Android: one app, customer and driver, bundle id `com.laytons.taxi`. The Xcode project is in `ios/`. Compiling it needs a Mac, which GitHub Actions provides. Full steps: [`docs/IOS.md`](docs/IOS.md).

```bash
npm install
npm run ios:sync
```

## Project layout

```
server.ts                 Express API + Vite dev middleware + WebSocket dispatch
server/{auth,db,geo}.ts   OTP/JWT auth, SQLite storage, geo helpers
server/map/               ATLAS map engine (see above)
server/routes/            REST endpoints (auth, customer, driver, admin, map, files)
src/App.tsx               shell: header, routing, config bootstrap
src/app/                  splash, landing, driver phone shell
src/portals/              Customer, Driver and Admin experiences
src/map/                  canvas map renderer + map components
android/                  Capacitor Android project
ios/                      Capacitor iOS project
scripts/                  atlas data builder, map preview renderer, asset generator
docs/ANDROID.md           Android build guide
```
