<p align="center">
  <img src="public/icons/128.png" alt="flipbook" width="64" height="64" />
</p>

<h1 align="center">flipbook</h1>

<p align="center">
  A local Chrome extension and Android app that tracks your CSFloat flips, holds, and profit after fees.
</p>

### Flips

![flipbook Flips sheet](docs/flips-light.png)

Pairs every CSFloat sale with its buy and shows your profit after fees. Trade holds, listings and current prices are in the same row.

### Holds

![flipbook Holds sheet](docs/holds-light.png)

Keeps long-term holds out of your Flips totals and shows what they're worth now and what you'd make selling them.

### Analytics

![flipbook Analytics dashboard](docs/analytics-light.png)

Shows where your money is tied up and what flips best, by price, wear, type, float, collection and hold time.

### Android

<img src="docs/android-dark.png" alt="flipbook on Android, showing the Flips sheet with sample data" width="300" />

The same journal, laid out for a phone.

## How it connects to CSFloat

flipbook reads your trades through your own CSFloat login: the tab you have open in Chrome, or a sign-in inside the Android app. It only reads, never asks for an API key, and keeps your journal on your device.

> Removing the extension or the app deletes its journal. To keep it, use **Settings → Download backup** first.

Trades sync on every device, but folders, rules and hand-made matches don't. To copy those over, download a backup in Settings on one device and import it on the other.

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

There's no ready-made download, so you build the app yourself. You need Android 8 or newer, [Node.js](https://nodejs.org) 24+ and [Android Studio](https://developer.android.com/studio). Set `JAVA_HOME` to Android Studio's `jbr` folder and `ANDROID_HOME` to your Android SDK, then run this in the `flipbook` folder:

```sh
npm install
npm run android:sync
cd android
./gradlew assembleRelease
```

1. Copy `android/app/build/outputs/apk/release/app-release.apk` to your phone and open it.
2. Tap **Sign in to CSFloat**, sign in through Steam, then tap **Done** to sync.

## Update

```sh
git pull
npm install
npm run build
```

Then click the reload arrow on flipbook in `chrome://extensions`. For Android, build the APK again on the same computer and install it over the old one. Your journal is kept either way.

## Credits

Skin float ranges come from [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API) (MIT). Not affiliated with CSFloat or Valve.
