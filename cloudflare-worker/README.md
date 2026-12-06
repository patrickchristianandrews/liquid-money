# Free Stateless Bank-Sync Relay (Cloudflare Workers — \$0/month)

Browsers on iPhone & Android block direct cross-origin (`CORS`) API calls to Plaid and SimpleFIN.
Deploying this 65-line stateless worker on **Cloudflare's free tier** (100,000 requests/day, **\$0/month**, zero database, zero logs) enables **live bank logins (SimpleFIN Bridge & Plaid Link)** directly from the Liquid Money phone PWA!

## 60-Second Setup (No Terminal Required)
1. Sign in to **https://dash.cloudflare.com** (free account).
2. Click **Workers & Pages → Create → Create Worker**.
3. Name it `liquid-money-relay` and click **Deploy**.
4. Click **Edit code**, paste the entire contents of `bank-relay.js`, and click **Deploy**.
5. Copy your new worker URL (e.g., `https://liquid-money-relay.<your-subdomain>.workers.dev`).
6. Open **Liquid Money → Connect Banks**, paste your Relay URL into **Live Bank Login Setup**, and tap **Save Relay URL**.

You can now sign into **16,000+ banks** via **SimpleFIN Bridge** or **Plaid Link** straight from your phone while keeping 100% of your financial vault encrypted locally on your own device!
