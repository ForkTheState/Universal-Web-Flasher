# Cloudflare Worker Firmware Proxy

GitHub Pages cannot `fetch()` GitHub Release `.bin` URLs directly in the browser because `objects.githubusercontent.com` does not send CORS headers (`Access-Control-Allow-Origin`).

This tiny Cloudflare Worker acts as a locked-down CORS pass-through for `ForkTheState` release `.bin` files. It only allows `GET` / `HEAD` requests matching:

```text
/<owner>/<repo>/releases/download/<tag>/<file>.bin
```

where `<owner>` is in `ALLOWED_OWNERS` (default: `ForkTheState`). Everything else returns `403 Forbidden`.

---

## Option A: Deploy via Cloudflare Dashboard (No CLI required)

1. Sign in to the [Cloudflare Dashboard](https://dash.cloudflare.com/) and go to **Workers & Pages**.
2. Click **Create** → **Create Worker** (or **Start with Hello World!**).
3. Name it `forkthestate-web-flasher-proxy` and click **Deploy**.
4. Click **Edit code**, replace the entire file with the contents of [`src/index.js`](src/index.js), and click **Deploy**.
5. *(Optional)* Under **Settings → Variables and Secrets**, add:
   - `ALLOWED_OWNERS` = `ForkTheState`
   - `ALLOWED_ORIGIN` = `https://forkthestate.github.io` (or `*` while testing locally)
6. Copy your Worker URL (for example `https://forkthestate-web-flasher-proxy.<your-subdomain>.workers.dev`).

---

## Option B: Deploy via Wrangler CLI

From this `worker/` directory:

```bash
npx wrangler login
npx wrangler deploy
```

Wrangler reads [`wrangler.toml`](wrangler.toml) and prints your deployed `https://forkthestate-web-flasher-proxy.<subdomain>.workers.dev` URL.

---

## Connect the Worker to Universal Web Flasher

1. Open `https://<your-worker-url>/health` in your browser and confirm it returns:
   ```json
   {"ok":true,"service":"forkthestate-web-flasher-proxy","allowed_owners":["forkthestate"]}
   ```
2. Paste your Worker URL into [`../config.json`](../config.json) under `"worker_proxy_url"`:
   ```json
   "worker_proxy_url": "https://forkthestate-web-flasher-proxy.<your-subdomain>.workers.dev"
   ```
3. Commit and push `config.json`.
   *(Tip: You can also test a Worker URL temporarily in the browser using the **Proxy Settings** button in the web flasher UI without editing `config.json`.)*
