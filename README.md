# My Wealth

Phone web app (PWA). All entries stay in the phone's browser storage. No bank or broker connection.

## Install
1. Put these files on any static HTTPS host (GitHub Pages, Netlify Drop, Cloudflare Pages, your own server).
2. Open the address on the phone.
3. iPhone (Safari): Share > Add to Home Screen. Android (Chrome): menu > Install app.

Local test: `python3 -m http.server 8000`, then open http://localhost:8000

## Prices
Crypto: pick a coin, CoinGecko gives the price (no key). ETF/stocks: enter the ticker; needs a free Alpha Vantage key (25 requests a day, end of day) or a Finnhub key (US only). Prices update when the app is opened.

Property: "Save and estimate price with AI" sends type, location, sizes and features (not the name or your other data) to Anthropic with your own API key. The model searches the web and returns a range; you decide whether to use it. It costs money per estimate and is not an appraisal.

## Lock
Settings > App lock. AES-GCM encryption; the key is protected by your PIN (PBKDF2) and optionally by fingerprint/face (WebAuthn PRF, needs a recent phone and browser). A forgotten PIN cannot be recovered. A short numeric PIN can be guessed by someone who holds a copy of the data, so use a passphrase for real protection.

## Backup
A web app cannot run while closed. On the chosen schedule it saves an in-app copy when opened and reminds you to save a file (share to Drive, iCloud, etc.). In-app copies are lost if browser data is cleared; files are not.

## Updating
Upload the new files over the old ones at the same address. Your data stays. Export a backup first.
