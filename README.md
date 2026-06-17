# Jarvis

Your personal command center, packaged as a real, installable web app.

This is the dashboard you built, wrapped in a deployable project:

- **Vite + React** app (`src/App.jsx` is the whole dashboard, unchanged).
- A **serverless AI proxy** (`api/ai.js`) that keeps your Anthropic key on the
  server — the browser never sees it.
- A **PWA** (manifest + service worker + icons) so you can install it to your
  phone's home screen and open it offline.

Your data lives **on your device** (IndexedDB). Nothing is uploaded anywhere
except the AI requests, which go to your proxy and on to Anthropic.

---

## 1. Run it locally

You need [Node.js](https://nodejs.org) 18+ installed.

```bash
npm install
npm run dev
```

Open the URL it prints (usually http://localhost:5173).

> The AI features (coach, food photo, skin score, day-template, coach ratings)
> need the proxy, which only runs once deployed (or via `vercel dev`, see below).
> **Everything else — calculators, logging, schedule, money, habits — works
> fully offline with no key.**

To test the AI features locally, install the Vercel CLI and run `vercel dev`
with your key set (see below); it serves both the app and the `/api` function.

---

## 2. Deploy it (free, ~5 minutes)

Easiest path is **Vercel**:

1. Put this folder in a GitHub repo (or run `npx vercel` from here).
2. On [vercel.com](https://vercel.com), **New Project → import the repo.**
   Vercel auto-detects Vite and the `/api` function — no config needed.
3. In **Project → Settings → Environment Variables**, add:

   | Name | Value |
   |------|-------|
   | `ANTHROPIC_API_KEY` | your key from console.anthropic.com |

4. **Deploy.** You'll get a `https://your-app.vercel.app` URL.

That's the whole thing. Open the URL on your phone → browser menu →
**Add to Home Screen**, and it installs like a native app, icon and all.

### Netlify / Cloudflare instead?

The app is identical; only the proxy handler signature differs:

- **Netlify:** move `api/ai.js` to `netlify/functions/ai.js` and export a
  `handler(event)` that returns `{ statusCode, body }`. Set the same env var.
- **Cloudflare Pages:** put it in `functions/api/ai.js` as
  `export async function onRequestPost({ request, env }) { ... }` and read
  `env.ANTHROPIC_API_KEY`.

The forwarding logic (attach `x-api-key` + `anthropic-version`, POST the body to
`https://api.anthropic.com/v1/messages`) is the same everywhere.

---

## 3. Notes

- **Model:** the app requests `claude-sonnet-4-6`. Change it in `src/App.jsx`
  (search `aiModel`) if you want a different one.
- **Cost:** each AI call costs a small amount of Anthropic API usage. The
  non-AI features are free to run.
- **Privacy:** data is local to each browser/device. There is no sync between
  devices yet — that would need a database + login (a later step).
- **Updating the dashboard:** `src/App.jsx` is the same file you've been
  iterating on. Replace it with a newer version any time and redeploy.

---

## Project layout

```
jarvis-app/
├── api/ai.js              serverless Anthropic proxy (holds the key)
├── public/
│   ├── manifest.webmanifest
│   ├── sw.js              offline service worker
│   └── icon-*.png         app icons
├── src/
│   ├── App.jsx            the dashboard (your artifact)
│   └── main.jsx           entry: points AI at the proxy, registers the SW
├── index.html
├── vite.config.js
└── package.json
```
