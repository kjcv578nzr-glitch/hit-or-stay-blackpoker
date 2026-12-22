# Hit or Stay: BlackPoker

Live: https://hit-or-stay-blackpoker.kjcv578nzr.workers.dev

## Layout

- `public/` is the website: `index.html`, `styles.css`, `app.js` (UI), `engine.js` (rules), `ai.js` (bots), `avatar.js`, `motion.js`, `net.js` (online client).
- `worker/index.js` is the multiplayer server. A `Room` Durable Object per table runs `engine.js`, holds the deck and hole cards, and sends each player only what they may see. A `Lobby` Durable Object lists public tables.
- `sim.js` runs rule checks and 35 simulated matches.

## Run locally

```powershell
cd C:\Users\someone\hit-or-stay-blackpoker
npm install
npm test          # rules check
npm run dev       # site + multiplayer server on http://127.0.0.1:8787
```

## Deploy

Pushing to `main` on GitHub deploys automatically. Cloudflare runs `npx wrangler deploy`, which reads `wrangler.jsonc`.

```powershell
git add -A
git commit -m "Describe the change"
git push
```

## Online play

- Create a private room (share the 5-letter code or the invite link) or a public table (listed under Open tables).
- The host picks seats (3 to 5), chips, and visibility, then starts. Empty seats are filled with bots.
- In a public room, if no other players join within 10 minutes, bots automatically fill the empty seats and start the game.
- Each turn has a 30 second clock. When it runs out, the server reveals a card, checks or folds, or stays for that player. Disconnected players get 8 seconds.
- Showdowns advance to the next round after 7 seconds. After the match ends, the host can start a rematch.
- Players are guests: a name, avatar, and a random id saved in the browser. Reopening the same link rejoins the same seat.
