import { ESPLoader, Transport } from 'https://unpkg.com/esptool-js@0.7.1/bundle.js';
import { buildFlashSegments } from './partition-table.js';

const STORAGE_PROXY_KEY = 'fts_universal_flasher_proxy_url';

const CHIP_NAME_TO_TARGET = {
  'ESP32-S2': 'esp32s2',
  'ESP32-S3': 'esp32s3',
  'ESP32-C2': 'esp32c2',
  'ESP32-C3': 'esp32c3',
  'ESP32-C5': 'esp32c5',
  'ESP32-C6': 'esp32c6',
  'ESP32-H2': 'esp32h2',
  'ESP32-P4': 'esp32p4',
  'ESP32': 'esp32',
};

function resolveTargetFromChipName(chipName) {
  if (!chipName) return null;
  const upper = String(chipName).trim().toUpperCase();
  for (const [label, target] of Object.entries(CHIP_NAME_TO_TARGET)) {
    if (upper === label || upper.startsWith(`${label} `) || upper.startsWith(`${label}(`)) {
      return target;
    }
  }
  const match = upper.match(/\bESP32-?(S2|S3|C2|C3|C5|C6|H2|P4)(?![0-9])/);
  if (match) {
    return `esp32${match[1].toLowerCase()}`;
  }
  if (/^ESP32(?:-(?:D0WD|D2WD|S0WD|U4WDH|PICO))?/.test(upper)) {
    return 'esp32';
  }
  return null;
}

function normalizeProxyUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB (${bytes.toLocaleString()} B)`;
  return `${(kb / 1024).toFixed(2)} MB (${bytes.toLocaleString()} B)`;
}

function parseFlashOffset(raw, fallback = 0) {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  const val = s.toLowerCase().startsWith('0x') ? parseInt(s, 16) : parseInt(s, 10);
  if (!Number.isInteger(val) || val < 0) {
    throw new Error(`Invalid flash offset "${s}". Use hex like 0x0 or decimal.`);
  }
  return val;
}

/**
 * Safely render simple GitHub release markdown into DOM nodes (no raw innerHTML).
 */
function renderSafeMarkdown(container, markdownText) {
  container.textContent = '';
  const text = String(markdownText || '').trim();
  if (!text) return;

  const appendInline = (parent, line) => {
    const tokenRe = /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*)/g;
    let lastIndex = 0;
    let m;
    while ((m = tokenRe.exec(line)) !== null) {
      if (m.index > lastIndex) {
        parent.appendChild(document.createTextNode(line.slice(lastIndex, m.index)));
      }
      if (m[2] && m[3]) {
        const a = document.createElement('a');
        a.href = m[3];
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = m[2];
        parent.appendChild(a);
      } else if (m[4]) {
        const code = document.createElement('code');
        code.textContent = m[4];
        parent.appendChild(code);
      } else if (m[5]) {
        const strong = document.createElement('strong');
        strong.textContent = m[5];
        parent.appendChild(strong);
      }
      lastIndex = tokenRe.lastIndex;
    }
    if (lastIndex < line.length) {
      parent.appendChild(document.createTextNode(line.slice(lastIndex)));
    }
  };

  let currentList = null;
  const flushList = () => {
    if (currentList) {
      container.appendChild(currentList);
      currentList = null;
    }
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }
    if (line.startsWith('### ')) {
      flushList();
      const h = document.createElement('h4');
      appendInline(h, line.slice(4));
      container.appendChild(h);
    } else if (line.startsWith('## ') || line.startsWith('# ')) {
      flushList();
      const h = document.createElement('h3');
      appendInline(h, line.replace(/^#{1,2}\s+/, ''));
      container.appendChild(h);
    } else if (/^[-*]\s+/.test(line)) {
      if (!currentList) currentList = document.createElement('ul');
      const li = document.createElement('li');
      appendInline(li, line.replace(/^[-*]\s+/, ''));
      currentList.appendChild(li);
    } else {
      flushList();
      const p = document.createElement('p');
      appendInline(p, line);
      container.appendChild(p);
    }
  }
  flushList();
}

// DOM Elements
const siteTitleEl = document.getElementById('site_title');
const siteSubtitleEl = document.getElementById('site_subtitle');
const ownerRepoLink = document.getElementById('owner_repo_link');
const catalogSyncLabel = document.getElementById('catalog_sync_label');

const openProxyBtn = document.getElementById('open_proxy_btn');
const proxyDot = document.getElementById('proxy_dot');
const proxyBtnLabel = document.getElementById('proxy_btn_label');
const bannerProxyBtn = document.getElementById('banner_proxy_btn');

const browserWarn = document.getElementById('browser_warn');
const proxyWarn = document.getElementById('proxy_warn');
const statusBanner = document.getElementById('status_banner');

const projectSearch = document.getElementById('project_search');
const projectsGrid = document.getElementById('projects_grid');

const flashCardTitle = document.getElementById('flash_card_title');
const projectHeaderLinks = document.getElementById('project_header_links');
const versionSelect = document.getElementById('version_select');
const targetSelect = document.getElementById('target_select');
const baudSelect = document.getElementById('baud_select');

const buildMeta = document.getElementById('build_meta');
const metaTag = document.getElementById('meta_tag');
const metaReleaseLink = document.getElementById('meta_release_link');
const metaDate = document.getElementById('meta_date');
const metaTargets = document.getElementById('meta_targets');
const metaDedicatedWrap = document.getElementById('meta_dedicated_wrap');
const metaDedicatedLink = document.getElementById('meta_dedicated_link');

const notesWrap = document.getElementById('notes_wrap');
const toggleNotesBtn = document.getElementById('toggle_notes_btn');
const releaseNotesBody = document.getElementById('release_notes_body');

const preserveNvsChk = document.getElementById('preserve_nvs_chk');
const eraseAllChk = document.getElementById('erase_all_chk');

const flashBtn = document.getElementById('flash_btn');
const toggleLocalBtn = document.getElementById('toggle_local_btn');
const localFlashPanel = document.getElementById('local_flash_panel');
const localFileInput = document.getElementById('local_file_input');
const localOffsetInput = document.getElementById('local_offset_input');
const flashLocalBtn = document.getElementById('flash_local_btn');
const serialConsoleBtn = document.getElementById('serial_console_btn');

const progressWrap = document.getElementById('progress_wrap');
const progressBarSection = document.getElementById('progress_bar_section');
const progressLabel = document.getElementById('progress_label');
const progressPct = document.getElementById('progress_pct');
const progressFill = document.getElementById('progress_fill');
const consoleTitle = document.getElementById('console_title');
const consoleLog = document.getElementById('console_log');
const copyLogBtn = document.getElementById('copy_log_btn');
const clearLogBtn = document.getElementById('clear_log_btn');

const filesCard = document.getElementById('files_card');
const fileTabs = document.getElementById('file_tabs');
const filesTbody = document.getElementById('files_tbody');

// Modal elements
const proxyModal = document.getElementById('proxy_modal');
const closeProxyModalBtn = document.getElementById('close_proxy_modal_btn');
const proxyUrlInput = document.getElementById('proxy_url_input');
const proxyTestResult = document.getElementById('proxy_test_result');
const testProxyBtn = document.getElementById('test_proxy_btn');
const resetProxyBtn = document.getElementById('reset_proxy_btn');
const saveProxyBtn = document.getElementById('save_proxy_btn');

const serialSupported = 'serial' in navigator;
let siteConfig = { worker_proxy_url: '' };
let catalogData = { projects: [] };
let selectedProjectId = null;
let activeInspectTarget = null;
let isFlashing = false;

let monitorPort = null;
let monitorReader = null;
let monitorLoopPromise = null;

if (!serialSupported) {
  browserWarn.classList.remove('hidden');
}

function getEffectiveProxyUrl() {
  const override = normalizeProxyUrl(localStorage.getItem(STORAGE_PROXY_KEY));
  if (override) return { url: override, isOverride: true };
  const configured = normalizeProxyUrl(siteConfig.worker_proxy_url);
  return { url: configured, isOverride: false };
}

function updateProxyUi() {
  const { url, isOverride } = getEffectiveProxyUrl();
  if (url) {
    proxyWarn.classList.add('hidden');
    proxyDot.className = `status-dot ${isOverride ? 'dot-custom' : 'dot-ok'}`;
    proxyBtnLabel.textContent = isOverride ? 'Proxy: Custom' : 'Proxy: Ready';
  } else {
    proxyWarn.classList.remove('hidden');
    proxyDot.className = 'status-dot dot-warn';
    proxyBtnLabel.textContent = 'Proxy: Not Set';
  }
}

function setBanner(type, message) {
  if (!message) {
    statusBanner.className = 'banner hidden';
    statusBanner.textContent = '';
    return;
  }
  statusBanner.className = `banner banner-${type}`;
  statusBanner.textContent = message;
}

function appendLog(line) {
  progressWrap.classList.remove('hidden');
  const text = line.endsWith('\n') ? line : `${line}\n`;
  consoleLog.textContent += text;
  consoleLog.scrollTop = consoleLog.scrollHeight;
}

function setProgress(label, pct) {
  progressWrap.classList.remove('hidden');
  progressBarSection.classList.remove('hidden');
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  progressLabel.textContent = label;
  progressPct.textContent = `${clamped}%`;
  progressFill.style.width = `${clamped}%`;
}

function getSelectedProject() {
  return (catalogData.projects || []).find((p) => p.id === selectedProjectId) || null;
}

function getSelectedRelease() {
  const project = getSelectedProject();
  if (!project) return null;
  return (project.releases || []).find((r) => r.tag === versionSelect.value) || null;
}

function syncUrlParams() {
  const url = new URL(window.location.href);
  if (selectedProjectId) {
    url.searchParams.set('project', selectedProjectId);
  } else {
    url.searchParams.delete('project');
  }
  if (versionSelect.value) {
    url.searchParams.set('tag', versionSelect.value);
  } else {
    url.searchParams.delete('tag');
  }
  if (targetSelect.value && targetSelect.value !== 'auto') {
    url.searchParams.set('target', targetSelect.value);
  } else {
    url.searchParams.delete('target');
  }
  window.history.replaceState({}, '', url);
}

function updateButtonsState() {
  const release = getSelectedRelease();
  const { url: proxyUrl } = getEffectiveProxyUrl();

  const hasFactoryInRelease = release
    ? Object.values(release.targets || {}).some((t) => Boolean(t.factory))
    : false;

  flashBtn.disabled = isFlashing || !serialSupported || !release || !hasFactoryInRelease || !proxyUrl;
  flashLocalBtn.disabled = isFlashing || !serialSupported || !(localFileInput.files && localFileInput.files.length > 0);
  serialConsoleBtn.disabled = isFlashing || !serialSupported;

  if (eraseAllChk.checked) {
    preserveNvsChk.checked = false;
    preserveNvsChk.disabled = true;
    preserveNvsChk.closest('.check-row')?.classList.add('disabled');
  } else {
    preserveNvsChk.disabled = false;
    preserveNvsChk.closest('.check-row')?.classList.remove('disabled');
  }
}

function renderProjectsGrid() {
  const query = projectSearch.value.trim().toLowerCase();
  const projects = (catalogData.projects || []).filter((p) => {
    if (!query) return true;
    const haystack = [
      p.name,
      p.repo,
      p.description,
      ...(p.supported_chips || []),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });

  projectsGrid.innerHTML = '';
  if (projects.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent =
      (catalogData.projects || []).length === 0
        ? 'No firmware projects found in data/catalog.json yet. Run the Sync Firmware Catalog workflow in GitHub Actions.'
        : 'No projects match your filter.';
    projectsGrid.appendChild(empty);
    return;
  }

  projects.forEach((proj) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `project-card${proj.id === selectedProjectId ? ' active' : ''}`;
    btn.addEventListener('click', () => selectProject(proj.id));

    const top = document.createElement('div');
    top.className = 'project-top';
    const nameEl = document.createElement('span');
    nameEl.className = 'project-name';
    nameEl.textContent = proj.name;
    const tagEl = document.createElement('span');
    tagEl.className = 'tag-pill';
    tagEl.textContent = proj.latest_tag || '-';
    top.appendChild(nameEl);
    top.appendChild(tagEl);

    const descEl = document.createElement('div');
    descEl.className = 'project-desc';
    descEl.textContent = proj.description || '';

    const footer = document.createElement('div');
    footer.className = 'project-footer';

    const chipsWrap = document.createElement('div');
    chipsWrap.className = 'chip-pills';
    (proj.supported_chips || []).forEach((chip) => {
      const pill = document.createElement('span');
      pill.className = 'chip-pill';
      pill.textContent = chip;
      chipsWrap.appendChild(pill);
    });

    const countEl = document.createElement('span');
    countEl.className = 'release-count';
    countEl.textContent = `${proj.release_count} release${proj.release_count === 1 ? '' : 's'}`;

    footer.appendChild(chipsWrap);
    footer.appendChild(countEl);

    btn.appendChild(top);
    btn.appendChild(descEl);
    btn.appendChild(footer);
    projectsGrid.appendChild(btn);
  });
}

function selectProject(projectId, preferredTag = null, preferredTarget = null) {
  selectedProjectId = projectId;
  renderProjectsGrid();

  const project = getSelectedProject();
  if (!project) {
    flashCardTitle.textContent = '2. Firmware Release & Flash';
    projectHeaderLinks.innerHTML = '';
    versionSelect.innerHTML = '<option value="">No project selected</option>';
    versionSelect.disabled = true;
    targetSelect.disabled = true;
    updateReleaseSelection();
    return;
  }

  flashCardTitle.textContent = `2. ${project.name} — Release & Flash`;
  projectHeaderLinks.innerHTML = '';
  const repoA = document.createElement('a');
  repoA.className = 'chip-link';
  repoA.href = project.html_url;
  repoA.target = '_blank';
  repoA.rel = 'noopener noreferrer';
  repoA.textContent = 'GitHub Repo';
  projectHeaderLinks.appendChild(repoA);

  if (project.dedicated_flasher_url) {
    const dedA = document.createElement('a');
    dedA.className = 'chip-link';
    dedA.href = project.dedicated_flasher_url;
    dedA.target = '_blank';
    dedA.rel = 'noopener noreferrer';
    dedA.textContent = project.dedicated_flasher_label || 'Dedicated Flasher';
    projectHeaderLinks.appendChild(dedA);
  }

  versionSelect.innerHTML = '';
  (project.releases || []).forEach((rel) => {
    const opt = document.createElement('option');
    opt.value = rel.tag;
    const suffixes = [];
    if (rel.tag === project.latest_tag) suffixes.push('Latest');
    if (rel.prerelease) suffixes.push('Pre-release');
    opt.textContent = suffixes.length > 0 ? `${rel.tag} (${suffixes.join(', ')})` : rel.tag;
    versionSelect.appendChild(opt);
  });

  if (preferredTag && (project.releases || []).some((r) => r.tag === preferredTag)) {
    versionSelect.value = preferredTag;
  } else if (project.latest_tag) {
    versionSelect.value = project.latest_tag;
  }

  versionSelect.disabled = false;
  targetSelect.disabled = false;
  updateReleaseSelection(preferredTarget);
}

function populateTargetSelect(release, preferredTarget = null) {
  const prevTarget = preferredTarget || targetSelect.value || 'auto';
  targetSelect.innerHTML = '';

  const autoOpt = document.createElement('option');
  autoOpt.value = 'auto';
  autoOpt.textContent = 'Auto-detect connected chip (Recommended)';
  targetSelect.appendChild(autoOpt);

  if (release && release.targets) {
    Object.entries(release.targets).forEach(([chip, info]) => {
      if (!info.factory) return;
      const opt = document.createElement('option');
      opt.value = chip;
      opt.textContent = info.chip_family || chip.toUpperCase();
      targetSelect.appendChild(opt);
    });
  }

  const hasPrev = Array.from(targetSelect.options).some((o) => o.value === prevTarget);
  targetSelect.value = hasPrev ? prevTarget : 'auto';
}

function renderFilesTable(release) {
  if (!release || !release.targets) {
    filesCard.classList.add('hidden');
    return;
  }

  const availableTargets = Object.keys(release.targets);
  if (availableTargets.length === 0) {
    filesCard.classList.add('hidden');
    return;
  }

  if (!activeInspectTarget || !release.targets[activeInspectTarget]) {
    activeInspectTarget = availableTargets[0];
  }

  fileTabs.innerHTML = '';
  availableTargets.forEach((chip) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tab-btn${chip === activeInspectTarget ? ' active' : ''}`;
    btn.textContent = release.targets[chip].chip_family || chip.toUpperCase();
    btn.addEventListener('click', () => {
      activeInspectTarget = chip;
      renderFilesTable(release);
    });
    fileTabs.appendChild(btn);
  });

  const targetInfo = release.targets[activeInspectTarget];
  filesTbody.innerHTML = '';

  const rows = [];
  if (targetInfo.factory) {
    rows.push({ asset: targetInfo.factory, role: 'Factory / Merged (0x0 USB Flash)' });
  }
  if (targetInfo.ota) {
    rows.push({ asset: targetInfo.ota, role: 'OTA App Partition' });
  }

  rows.forEach(({ asset, role }) => {
    const tr = document.createElement('tr');

    const tdFile = document.createElement('td');
    const a = document.createElement('a');
    a.href = asset.download_url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = asset.name;
    tdFile.appendChild(a);
    if (asset.sha256) {
      const shaEl = document.createElement('div');
      shaEl.className = 'mono hint-text';
      shaEl.style.fontSize = '0.75em';
      shaEl.textContent = `sha256: ${asset.sha256.slice(0, 16)}...`;
      shaEl.title = asset.sha256;
      tdFile.appendChild(shaEl);
    }

    const tdRole = document.createElement('td');
    tdRole.textContent = role;

    const tdSize = document.createElement('td');
    tdSize.textContent = formatBytes(asset.size);

    tr.appendChild(tdFile);
    tr.appendChild(tdRole);
    tr.appendChild(tdSize);
    filesTbody.appendChild(tr);
  });

  filesCard.classList.remove('hidden');
}

function updateReleaseSelection(preferredTarget = null) {
  const project = getSelectedProject();
  const release = getSelectedRelease();

  if (!project || !release) {
    buildMeta.classList.add('hidden');
    notesWrap.classList.add('hidden');
    filesCard.classList.add('hidden');
    updateButtonsState();
    syncUrlParams();
    return;
  }

  populateTargetSelect(release, preferredTarget);

  if (targetSelect.value !== 'auto' && release.targets?.[targetSelect.value]) {
    activeInspectTarget = targetSelect.value;
  }

  metaTag.textContent = release.name || release.tag;
  if (release.html_url) {
    metaReleaseLink.href = release.html_url;
    metaReleaseLink.classList.remove('hidden');
  } else {
    metaReleaseLink.classList.add('hidden');
  }

  metaDate.textContent = release.published_at
    ? new Date(release.published_at).toLocaleString()
    : '-';

  metaTargets.textContent =
    Object.values(release.targets || {})
      .map((t) => t.chip_family || t.chip)
      .join(', ') || '-';

  if (project.dedicated_flasher_url) {
    metaDedicatedLink.href = project.dedicated_flasher_url;
    metaDedicatedLink.textContent = project.dedicated_flasher_label || 'Open Dedicated Flasher';
    metaDedicatedWrap.classList.remove('hidden');
  } else {
    metaDedicatedWrap.classList.add('hidden');
  }

  buildMeta.classList.remove('hidden');

  if (release.body && release.body.trim()) {
    renderSafeMarkdown(releaseNotesBody, release.body);
    notesWrap.classList.remove('hidden');
  } else {
    notesWrap.classList.add('hidden');
  }

  renderFilesTable(release);
  updateButtonsState();
  syncUrlParams();
}

async function fetchBinaryWithProgress(url, label) {
  const resp = await fetch(url, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`Failed to fetch ${label} (HTTP ${resp.status})`);
  }

  const contentLength = Number(resp.headers.get('Content-Length')) || 0;
  if (!resp.body) {
    return new Uint8Array(await resp.arrayBuffer());
  }

  const reader = resp.body.getReader();
  const chunks = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    if (contentLength > 0) {
      const pct = 10 + (received / contentLength) * 18;
      setProgress(`Downloading ${label} (${Math.round((received / contentLength) * 100)}%)...`, pct);
    } else {
      setProgress(`Downloading ${label} (${formatBytes(received)})...`, 18);
    }
  }

  const out = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function disconnectSerialMonitor() {
  if (!monitorPort) return;
  try {
    if (monitorReader) {
      await monitorReader.cancel();
    }
  } catch (_) {
    // Ignore cancel errors
  }
  if (monitorLoopPromise) {
    try {
      await monitorLoopPromise;
    } catch (_) {
      // Ignore loop cleanup errors
    }
  }
  try {
    await monitorPort.close();
  } catch (_) {
    // Ignore close errors
  }
  monitorPort = null;
  monitorReader = null;
  monitorLoopPromise = null;
  serialConsoleBtn.textContent = 'Serial Console (115200)';
  consoleTitle.textContent = 'WebSerial Console';
}

async function toggleSerialMonitor() {
  if (monitorPort) {
    appendLog('Closing Serial Console...');
    await disconnectSerialMonitor();
    return;
  }

  setBanner(null, '');
  try {
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
    monitorPort = port;
    serialConsoleBtn.textContent = 'Disconnect Console';
    consoleTitle.textContent = 'Serial Console (115200 baud — Live)';
    progressWrap.classList.remove('hidden');
    progressBarSection.classList.add('hidden');
    appendLog('--- Serial Console connected at 115200 baud ---');

    const decoder = new TextDecoderStream();
    const readableClosed = port.readable.pipeTo(decoder.writable).catch(() => {});
    monitorReader = decoder.readable.getReader();

    monitorLoopPromise = (async () => {
      try {
        while (true) {
          const { value, done } = await monitorReader.read();
          if (done) break;
          if (value) {
            consoleLog.textContent += value;
            consoleLog.scrollTop = consoleLog.scrollHeight;
          }
        }
      } catch (err) {
        appendLog(`\n[Console disconnected: ${err.message}]`);
      } finally {
        try {
          monitorReader.releaseLock();
        } catch (_) {}
        await readableClosed;
      }
    })();
  } catch (err) {
    await disconnectSerialMonitor();
    setBanner('error', err.message || 'Could not open serial console.');
  }
}

async function flashBytesWithEsptool({ mode, localBytes = null, localName = '', localOffset = 0 }) {
  setBanner(null, '');
  await disconnectSerialMonitor();

  const project = getSelectedProject();
  const release = getSelectedRelease();
  const { url: proxyUrl } = getEffectiveProxyUrl();

  if (mode === 'remote') {
    if (!project || !release) {
      setBanner('error', 'Select a project and firmware release first.');
      return;
    }
    if (!proxyUrl) {
      setBanner('error', 'Configure your Cloudflare Worker URL first (click "Proxy: Not Set" in the header).');
      return;
    }
  }

  let port = null;
  let transport = null;

  try {
    isFlashing = true;
    updateButtonsState();
    consoleLog.textContent = '';
    consoleTitle.textContent = 'WebSerial Flasher Log';
    setProgress('Waiting for serial port selection...', 2);

    port = await navigator.serial.requestPort();
    transport = new Transport(port, true);

    const terminal = {
      clean() {
        consoleLog.textContent = '';
      },
      writeLine(data) {
        appendLog(data);
      },
      write(data) {
        progressWrap.classList.remove('hidden');
        consoleLog.textContent += data;
        consoleLog.scrollTop = consoleLog.scrollHeight;
      },
    };

    const baudrate = Number(baudSelect.value) || 460800;
    const esploader = new ESPLoader({
      transport,
      baudrate,
      terminal,
      debugLogging: false,
    });

    setProgress('Connecting to ESP32 bootloader...', 6);
    appendLog(`Connecting at ${baudrate} baud via WebSerial...`);
    const detectedChipName = await esploader.main();
    const detectedTarget =
      resolveTargetFromChipName(detectedChipName) ||
      resolveTargetFromChipName(esploader.chip?.CHIP_NAME);
    appendLog(`Detected chip: ${detectedChipName}${detectedTarget ? ` (${detectedTarget})` : ''}`);

    let firmwareBytes = localBytes;
    let firmwareLabel = localName;
    let baseOffset = localOffset;

    if (mode === 'remote') {
      const chosenTarget = targetSelect.value;
      if (!detectedTarget) {
        throw new Error(`Unsupported chip "${detectedChipName}".`);
      }
      if (chosenTarget !== 'auto' && chosenTarget !== detectedTarget) {
        throw new Error(
          `Target mismatch: connected board is ${detectedChipName}, but Target Chip is locked to ${chosenTarget.toUpperCase()}.`
        );
      }

      const targetMeta = release.targets?.[detectedTarget];
      if (!targetMeta || !targetMeta.factory) {
        throw new Error(
          `${project.name} ${release.tag} does not have a factory/merged USB binary for ${detectedChipName}.`
        );
      }

      const factory = targetMeta.factory;
      firmwareLabel = factory.name;
      baseOffset = 0;

      const downloadUrl = `${proxyUrl}${factory.proxy_path}`;
      appendLog(`Fetching ${factory.name} via Worker proxy...`);
      firmwareBytes = await fetchBinaryWithProgress(downloadUrl, factory.name);
      appendLog(`Downloaded ${formatBytes(firmwareBytes.length)}.`);
    }

    const eraseAll = Boolean(eraseAllChk.checked);
    const preserveNvs = Boolean(preserveNvsChk.checked) && !eraseAll;

    const { segments, preserved, partitionTable } = buildFlashSegments(firmwareBytes, {
      baseOffset,
      preserveNvs,
      eraseAll,
    });

    if (partitionTable) {
      appendLog(
        `Detected ESP-IDF partition table at 0x${partitionTable.tableOffset.toString(16)} (${partitionTable.partitions.length} entries).`
      );
    }

    if (preserved.length > 0) {
      for (const p of preserved) {
        const endAddr = p.address + p.size;
        appendLog(
          `Preserving ${p.labels.join('+')} at 0x${p.address.toString(16)}..0x${endAddr.toString(16)} (${p.size.toLocaleString()} B).`
        );
      }
    } else if (preserveNvs && baseOffset === 0) {
      appendLog('No NVS partition found to preserve; writing full image.');
    }

    if (eraseAll) {
      appendLog('Erasing entire flash memory before writing...');
    }

    const totalBytes = segments.reduce((sum, s) => sum + s.data.length, 0);
    const cumulativeWritten = new Array(segments.length).fill(0);

    await esploader.writeFlash({
      fileArray: segments,
      flashSize: 'keep',
      flashMode: 'keep',
      flashFreq: 'keep',
      eraseAll,
      compress: true,
      reportProgress: (fileIndex, written, total) => {
        cumulativeWritten[fileIndex] = written;
        const overallWritten = cumulativeWritten.reduce((a, b) => a + b, 0);
        const pct = 30 + (overallWritten / Math.max(totalBytes, 1)) * 67;
        const segPct = total > 0 ? Math.round((written / total) * 100) : 100;
        setProgress(
          `Writing ${firmwareLabel} [segment ${fileIndex + 1}/${segments.length}] (${segPct}%)`,
          pct
        );
      },
    });

    appendLog('Flash write complete. Resetting device...');
    setProgress('Resetting device...', 99);
    try {
      await esploader.after('hard_reset');
    } catch (resetErr) {
      appendLog(`Hard reset note: ${resetErr.message}`);
    }

    setProgress('Completed successfully', 100);
    const summary =
      mode === 'remote'
        ? `Successfully flashed ${project.name} ${release.tag} (${detectedChipName}).`
        : `Successfully flashed ${firmwareLabel} at 0x${baseOffset.toString(16)} (${detectedChipName}).`;
    appendLog(summary);
    setBanner('success', summary);
  } catch (err) {
    appendLog(`Error: ${err.message}`);
    setBanner('error', err.message || 'WebSerial flashing failed.');
    setProgress('Failed', 0);
  } finally {
    if (transport) {
      try {
        await transport.disconnect();
      } catch (_) {
        // Native USB-Serial-JTAG ports may drop automatically on hard reset.
      }
    }
    isFlashing = false;
    updateButtonsState();
  }
}

// Proxy modal logic
function openProxyModal() {
  const { url } = getEffectiveProxyUrl();
  proxyUrlInput.value = url;
  proxyTestResult.className = 'banner hidden';
  proxyTestResult.textContent = '';
  proxyModal.classList.remove('hidden');
}

function closeProxyModal() {
  proxyModal.classList.add('hidden');
}

openProxyBtn.addEventListener('click', openProxyModal);
bannerProxyBtn.addEventListener('click', openProxyModal);
closeProxyModalBtn.addEventListener('click', closeProxyModal);
proxyModal.addEventListener('click', (e) => {
  if (e.target === proxyModal) closeProxyModal();
});

testProxyBtn.addEventListener('click', async () => {
  const candidate = normalizeProxyUrl(proxyUrlInput.value);
  if (!candidate) {
    proxyTestResult.className = 'banner banner-error';
    proxyTestResult.textContent = 'Enter a Worker URL first.';
    return;
  }
  proxyTestResult.className = 'banner banner-info';
  proxyTestResult.textContent = `Checking ${candidate}/health ...`;
  try {
    const resp = await fetch(`${candidate}/health`, { cache: 'no-store' });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    proxyTestResult.className = 'banner banner-success';
    proxyTestResult.textContent = `Connected! Allowed owners: ${(data.allowed_owners || []).join(', ')}`;
  } catch (err) {
    proxyTestResult.className = 'banner banner-error';
    proxyTestResult.textContent = `Worker check failed: ${err.message}`;
  }
});

resetProxyBtn.addEventListener('click', () => {
  localStorage.removeItem(STORAGE_PROXY_KEY);
  proxyUrlInput.value = normalizeProxyUrl(siteConfig.worker_proxy_url);
  updateProxyUi();
  updateButtonsState();
  proxyTestResult.className = 'banner banner-info';
  proxyTestResult.textContent = 'Cleared browser override; using config.json value.';
});

saveProxyBtn.addEventListener('click', () => {
  const candidate = normalizeProxyUrl(proxyUrlInput.value);
  if (candidate) {
    localStorage.setItem(STORAGE_PROXY_KEY, candidate);
  } else {
    localStorage.removeItem(STORAGE_PROXY_KEY);
  }
  updateProxyUi();
  updateButtonsState();
  closeProxyModal();
});

// UI event listeners
projectSearch.addEventListener('input', renderProjectsGrid);
versionSelect.addEventListener('change', () => updateReleaseSelection());
targetSelect.addEventListener('change', () => updateReleaseSelection());
eraseAllChk.addEventListener('change', updateButtonsState);

toggleNotesBtn.addEventListener('click', () => {
  const isHidden = releaseNotesBody.classList.toggle('hidden');
  toggleNotesBtn.textContent = isHidden ? 'Show Release Notes' : 'Hide Release Notes';
  toggleNotesBtn.setAttribute('aria-expanded', String(!isHidden));
});

toggleLocalBtn.addEventListener('click', () => {
  localFlashPanel.classList.toggle('hidden');
});

localFileInput.addEventListener('change', updateButtonsState);

flashBtn.addEventListener('click', () => flashBytesWithEsptool({ mode: 'remote' }));

flashLocalBtn.addEventListener('click', async () => {
  const file = localFileInput.files?.[0];
  if (!file) return;
  try {
    const offset = parseFlashOffset(localOffsetInput.value, 0);
    const bytes = new Uint8Array(await file.arrayBuffer());
    await flashBytesWithEsptool({
      mode: 'local',
      localBytes: bytes,
      localName: file.name,
      localOffset: offset,
    });
  } catch (err) {
    setBanner('error', err.message);
  }
});

serialConsoleBtn.addEventListener('click', toggleSerialMonitor);

clearLogBtn.addEventListener('click', () => {
  consoleLog.textContent = '';
});

copyLogBtn.addEventListener('click', async () => {
  if (!consoleLog.textContent) return;
  try {
    await navigator.clipboard.writeText(consoleLog.textContent);
    copyLogBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyLogBtn.textContent = 'Copy Log';
    }, 1500);
  } catch (_) {}
});

async function init() {
  try {
    const [cfgResp, catResp] = await Promise.all([
      fetch('config.json', { cache: 'no-store' }),
      fetch('data/catalog.json', { cache: 'no-store' }),
    ]);

    if (cfgResp.ok) {
      siteConfig = await cfgResp.json();
      if (siteConfig.site_title) {
        siteTitleEl.textContent = siteConfig.site_title;
        document.title = siteConfig.site_title;
      }
      if (siteConfig.site_subtitle) {
        siteSubtitleEl.textContent = siteConfig.site_subtitle;
      }
      if (siteConfig.github_owner) {
        ownerRepoLink.href = `https://github.com/${siteConfig.github_owner}`;
        ownerRepoLink.textContent = siteConfig.github_owner;
      }
    }

    updateProxyUi();

    if (!catResp.ok) {
      throw new Error(`HTTP ${catResp.status} loading data/catalog.json`);
    }
    catalogData = await catResp.json();

    const projects = catalogData.projects || [];
    const totalReleases = projects.reduce((sum, p) => sum + (p.release_count || 0), 0);
    const syncedAt = catalogData.generated_at
      ? new Date(catalogData.generated_at).toLocaleString()
      : 'never';
    catalogSyncLabel.textContent = `Catalog synced: ${syncedAt} • ${projects.length} project(s), ${totalReleases} release(s)`;

    const params = new URLSearchParams(window.location.search);
    const paramProject = params.get('project');
    const paramTag = params.get('tag');
    const paramTarget = params.get('target');

    const initialProject =
      projects.find((p) => p.id.toLowerCase() === String(paramProject || '').toLowerCase()) ||
      projects[0] ||
      null;

    if (initialProject) {
      selectProject(initialProject.id, paramTag, paramTarget);
    } else {
      renderProjectsGrid();
      updateButtonsState();
    }
  } catch (err) {
    setBanner('error', `Failed to load flasher data: ${err.message}`);
    catalogSyncLabel.textContent = 'Catalog unavailable';
    updateProxyUi();
    updateButtonsState();
  }
}

init();
