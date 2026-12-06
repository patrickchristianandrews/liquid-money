# Free Stateless Bank-Sync Relay (Cloudflare Workers — \$0/month)

Enables **\$0/month live persistent bank logins** directly from your Liquid Money phone PWA via **Teller.io (100 FREE live U.S. bank connections — Chase, BofA, Citi, Capital One, Amex, Wells Fargo, etc.)**, plus optional Plaid Link & SimpleFIN Bridge!

This 95-line worker is **100% stateless**: it stores **zero database, zero user credentials, and zero logs** — it simply adds CORS headers (and Teller's free mTLS client cert if bound).

---

## Step 1: Get Your Free Teller Account (100 Live U.S. Banks — \$0/mo)
1. Go to **https://teller.io** and sign up for a free Developer account (no credit card required).
2. In your Teller dashboard, copy your **Application ID** (starts with `app_...`) and download your **Client Certificate (`certificate.pem`) & Private Key (`private_key.pem`)**.

## Step 2: Deploy This Free Worker on Cloudflare (\$0/mo · 100,000 req/day)
1. Sign in to **https://dash.cloudflare.com** (free account).
2. Click **Workers & Pages → Create → Create Worker**, name it `liquid-money-relay`, click **Deploy**, then **Edit code** and paste `bank-relay.js` → **Deploy**.
3. *(Required for Teller live "development" banks — skipped for "sandbox")*: Upload your Teller mTLS cert to Cloudflare using `wrangler`:
   ```bash
   npx wrangler mtls-certificate upload --cert certificate.pem --key private_key.pem --name teller-cert
   ```
   Then attach it to your worker as an **mTLS Certificate Binding** named **`TELLER_CERT`**.
4. Copy your worker URL (e.g., `https://liquid-money-relay.<your-name>.workers.dev`).

## Step 3: Connect Once in Liquid Money
1. Open **Liquid Money → Connect Banks**.
2. Paste your Relay URL into **Live Bank Login Setup** and save.
3. Paste your **Teller Application ID** (`app_...`) under **Teller Connect (\$0 Free)** and tap **Save**.
4. Tap **Chase, Citi, Bank of America, Amex, Capital One**, or **Connect Bank via Teller** → sign in ONCE → your encrypted connection stays active permanently and **auto-refreshes every time you reopen the app**!
