# Deploy Hit or Stay: BlackPoker (free)

This project is a static browser game. Cloudflare **Workers Static Assets** serves the files from this folder (`wrangler.jsonc`).

## Test locally (no install)

```powershell
cd C:\Users\someone\hit-or-stay-blackpoker
py -m http.server 8765
```

Open **http://127.0.0.1:8765/**

## Option 2 — GitHub + Cloudflare Dashboard

### 1. Put the code on GitHub

If you already created a repo and uploaded files, skip to step 2.

Otherwise:

1. Go to [github.com/new](https://github.com/new)
2. Name it `hit-or-stay-blackpoker` (no README if you will upload files)
3. **Add file → Upload files** and upload everything in this folder:

   - `index.html`, `styles.css`, `app.js`, `engine.js`, `ai.js`, `avatar.js`, `motion.js`, `sim.js`
   - `wrangler.jsonc`, `.assetsignore`, `package.json`, `DEPLOY.md`

4. Commit

Files listed in `.assetsignore` are not published to the live site (for example `sim.js`, `package.json`).

### 2. Import into Cloudflare

1. Sign in at [dash.cloudflare.com](https://dash.cloudflare.com/) (free account)
2. **Workers & Pages** → **Create**
3. Choose **Import a repository** (Workers)
4. Connect GitHub if prompted and select `hit-or-stay-blackpoker`
5. Build command: leave **empty** (no build step)
6. **Save and Deploy**

Cloudflare reads `wrangler.jsonc` and deploys the static assets.

### 3. Your live URL

After deploy, Cloudflare shows a URL like:

`https://hit-or-stay-blackpoker.<your-subdomain>.workers.dev`

You can rename the subdomain under the Worker’s **Settings**.

## Optional — CLI deploy (needs Node.js)

1. Install [Node.js LTS](https://nodejs.org/)
2. In this folder:

```powershell
npm install
npx wrangler login
npm run deploy
```

## Multiplayer (later)

Real-time multiplayer needs a server (for example Cloudflare **Durable Objects** + WebSockets). This deploy is only the single-player demo.