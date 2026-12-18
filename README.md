<p align="center">
  <img src="public/icons/128.png" alt="flipbook" width="64" height="64" />
</p>

<h1 align="center">flipbook</h1>

<p align="center">
  A local Chrome extension that tracks your CSFloat flips, holds, and profit after fees.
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

## How it connects to CSFloat

flipbook reads your trades through the **CSFloat tab you're already logged in to**. It never sees your password, never asks for an API key, and sends nothing to any external server. Everything stays in your browser on your computer.

> Removing the extension deletes your local journal — export to `.xlsx` first if you want a backup.

## Install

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

## Update

```sh
git pull
npm install
npm run build
```

Then click the reload arrow on flipbook in `chrome://extensions`. Your journal is kept.

## Credits

Skin float ranges come from [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API) (MIT). Not affiliated with CSFloat or Valve.
