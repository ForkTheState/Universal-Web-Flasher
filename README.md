# ForkTheState Universal Web Flasher

A browser-based ESP32 USB WebSerial flasher for all `ForkTheState` firmware projects, hosted on **GitHub Pages** with a lightweight **Cloudflare Worker** CORS proxy for streaming GitHub Release `.bin` files.

## How It Works

1. **Auto-Discovery & Catalog Sync (`.github/workflows/sync-catalog.yml`)**  
   Every 30 minutes (or instantly via `repository_dispatch`), `scripts/sync_catalog.py` scans public repositories under `ForkTheState`, finds every published ESP32 firmware release (`.bin` assets), and updates [`data/catalog.json`](data/catalog.json) — without storing any binaries in this repo.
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
   - **Source**: `Deploy from a branch`
   - **Branch**: `main` / `/ (root)`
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

### Optional Instant-Update Webhook (in Firmware Repos)
The 30-minute cron in `.github/workflows/sync-catalog.yml` updates `data/catalog.json` automatically with zero setup in other repos. If you also want updates within seconds of publishing a release, add a step to a firmware repo's release workflow using a Personal Access Token (`WEB_FLASHER_DISPATCH_TOKEN` with `repo` scope):

```yaml
- name: Notify Universal Web Flasher
  if: ${{ secrets.WEB_FLASHER_DISPATCH_TOKEN != '' }}
  run: |
    curl -fsSL -X POST \
      -H "Accept: application/vnd.github+json" \
      -H "Authorization: Bearer ${{ secrets.WEB_FLASHER_DISPATCH_TOKEN }}" \
      "https://api.github.com/repos/ForkTheState/Universal-Web-Flasher/dispatches" \
      -d '{"event_type":"firmware-released"}'
```

### Deep-Linking from Project READMEs
You can link directly to a specific project, release, or chip:
- `https://forkthestate.github.io/Universal-Web-Flasher/?project=Blue-Poison`
- `https://forkthestate.github.io/Universal-Web-Flasher/?project=Fleet-Sniffer&tag=3.0.1&target=esp32s3`

---

## Local Development

```bash
# Refresh data/catalog.json locally
python3 scripts/sync_catalog.py

# Serve locally (WebSerial works on http://localhost)
python3 -m http.server 8080
```

Open `http://localhost:8080` in Chrome or Edge.
