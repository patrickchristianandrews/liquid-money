# 💧 Liquid Money
### *Because money is constantly flowing.*

**Liquid Money** is a completely private, encrypted personal finance app that runs **100% on your own phone or computer** — with **no cloud servers storing your finances, no subscription fees, no ads, and no App Store required**.

Use it privately just for yourself, or share a device with separate, isolated encrypted vaults for each person.

---

## 📱 How to Install Liquid Money (No Tech Skills Needed!)

Liquid Money installs directly from your web browser as a full-screen app (**Progressive Web App**) — **\$0, no Apple App Store or Google Play required**, and once installed it keeps working **indefinitely offline**.

> ### 👉 **Open & Install Liquid Money Free:** [https://patrickchristianandrews.github.io/liquid-money/](https://patrickchristianandrews.github.io/liquid-money/)
> *(Zero server · Zero App Store fees · Works offline forever on your phone or computer)*

### 🍎 iPhone & iPad (3 Easy Taps)
1. Open the Liquid Money link in **Safari** *(must be Safari on iPhone/iPad)*.
2. Tap the **Share** button (the square with an arrow pointing up at the bottom of your screen).
3. Scroll down, tap **Add to Home Screen**, then tap **Add**.
4. Open **Liquid Money** right from your Home Screen — it runs full-screen like any native app!

### 🤖 Android Phones & Tablets
1. Open the Liquid Money link in **Chrome**.
2. Tap the **Install Liquid Money** banner at the bottom (or tap the **⋮** menu in the top-right corner → **Install app**).
3. Tap **Install** — the Liquid Money icon appears right on your home screen.

### 💻 Windows & macOS (Desktop App)
1. Open the Liquid Money link in **Google Chrome** or **Microsoft Edge**.
2. Click the **Install** icon (computer with a downward arrow) on the right side of the address bar, or open the browser menu → **Install Liquid Money**.
3. Click **Install** — Liquid Money now opens in its own standalone desktop window and appears in your Start Menu / Applications folder.

### 🐧 Linux
1. Open the Liquid Money link in **Chrome**, **Chromium**, or **Brave**.
2. Click the **Install** icon in the address bar (or Menu → **Save and Share → Install Liquid Money**).

---

## 🔒 Why Liquid Money Is More Private & Secure Than Other Finance Apps

Most popular budgeting apps store your bank credentials, balances, and every single transaction on company cloud servers—and often monetize your spending habits with credit card ads or data brokers.

**Liquid Money works differently:**
- **100% On-Device Encrypted Vault**: Your database (SQLite) is encrypted directly on your device with **AES-256-GCM** using a key derived from your passphrase (**PBKDF2-SHA256, 310,000 iterations** in browser mode / **scrypt** in desktop/local server mode).
- **Zero Cloud Tracking & Zero Data Transmission**: Your financial data never leaves your phone or computer. There is no Liquid Money company server reading your balances or transactions.
- **Individual or Private Multi-User**: Use it solo, or let a partner/family member create their own separate encrypted vault with their own passphrase — nobody can ever view someone else's data.
- **Encrypted Portable Backups (`.vlvault`)**: Export an AES-256-GCM encrypted backup file anytime to move to a new phone or keep a safe backup copy.
- **1-Click Sample Profile & Instant Clear**: Explore with built-in example data first, then click **Clear Sample Data** (or **Start Blank**) whenever you're ready to set up your real finances.

---

## 🏦 All 7 Ways to Connect Your Accounts (Choose What's Easiest!)

Liquid Money gives you **every practical option** — including **5 completely free (`$0/mo`) ways** — so you never have to pay a monthly bank-sync fee unless you want to. Once connected, live bank logins **stay connected and automatically refresh** every time you reopen the app.

| Method | Cost | How Automatic? | Best For |
| --- | --- | --- | --- |
| **1. Plaid Link (Official Bank-App OAuth)** | **\$0/mo Free Trial** *(up to 10 live U.S./CA banks)* | **Stays Connected · Auto-Refreshes on Reopen** | Signing into Chase, Citi, BofA, Capital One, Amex, Wells Fargo & brokerages through your bank's official OAuth app login screen (includes real credit limits & APRs). Free Trial at [dashboard.plaid.com/signup](https://dashboard.plaid.com/signup) (+ optional free Cloudflare Worker relay on phones; see [`cloudflare-worker/README.md`](cloudflare-worker/README.md)). |
| **2. iPhone Apple Pay Auto-Log** | **\$0/mo Forever** | **Automatic on Every Tap** | Zero-server automatic logging via iPhone's built-in **Shortcuts → Apple Pay Transaction** automation across every card in Apple Wallet. |
| **3. Android Share & Alert Auto-Log** | **\$0/mo Forever** | **Automatic on Bank Alerts / 1-Tap Share** | Built-in **Share → Liquid Money** for any bank SMS/email, OR fully automatic capture of Google Wallet / Chase / Citi / Amex push notifications via **Samsung Routines** or free **MacroDroid**. |
| **4. Smart Paste Bank Alerts** | **\$0/mo Forever** | **1-Tap Copy-Paste** | Pasting any bank SMS/email alert or copied activity lines — auto-matches the card, merchant, amount, category & skips duplicates. |
| **5. Universal CSV / OFX / QFX + Receipts** | **\$0/mo Forever** | **Works Offline With 100% of Banks** | Any U.S. bank, credit union, Apple Card, PayPal, Venmo, Cash App, Affirm, plus itemized **Amazon, Target, Costco, Walmart & Home Depot** receipts. |
| **6. SimpleFIN Bridge** | **\$1.50/mo** *(optional)* | **Stays Connected · Auto-Refreshes on Reopen** | Easiest 1-token setup covering **16,000+ U.S. & Canadian banks and brokerages** via MX (zero developer keys needed). |
| **7. Manual Accounts & Cash Tips** | **\$0/mo Forever** | **Instant Cash & Asset Tracking** | Tracking **Cash on Hand**, **Server Cash Tips**, PayPal/Venmo, BNPL, mortgages, crypto, gift cards & misc assets. |

---

## ✨ What You Can Do With Liquid Money

### 💵 Everyday Money, Cash Tips & Any External Account
- **Track Anything of Value**: Banks, credit cards, **Cash on Hand**, **PayPal**, **Venmo**, **Cash App**, **Apple Cash**, **Affirm / Klarna (BNPL)**, gift cards, real estate, vehicles, collectibles, crypto, or mortgages.
- **Built for Servers & Tipped Workers**: 1-click **`+ Log Cash Tips`** adds shift cash tips directly to Cash on Hand, includes them in your daily cycle income, and calculates how much to set aside for taxes per shift.
- **Universal Bank Statement & Receipt Import**: Import CSV / OFX / QFX files from any U.S. bank + itemized receipts from **Amazon, Target, Costco, Walmart, and Home Depot** with automatic fuzzy reconciliation.
- **Full Transaction Editor & Flexible Grouping**: Edit **every single field** of any transaction, check/uncheck rows to group or ungroup stores, and ring-fence ("isolate") planned purchases or 0% APR payment plans from everyday spending.

### 📊 Custom Spending Cycles & Daily Pace Breakdown
- Not everyone budgets from the 1st to the 31st — create **monthly custom-day** (e.g., 15th–14th), **bi-weekly paycheck**, or **custom-day** cycles.
- See **Projected Cycle Income**, **Projected Cycle Spend**, **Current Spend Left**, and a **day-by-day chart & table** comparing your **actual spend/day vs. budgeted spend/day** and safe remaining spend/day.

### 📈 Net Worth Trajectory & 5-Year Future Forecast
- Clear left Y-axis dollar scale + **60-month future Net Worth forecast** combining projected savings, sinking funds, investment compounding, cash yields, and **per-month mortgage & loan principal paydown** (automatically accelerating as interest drops).
- Interactive `+6M / +1Y / +3Y / +5Y` horizons and live "what-if" controls for monthly savings, investment return %, and extra mortgage principal.

### 🧾 Full-Vault Tax Liability Estimator (All 50 U.S. States + DC)
- Pick your state from a simple dropdown — automatically applies **State Income Tax** (including `0%` states like TX, FL, WA, NV, TN) and mandatory **State Payroll / Paid Leave / Disability taxes** (CA SDI, WA PFML, NY PFL, NJ FLI, OR Paid Leave, etc.).
- Inspects **all income & deductions across your vault**: W-2 paychecks, Cash Tips, 1099/side income, Tax-Deductible expenses, HSA/Medical, Mortgage Interest, Standard vs. Itemized Deduction, progressive **Federal brackets**, **FICA / Self-Employment tax**, **Additional Medicare (0.9%)**, **Local/City taxes**, **Capital Gains (LTCG) + NIIT (3.8%)**, and **Property Tax** — with one-click CPA CSV export.
- *Clearly marked as an **Estimate Only** for personal planning.*

### 🔔 Upcoming Bills Due, Recurring Subscriptions & Credit Health
- **Payment Reminders**: Unified view of upcoming credit card due dates, custom bills (rent, utilities, insurance, quarterly IRS taxes), and recurring subscriptions — with 1-click **Mark Paid** and optional local device alerts.
- **Credit & Wealth Tools**: **Avalanche vs. Snowball** debt payoff simulator, **Balance Transfer & Payment-Plan Advisor** with `A+`–`F` Fiscal Responsibility Ratings, **"Can I Afford This?"** checker, **0% APR promo expiration alerts**, **subscription price-creep detection**, and a **Free 3-Bureau Credit Score Hub**.

---

## 🔄 Automatic Updates (Tax Rates & New Features)

- **Tax Rate & Bracket Changes**: All Federal brackets, Standard Deductions, FICA caps, and 50-State + DC rates live in [`client/public/rules/tax-tables.json`](client/public/rules/tax-tables.json). Updating that file and pushing to `main` automatically deploys the new tax rules to every user with zero App Store review.
- **Feature Enhancements**: Every push to `main` triggers the included GitHub Actions workflow (`.github/workflows/deploy-pages.yml`) to rebuild and publish the static PWA, and users' devices automatically update in the background without touching their encrypted local vault.

---

## 🛠️ For Developers / Optional Local Node Server

```bash
# Build 100% serverless Static PWA (outputs to dist-static/)
npm run build:static

# Or run the optional local Node.js + SQLite server (supports Plaid/SimpleFIN & multi-user)
npm install
npm --prefix client install
npm run build
npm start
# Open http://127.0.0.1:4173
```

See [`DEPLOY_FREE.md`](DEPLOY_FREE.md) for 30-second drag-and-drop hosting instructions (Cloudflare Pages or GitHub Pages — \$0/mo).
