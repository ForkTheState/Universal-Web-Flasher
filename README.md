# ForkTheState Universal Web Flasher

A browser-based ESP32 USB WebSerial flasher for all `ForkTheState` firmware projects, hosted on **GitHub Pages** with a lightweight **Cloudflare Worker** CORS proxy for streaming GitHub Release `.bin` files.

## How It Works

1. **Auto-Discovery & Pages Deploy (`.github/workflows/sync-catalog.yml`)**  
   On every push to `main`, firmware release webhook (`repository_dispatch`), or manual **Run workflow**, `scripts/sync_catalog.py` scans public repositories under `ForkTheState`, builds `data/catalog.json` inside the runner, and deploys directly to GitHub Pages via `actions/deploy-pages` — without committing generated files back to `main` or storing any binaries.
2. **Static UI on GitHub Pages (`index.html`, `assets/app.js`)**  
   Reads `data/catalog.json` so visitors can browse all projects, every historical release, release notes, and direct OTA/factory downloads without hitting GitHub's API rate limits.
3. **Cloudflare Worker Proxy (`worker/src/index.js`)**  
   Streams `.bin` assets from `https://github.com/ForkTheState/<repo>/releases/download/...` with CORS headers so `esptool-js` can flash directly over USB WebSerial.
4. **NVS Preservation (`assets/partition-table.js`)**  
   Parses each factory binary's embedded ESP-IDF partition table in the browser and slices around `nvs` / `nvs_keys` partitions by default so existing Wi-Fi credentials and device settings survive firmware updates.

---

## Initial Setup Checklist

### 1. Push & Enable GitHub Pages
1. Push this repository to `ForkTheState/Universal-Web-Flasher` (`main` branch).
2. In GitHub, open **Settings → Pages**:
   - **Source**: `GitHub Actions`
3. Your flasher will be live at `https://forkthestate.github.io/Universal-Web-Flasher/`.

### 2. Deploy the Cloudflare Worker
Follow [`worker/README.md`](worker/README.md) (takes ~2 minutes in the Cloudflare Dashboard or via `npx wrangler deploy`), then paste your Worker URL into [`config.json`](config.json):

```json
"worker_proxy_url": "https://forkthestate-web-flasher-proxy.<your-subdomain>.workers.dev"
```

*(You can also test a Worker URL in the browser at any time using the **Proxy** button in the top-right corner of the page.)*

---

## Adding or Updating Firmware Projects

### Automatic Discovery
With `"mode": "auto"` in [`config.json`](config.json), **any public non-fork, non-archived repository** under `ForkTheState` that publishes a GitHub Release containing ESP32 `.bin` assets is automatically included on the next sync.

- **Recognized chip names in `.bin` filenames**: `esp32`, `esp32s2`, `esp32s3`, `esp32c2`, `esp32c3`, `esp32c5`, `esp32c6`, `esp32h2`, `esp32p4`.
- **Factory / USB images**: `*-factory-default.bin` (recommended standard; also supports `*-merged.bin`, `*-factory.bin`, `*-full.bin`, `*-combined.bin`).
- **OTA images**: `*-ota.bin`, `*-app.bin`.
- **Opt out a repo**: Add the GitHub topic `no-web-flasher` to the repository (or add its name to `discovery.exclude_repos` in `config.json`).
- **Topic-only mode**: If you prefer explicit opt-in later, change `discovery.mode` in `config.json` from `"auto"` to `"topic"` and add the `web-flasher` topic to the repos you want listed.

### Optional Per-Repo Metadata (`flasher.json`)
A project repository can optionally include a `flasher.json` in its root directory to customize how it appears in the Universal Web Flasher:

```json
{
  "name": "Blue Poison",
  "description": "ESP32 Bluetooth packet recorder and replay tool.",
  "dedicated_flasher_url": "",
  "dedicated_flasher_label": ""
}
```

### Automatic Updates on Release (Webhook in Firmware Repos)
`.github/workflows/sync-catalog.yml` runs on push to `main`, manual `workflow_dispatch`, and `repository_dispatch` (`firmware-released`). To trigger an automatic catalog rebuild & Pages deploy whenever a firmware repo publishes a release, create a fine-grained Personal Access Token with **Contents: Read and write** on `Universal-Web-Flasher`, save it as `UNIVERSAL_WEB_FLASHER_DISPATCH_TOKEN` in the firmware repo's Actions secrets, and add this step to its release workflow:

```yaml
- name: Notify Universal Web Flasher
  env:
    DISPATCH_TOKEN: ${{ secrets.UNIVERSAL_WEB_FLASHER_DISPATCH_TOKEN }}
  run: |
    if [[ -n "${DISPATCH_TOKEN}" ]]; then
      curl -fsSL -X POST \
        -H "Accept: application/vnd.github+json" \
        -H "Authorization: Bearer ${DISPATCH_TOKEN}" \
        -H "X-GitHub-Api-Version: 2022-11-28" \
        "https://api.github.com/repos/ForkTheState/Universal-Web-Flasher/dispatches" \
        -d '{"event_type":"firmware-released"}'
    fi
```

### Deep-Linking from Project READMEs
You can link directly to a specific project, release, or chip:
- `https://forkthestate.github.io/Universal-Web-Flasher/?project=Blue-Poison`
- `https://forkthestate.github.io/Universal-Web-Flasher/?project=Fleet-Sniffer&tag=3.0.1&target=esp32s3`

---

## Local Development

```bash
# Generate data/catalog.json locally (gitignored)
python3 scripts/sync_catalog.py

# Serve locally (WebSerial works on http://localhost)
python3 -m http.server 8080
```

Open `http://localhost:8080` in Chrome or Edge.
