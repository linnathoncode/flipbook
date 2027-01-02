<p align="center">
  <img src="public/icons/128.png" alt="flipbook" width="64" height="64" />
</p>

<h1 align="center">flipbook</h1>

<p align="center">
  A local Chrome extension and Android app that tracks your CSFloat flips, holds, and profit after fees.
</p>

### Flips

![flipbook Flips sheet](docs/flips-light.png)

Pairs every CSFloat sale with its buy and shows your profit after fees. Trade holds, listings and current prices are in the same row. For an item you have listed, it shows the profit to expect if it sells at your asking price, after the fee.

### Holds

![flipbook Holds sheet](docs/holds-light.png)

Keeps long-term holds out of your Flips totals and shows what they're worth now and what you'd make selling them.

### Analytics

![flipbook Analytics dashboard](docs/analytics-light.png)

Shows where your money is tied up and what flips best, by price, wear, type, float, collection and hold time.

### Buy next

Recommends items to put buy orders on or to snipe, with a price and the reason for each. It starts from what you've flipped well, counting few or old flips for less, then checks what copies really sold for on CSFloat, what buyers offer, and whether the price is falling. Prices are only checked when you press **Check prices**, and you place the orders yourself.

### Dropped buy orders

When someone sells into your buy order and the sale is then cancelled, CSFloat doesn't give the order back. flipbook compares your open orders on every sync, and when one went missing because of a cancelled or failed sale, it sends a browser notification and shows a button that places the same order again.

- It only speaks up when a cancelled purchase of that item, at that price, explains the missing order. Orders you delete or edit, orders that expire and orders that were really filled are left alone.
- Nothing is ever placed without your press, and never twice: flipbook looks at your open orders first, and if CSFloat's answer gets lost it waits for the next sync instead of trying again.
- It has to have seen the order open in at least one sync. Orders with their own conditions, like a float range, are reported but have to be put back on CSFloat.
- On Android there's no notification, because flipbook only syncs there while it's open. The button is the same.

### Android

<img src="docs/android-dark.png" alt="flipbook on Android, showing the Flips sheet with sample data" width="300" />

The same journal in an app of its own, with three tabs:

- **Today** opens on what changed since you last looked: sales, unlocks, buys and new listings, newest first. Dropped buy orders and sales that need their buy are on top, and what unlocks next is below. Pull down to sync.
- **Items** has your open and sold items, Holds, Other and your own folders. Tap one for its story from buy to sale, or hold it to pick several and move them.
- **Profit** shows what you made each week or month, what pays best, and where your money is now.

Settings is the gear on Today. Buy next and the spreadsheet export are at the bottom of it.

## How it connects to CSFloat

flipbook reads your trades through your own CSFloat login: the tab you have open in Chrome, or a sign-in inside the Android app. It only reads, except when you press the button that puts a dropped buy order back. It never asks for an API key, and keeps your journal on your device.

Trades sync on every device, but folders, rules, hand-made matches and your seller fee don't. To copy those over, use **Settings → Download backup** on one device and **Import backup** on the other.

## Backups

In the browser, nothing is backed up by itself: use **Settings → Download backup** now and then.

On Android, at most once a day when something changed, flipbook saves a backup file to a `flipbook backups` folder in the phone's Download folder. It keeps the last five and only ever deletes files it wrote itself. A nearly empty journal never replaces a fuller backup.

> Removing the extension or the app deletes its journal, but not your backup files. To get everything back, install flipbook again and use **Settings → Import backup**.

Use **Download backup** before you remove flipbook on purpose. **Settings → Restore a copy** puts the journal back to how it was before an import, or on Android also to an earlier day.

If your browser asks where to save each file, it may ask for these too.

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

To try a branch without touching the app you use, run `./gradlew assemblePreview` instead. It installs as **flipbook preview**, next to the real one, with its own journal and sign-in.

## Update

```sh
git pull
npm install
npm run build
```

Then click the reload arrow on flipbook in `chrome://extensions`. Your journal is kept.

### On Android

The app updates itself from this repo's [releases](https://github.com/linnathoncode/flipbook/releases). When you open it, it asks GitHub for a newer version, at most once an hour. If there is one, a yellow dot shows on **Settings**, and **Update** is at the top of that page. Nothing is downloaded before you press it.

The first time, Android asks you to allow flipbook to install apps. After that it installs the update and closes the app. On Android 12 and newer it usually does that without asking again. Your journal and your CSFloat sign-in stay.

An update has to be signed with the same key as the app you have. If you built the app yourself, its key is your computer's, so build the new version on the same computer and install it over the old one.

### Publishing an Android update

1. Raise `version` in `package.json` (the extension and the app share it) and commit.
2. With `JAVA_HOME` and `ANDROID_HOME` set as above, run `npm run release:android`. It builds the APK, checks its version and key, and prints the `gh release create` command.
3. Run that command. It makes the tag and publishes the APK, for anyone to download.

Build it on the same computer each time. The app is signed with that computer's debug key, `.android/debug.keystore` in your home folder. **Back that file up:** without it, no phone can update, only uninstall and start over.

## Credits

Skin float ranges come from [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API) (MIT). Not affiliated with CSFloat or Valve.
