<p align="center">
  <img src="public/icons/128.png" alt="flipbook" width="64" height="64" />
</p>

<h1 align="center">flipbook</h1>

<p align="center">
  A local Chrome extension and Android app that tracks your CSFloat flips, holds, and profit after fees.
</p>

### Flips

![flipbook Flips sheet](docs/flips-light.png)

Pairs every CSFloat sale with its buy, shows net profit and ROI after fees, highlights trade holds and active listings, and puts lowest list and instant-sell quotes right inside the row.

### Holds

![flipbook Holds sheet](docs/holds-light.png)

Keeps long-term holds out of your Flips totals while tracking live **Worth now** and **If sold now** values. Sold holds move straight to Flips from their row or all at once.

### Analytics

![flipbook Analytics dashboard](docs/analytics-light.png)

Shows where your capital sits (click to filter), a 90-day flip calendar, Price × Wear, Type ROI & Speed, Hold Days, Float Rank, Collections, Rarity, Variant/Sticker/Pattern edges, and Repeat Flips across 30 days, 90 days, or all time.

### Android

<img src="docs/android-dark.png" alt="flipbook on Android, showing the Flips sheet with sample data" width="300" />

The same journal, laid out for a phone: trades are cards, long-press selects them, and filters and folders slide up from the bottom. You can look around with sample data before signing in.

## How it connects to CSFloat

In Chrome, flipbook reads your trades through the **CSFloat tab you're already logged in to**. On Android, you sign in once on CSFloat's own page inside the app, and the login stays on your phone. Either way it only reads your trades, never asks for an API key, and has no server of its own: your journal stays on your device.

> Removing the extension or the app deletes its journal. Use **Settings → Download backup** first if you want to keep it.

### Moving between devices

Each device syncs trades from CSFloat by itself, but folders, rules and hand-made matches stay where you made them. To copy them over, use **Download backup** in Settings on one device and **Import backup** on the other. It's a one-time copy, not a live sync.

## Install in Chrome

Requires [Node.js](https://nodejs.org) 20+, [Git](https://git-scm.com), and Chrome (or Edge/Brave).

```sh
git clone https://github.com/linnathoncode/flipbook.git
cd flipbook
npm install
npm run build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the `dist` folder.
3. Log in to [csfloat.com](https://csfloat.com), then click the flipbook icon to sync.

## Install on Android

There is no ready-made download yet, so you build the app yourself. You need Android 8 or newer on the phone, and [Node.js](https://nodejs.org) 24+ and [Android Studio](https://developer.android.com/studio) on your computer. Set `JAVA_HOME` to Android Studio's `jbr` folder and `ANDROID_HOME` to your Android SDK, then:

```sh
npm install
npm run android:sync
cd android
./gradlew assembleRelease
```

1. Copy `android/app/build/outputs/apk/release/app-release.apk` to your phone and open it. Android asks you to allow installs from that source.
2. Open flipbook, tap **Sign in to CSFloat**, and sign in through Steam.
3. Back on CSFloat, tap **Done** to sync.

Installing a newer build over the old one keeps your journal, as long as both were built on the same computer.

## Update

```sh
git pull
npm install
npm run build
```

Then click the reload arrow on flipbook in `chrome://extensions`. Your journal is kept. For Android, build and install the APK again.

## Credits

Skin float ranges come from [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API) (MIT). Not affiliated with CSFloat or Valve.
