# Publish Liquid Money for Free ($0/mo · Zero Server · Zero App Store Fees)

The **`dist-static/`** folder is a 100% self-contained, serverless Progressive Web App (PWA).
Every user's financial vault is encrypted (`AES-256-GCM` + `PBKDF2-SHA256`) and stored **strictly on their own phone or computer** (IndexedDB + WebAssembly SQLite). There is **no backend server** to maintain, **no database** on your end, and **no Apple/Google App Store fees or approvals**.

---

## Option 1 (Easiest — 30 Seconds, Drag & Drop): Cloudflare Pages ($0/mo)
1. Create a free account at **https://dash.cloudflare.com**.
2. In the sidebar, click **Workers & Pages → Create → Pages → Upload assets**.
3. Give your project a name (for example, `liquid-money`) and drag-and-drop the **`dist-static`** folder from this project.
4. Click **Deploy site**.
5. Share your new HTTPS link (e.g., `https://liquid-money.pages.dev`) with anyone!

---

## Option 2: GitHub Pages ($0/mo)
1. Push this project to a GitHub repository (or upload the contents of `dist-static/` to a repo's `main` branch or `gh-pages` branch).
2. In GitHub, go to **Settings → Pages → Build and deployment → Deploy from branch** and choose the branch containing the `dist-static/` files.
3. Share your `https://<your-username>.github.io/<repo-name>/` link.

---

## How End Users Install It (Zero Tech Skills Needed)
- **iPhone / iPad**: Open the link in **Safari** → tap **Share** (square with arrow) → **Add to Home Screen** → **Add**.
- **Android**: Open the link in **Chrome** → tap **Install App** (or ⋮ menu → **Install App**).
- **Windows / Mac**: Open the link in **Chrome** or **Edge** → click the **Install** icon in the address bar.

Once installed, Liquid Money works **indefinitely offline** on their device!

---

## How to Push Updates (Tax Rate Changes, New Features, Bug Fixes)
- **Tax Rate / IRS Bracket / State Tax Changes**:
  Edit `client/public/rules/tax-tables.json` (or `dist-static/rules/tax-tables.json`), bump `rulesVersion` (e.g., `"2027.1"`), rebuild with `npm run build:static`, and re-upload `dist-static/`. Every user's app picks up the new tax rules automatically when they open the app or tap **Check Tax Updates** — without ever touching their private vault.
- **App Enhancements & New Features**:
  Update `client/public/rules/release.json`, run `npm run build:static`, and re-upload `dist-static/`. The PWA Service Worker automatically updates every user's installed app on their next visit.
