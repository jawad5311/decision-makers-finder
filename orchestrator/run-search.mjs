#!/usr/bin/env node
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
export const RUNS_DIR = path.join(ROOT_DIR, 'runs');
export const DEFAULT_CHROME_PROFILE_EMAIL_FILE = path.join(ROOT_DIR, 'chrome-profile-email.txt');
export const DEFAULT_BRIDGE_PORT = 47832;

export function normalizeDomain(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return '';
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    return parsed.hostname.toLowerCase().replace(/^www\./, '').trim();
  } catch {
    return trimmed
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split(/[/?#]/)[0]
      .trim();
  }
}

export function escapeHtmlForScript(jsonString) {
  return String(jsonString).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

export function buildBridgeHtml(jobPayload) {
  const safeJson = escapeHtmlForScript(JSON.stringify(jobPayload));
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="dmf-orchestrator-bridge" content="1">
  <title>Decision Makers Finder — Starting Background Search</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #161618; color: #f5f5f7; margin: 0; padding: 32px; }
    .card { max-width: 520px; margin: 0 auto; padding: 20px 24px; border-radius: 12px; background: #1f1f23; border: 1px solid rgba(255,255,255,0.12); }
    h1 { margin: 0 0 8px; font-size: 16px; }
    p { margin: 0; font-size: 13px; color: #a8a8b2; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Decision Makers Finder Orchestrator</h1>
    <p id="dmf-bridge-status">Handing off search job to the Decision Makers Finder Chrome extension…</p>
  </div>
  <script type="application/json" id="dmf-job-payload">${safeJson}</script>
</body>
</html>`;
}

export function findChromeExecutable(overridePath = '') {
  if (overridePath && fs.existsSync(overridePath)) return overridePath;
  const envPath = process.env.DMF_CHROME_PATH || process.env.CHROME_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const candidates = [];
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    candidates.push(
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')
    );
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  }
  return candidates.find(candidate => candidate && fs.existsSync(candidate)) || null;
}

function normalizePathForCompare(rawPath) {
  const resolved = path.resolve(String(rawPath || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function getChromeUserDataDir(overrideDir = '') {
  const explicit = String(overrideDir || '').trim();
  if (explicit) return explicit;
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome');
  }
  return path.join(os.homedir(), '.config', 'google-chrome');
}

function listChromeProfileDirs(resolvedUserDataDir) {
  if (!resolvedUserDataDir || !fs.existsSync(resolvedUserDataDir)) return [];
  let entries;
  try {
    entries = fs.readdirSync(resolvedUserDataDir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(e => e.isDirectory() && /^(Default|Profile \d+)$/.test(e.name))
    .map(e => e.name)
    .sort((a, b) => {
      if (a === 'Default') return -1;
      if (b === 'Default') return 1;
      return a.localeCompare(b, undefined, { numeric: true });
    });
}

function profileHasExtension(profileName, { userDataDir = '', extensionDir = ROOT_DIR } = {}) {
  const resolvedUserDataDir = getChromeUserDataDir(userDataDir);
  if (!resolvedUserDataDir || !profileName) return false;
  const targetExtPath = normalizePathForCompare(extensionDir);
  for (const prefFile of ['Secure Preferences', 'Preferences']) {
    const fullPrefPath = path.join(resolvedUserDataDir, profileName, prefFile);
    if (!fs.existsSync(fullPrefPath)) continue;
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(fullPrefPath, 'utf8'));
    } catch {
      continue;
    }
    const settings = parsed?.extensions?.settings;
    if (!settings || typeof settings !== 'object') continue;
    for (const ext of Object.values(settings)) {
      if (!ext || typeof ext !== 'object') continue;
      if (ext.path && normalizePathForCompare(ext.path) === targetExtPath) return true;
      if (ext.manifest?.name === 'Decision Makers Finder') return true;
    }
  }
  return false;
}

export function readChromeProfileEmailFile(filePath = DEFAULT_CHROME_PROFILE_EMAIL_FILE) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) return '';
  const raw = fs.readFileSync(resolved, 'utf8');
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    return line;
  }
  return '';
}

function listChromeProfileEmails(resolvedUserDataDir) {
  const emails = [];
  const localStatePath = path.join(resolvedUserDataDir, 'Local State');
  if (fs.existsSync(localStatePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(localStatePath, 'utf8'));
      const infoCache = parsed?.profile?.info_cache;
      if (infoCache && typeof infoCache === 'object') {
        for (const info of Object.values(infoCache)) {
          const email = String(info?.user_name || '').trim();
          if (email) emails.push(email);
        }
      }
    } catch {
      // ignore malformed Local State
    }
  }
  return emails;
}

export function findChromeProfileByEmail(email, { userDataDir = '' } = {}) {
  const target = String(email || '').trim().toLowerCase();
  if (!target) return null;
  const resolvedUserDataDir = getChromeUserDataDir(userDataDir);
  if (!resolvedUserDataDir || !fs.existsSync(resolvedUserDataDir)) return null;

  const localStatePath = path.join(resolvedUserDataDir, 'Local State');
  if (fs.existsSync(localStatePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(localStatePath, 'utf8'));
      const infoCache = parsed?.profile?.info_cache;
      if (infoCache && typeof infoCache === 'object') {
        for (const [dirName, info] of Object.entries(infoCache)) {
          const candidate = String(info?.user_name || '').trim().toLowerCase();
          if (candidate && candidate === target) {
            return dirName;
          }
        }
      }
    } catch {
      // fall back to scanning Preferences
    }
  }

  for (const profileName of listChromeProfileDirs(resolvedUserDataDir)) {
    const prefPath = path.join(resolvedUserDataDir, profileName, 'Preferences');
    if (!fs.existsSync(prefPath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(prefPath, 'utf8'));
      const accounts = Array.isArray(parsed?.account_info) ? parsed.account_info : [];
      if (accounts.some(acc => String(acc?.email || '').trim().toLowerCase() === target)) {
        return profileName;
      }
    } catch {
      // ignore malformed Preferences
    }
  }

  return null;
}

export function findChromeProfileWithExtension(overrideProfile = '', { userDataDir = '', extensionDir = ROOT_DIR } = {}) {
  const explicit = String(overrideProfile || process.env.DMF_CHROME_PROFILE || '').trim();
  if (explicit) return explicit;

  const resolvedUserDataDir = getChromeUserDataDir(userDataDir);
  const profileDirs = listChromeProfileDirs(resolvedUserDataDir);
  if (!profileDirs.length) return null;

  const targetExtPath = normalizePathForCompare(extensionDir);
  let nameFallbackProfile = null;

  for (const profileName of profileDirs) {
    for (const prefFile of ['Secure Preferences', 'Preferences']) {
      const fullPrefPath = path.join(resolvedUserDataDir, profileName, prefFile);
      if (!fs.existsSync(fullPrefPath)) continue;
      let parsed;
      try {
        parsed = JSON.parse(fs.readFileSync(fullPrefPath, 'utf8'));
      } catch {
        continue;
      }
      const settings = parsed?.extensions?.settings;
      if (!settings || typeof settings !== 'object') continue;
      for (const ext of Object.values(settings)) {
        if (!ext || typeof ext !== 'object') continue;
        if (ext.path && normalizePathForCompare(ext.path) === targetExtPath) {
          return profileName;
        }
        if (!nameFallbackProfile && ext.manifest?.name === 'Decision Makers Finder') {
          nameFallbackProfile = profileName;
        }
      }
    }
  }

  return nameFallbackProfile;
}

export function resolveChromeProfile({
  profileDirectory = '',
  profileEmail = '',
  profileEmailFile = DEFAULT_CHROME_PROFILE_EMAIL_FILE,
  userDataDir = '',
  extensionDir = ROOT_DIR
} = {}) {
  const explicitDir = String(profileDirectory || process.env.DMF_CHROME_PROFILE || '').trim();
  if (explicitDir) {
    return {
      profileDirectory: explicitDir,
      profileEmail: '',
      source: 'explicit',
      extensionDetected: profileHasExtension(explicitDir, { userDataDir, extensionDir })
    };
  }

  const configuredEmail = String(
    profileEmail || process.env.DMF_CHROME_PROFILE_EMAIL || readChromeProfileEmailFile(profileEmailFile)
  ).trim();
  if (configuredEmail) {
    const matchedDir = findChromeProfileByEmail(configuredEmail, { userDataDir });
    if (!matchedDir) {
      const available = listChromeProfileEmails(getChromeUserDataDir(userDataDir));
      const hint = available.length ? ` Available Chrome profile emails: ${available.join(', ')}` : '';
      throw new Error(`No Chrome profile found matching email "${configuredEmail}".${hint}`);
    }
    return {
      profileDirectory: matchedDir,
      profileEmail: configuredEmail,
      source: 'email',
      extensionDetected: profileHasExtension(matchedDir, { userDataDir, extensionDir })
    };
  }

  const detectedDir = findChromeProfileWithExtension('', { userDataDir, extensionDir });
  if (detectedDir) {
    return {
      profileDirectory: detectedDir,
      profileEmail: '',
      source: 'extension',
      extensionDetected: true
    };
  }

  return {
    profileDirectory: 'Default',
    profileEmail: '',
    source: 'default',
    extensionDetected: false
  };
}

function launchUrlInChrome(url, {
  chromeOverride = '',
  profileDirectory = '',
  profileEmail = '',
  profileEmailFile = DEFAULT_CHROME_PROFILE_EMAIL_FILE
} = {}) {
  const chromeExe = findChromeExecutable(chromeOverride);
  if (chromeExe) {
    const resolved = resolveChromeProfile({ profileDirectory, profileEmail, profileEmailFile });
    if (resolved.source === 'email' && !resolved.extensionDetected) {
      console.error(
        `[DMF] Warning: Decision Makers Finder extension was not detected in Chrome profile "${resolved.profileDirectory}" (${resolved.profileEmail}). Make sure the unpacked extension is loaded in that profile.`
      );
    }
    const launchArgs = resolved.profileDirectory
      ? [`--profile-directory=${resolved.profileDirectory}`, url]
      : [url];
    const child = spawn(chromeExe, launchArgs, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    });
    child.unref();
    return { launcher: chromeExe, ...resolved };
  }

  if (process.platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.unref();
    return { launcher: 'cmd start' };
  }
  if (process.platform === 'darwin') {
    const child = spawn('open', ['-a', 'Google Chrome', url], { detached: true, stdio: 'ignore' });
    child.unref();
    return { launcher: 'open' };
  }
  const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
  child.unref();
  return { launcher: 'xdg-open' };
}

export function extractChannelFolderName(channelUrlOrHandle, fallbackDomain = '') {
  const raw = String(channelUrlOrHandle || '').trim();
  const sanitize = (name) => String(name || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.+$/, '');

  if (raw) {
    const atMatch = raw.match(/@([a-z0-9._-]+)/i);
    if (atMatch) {
      return sanitize(atMatch[1]);
    }
    const cleaned = raw
      .replace(/^https?:\/\//i, '')
      .replace(/^(?:www\.|m\.)?/, '')
      .split(/[?#]/)[0]
      .replace(/\/(?:videos|featured|about|streams|shorts|playlists|community|posts)\/?$/i, '')
      .replace(/\/+$/, '');
    const parts = cleaned.split('/').filter(Boolean);
    const tail = (parts.length > 1 ? parts[parts.length - 1] : parts[0] || '').replace(/^@+/, '');
    if (tail) {
      return sanitize(tail);
    }
  }
  return sanitize(String(fallbackDomain || '').replace(/[^a-z0-9.-]/gi, '_')) || 'run';
}

export function resolveRunOutputPaths(channelDir, customOut = '') {
  if (customOut) {
    const outJsonPath = path.resolve(customOut);
    return {
      jsonPath: outJsonPath,
      csvPath: outJsonPath.replace(/\.json$/i, '') + '.csv'
    };
  }
  let index = 1;
  while (true) {
    const baseName = index === 1 ? 'raw' : `raw-${index}`;
    const candidateJson = path.join(channelDir, `${baseName}.json`);
    const candidateCsv = path.join(channelDir, `${baseName}.csv`);
    if (!fs.existsSync(candidateJson) && !fs.existsSync(candidateCsv)) {
      return { jsonPath: candidateJson, csvPath: candidateCsv };
    }
    index += 1;
  }
}

export function parseCliArgs(argv) {
  const args = {
    domain: '',
    channelUrl: '',
    channelHandle: '',
    queries: [],
    extraQueries: [],
    rawQueries: false,
    queriesFile: '',
    linkedIn: undefined,
    windowState: 'minimized',
    openMonitor: false,
    out: '',
    chrome: '',
    profileDirectory: '',
    profileEmail: '',
    profileEmailFile: '',
    port: Number(process.env.DMF_BRIDGE_PORT) || DEFAULT_BRIDGE_PORT,
    handshakeTimeoutMs: 45000,
    timeoutMs: 600000
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--domain' || arg === '-d') {
      args.domain = next() || '';
    } else if (arg === '--channel-url' || arg === '--youtube') {
      args.channelUrl = String(next() || '').trim();
    } else if (arg === '--channel-handle' || arg === '--handle') {
      args.channelHandle = String(next() || '').trim();
    } else if (arg === '--query' || arg === '-q') {
      const val = next();
      if (val) args.queries.push(val);
    } else if (arg === '--queries') {
      const raw = next() || '';
      args.queries.push(...raw.split(';;').map(v => v.trim()).filter(Boolean));
    } else if (arg === '--extra-query') {
      const val = String(next() || '').trim();
      if (val) args.extraQueries.push(val);
    } else if (arg === '--extra-queries') {
      const raw = next() || '';
      args.extraQueries.push(...raw.split(';;').map(v => v.trim()).filter(Boolean));
    } else if (arg === '--raw-queries') {
      args.rawQueries = true;
    } else if (arg === '--queries-file') {
      args.queriesFile = next() || '';
    } else if (arg === '--linkedin') {
      const val = String(next() || '').toLowerCase();
      if (val === 'true' || val === '1' || val === 'yes') args.linkedIn = true;
      else if (val === 'false' || val === '0' || val === 'no') args.linkedIn = false;
    } else if (arg === '--window-state') {
      const val = String(next() || '').toLowerCase();
      args.windowState = val === 'focused' ? 'focused' : (val === 'normal' ? 'normal' : 'minimized');
    } else if (arg === '--open-monitor') {
      args.openMonitor = true;
    } else if (arg === '--out' || arg === '-o') {
      args.out = next() || '';
    } else if (arg === '--chrome') {
      args.chrome = next() || '';
    } else if (arg === '--profile-directory' || arg === '--profile') {
      args.profileDirectory = String(next() || '').trim();
    } else if (arg === '--profile-email') {
      args.profileEmail = String(next() || '').trim();
    } else if (arg === '--profile-email-file') {
      args.profileEmailFile = String(next() || '').trim();
    } else if (arg === '--port') {
      const parsedPort = Number(next());
      if (Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535) {
        args.port = parsedPort;
      }
    } else if (arg === '--handshake-timeout-ms') {
      args.handshakeTimeoutMs = Math.max(5000, Number(next()) || 45000);
    } else if (arg === '--timeout-ms') {
      args.timeoutMs = Math.max(30000, Number(next()) || 600000);
    } else if (!arg.startsWith('-') && !args.domain) {
      args.domain = arg;
    }
  }
  if (args.queriesFile) {
    const raw = fs.readFileSync(path.resolve(args.queriesFile), 'utf8');
    const lines = raw.split(/\r?\n/).map(v => v.trim()).filter(v => v && !v.startsWith('#'));
    args.queries.push(...lines);
  }
  return args;
}

export async function runOrchestratedSearch(options) {
  const domain = normalizeDomain(options.domain);
  if (!domain) {
    throw new Error('Missing --domain <company-url-or-domain>.');
  }
  const jobId = `job-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const token = crypto.randomBytes(16).toString('hex');

  return new Promise((resolve, reject) => {
    let settled = false;
    let handshakeDone = false;
    let jobClaimed = false;
    let claimReleaseTimer = null;
    let handshakeTimer = null;
    let overallTimer = null;

    const cleanup = () => {
      clearTimeout(claimReleaseTimer);
      clearTimeout(handshakeTimer);
      clearTimeout(overallTimer);
      server.close();
    };

    const fail = error => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    const finish = result => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const makeJobPayload = (port) => {
      const normalizedWindowState = options.windowState === 'focused'
        ? 'focused'
        : (options.windowState === 'normal' ? 'normal' : 'minimized');
      return {
        jobId,
        token,
        callbackUrl: `http://127.0.0.1:${port}`,
        domain,
        queries: Array.isArray(options.queries) && options.queries.length ? options.queries : undefined,
        extraQueries: Array.isArray(options.extraQueries) && options.extraQueries.length ? options.extraQueries : undefined,
        rawQueries: Boolean(options.rawQueries) || undefined,
        linkedIn: typeof options.linkedIn === 'boolean' ? options.linkedIn : undefined,
        windowState: normalizedWindowState,
        openMonitor: Boolean(options.openMonitor)
      };
    };

    const claimJob = () => {
      jobClaimed = true;
      clearTimeout(claimReleaseTimer);
      claimReleaseTimer = setTimeout(() => {
        if (!handshakeDone) jobClaimed = false;
      }, 10000);
    };

    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');

      if (req.method === 'GET' && reqUrl.pathname === '/next-job') {
        const origin = String(req.headers.origin || '').trim();
        if (origin && !origin.startsWith('chrome-extension://')) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Forbidden origin' }));
          return;
        }
        if (handshakeDone || jobClaimed) {
          res.writeHead(204, { 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        const address = server.address();
        if (!address || typeof address === 'string') {
          res.writeHead(503);
          res.end();
          return;
        }
        claimJob();
        console.error('[DMF] Extension service worker claimed job via /next-job.');
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, job: makeJobPayload(address.port) }));
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/dmf-bridge') {
        console.error('[DMF] Bridge page loaded by Chrome.');
        const address = server.address();
        if (!address || typeof address === 'string') {
          res.writeHead(503);
          res.end();
          return;
        }
        if (handshakeDone || jobClaimed) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(buildBridgeHtml({ alreadyClaimed: true, jobId }));
          return;
        }
        claimJob();
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(buildBridgeHtml(makeJobPayload(address.port)));
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/event') {
        let rawBody = '';
        req.on('data', chunk => {
          rawBody += chunk;
          if (rawBody.length > 5 * 1024 * 1024) {
            res.writeHead(413);
            res.end();
            req.destroy();
          }
        });
        req.on('end', () => {
          let body;
          try {
            body = JSON.parse(rawBody || '{}');
          } catch {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
            return;
          }
          if (body.jobId !== jobId || body.token !== token) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Unauthorized job token' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));

          const evt = body.event;
          if (evt === 'started') {
            handshakeDone = true;
            clearTimeout(claimReleaseTimer);
            clearTimeout(handshakeTimer);
            const totalQ = Array.isArray(body.queries) ? body.queries.length : 0;
            console.error(`[DMF] Background Chrome search started for ${body.domain} (${totalQ} ${totalQ === 1 ? 'query' : 'queries'}).`);
          } else if (evt === 'progress') {
            console.error(`[DMF] Collected "${body.queryLabel || 'search'}" (+${body.newUniqueCount || 0} new, ${body.totalSaved || 0} unique saved).`);
          } else if (evt === 'verification-required') {
            console.error(`[DMF] CAPTCHA / VERIFICATION NEEDED for "${body.queryLabel || 'search'}" — Chrome search window has been focused. Complete the verification in Chrome and the run will resume automatically.`);
          } else if (evt === 'error') {
            fail(new Error(body.error || 'Extension reported an error starting the search.'));
          } else if (evt === 'finished') {
            const channelFolderName = extractChannelFolderName(
              options.channelHandle || options.channelUrl,
              domain
            );
            const channelDir = path.join(RUNS_DIR, channelFolderName);
            fs.mkdirSync(channelDir, { recursive: true });
            const { jsonPath: outJsonPath, csvPath: outCsvPath } = resolveRunOutputPaths(channelDir, options.out);
            fs.mkdirSync(path.dirname(outJsonPath), { recursive: true });

            const resultPayload = {
              ok: body.phase === 'complete',
              phase: body.phase,
              runId: body.runId,
              domain: body.domain || domain,
              channelFolder: path.dirname(outJsonPath),
              queries: body.queries || [],
              queriesCompleted: body.queriesCompleted || 0,
              totalProfilesFound: body.totalProfilesFound || 0,
              uniqueCount: Array.isArray(body.savedRows) ? body.savedRows.length : 0,
              savedRows: body.savedRows || [],
              csv: body.csv || '',
              jsonPath: outJsonPath,
              csvPath: outCsvPath
            };
            fs.writeFileSync(outJsonPath, JSON.stringify(resultPayload, null, 2), 'utf8');
            fs.writeFileSync(outCsvPath, resultPayload.csv, 'utf8');
            console.error(`[DMF] Search ${body.phase}: ${resultPayload.uniqueCount} unique profiles saved -> ${outJsonPath}`);
            finish(resultPayload);
          }
        });
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    const preferredPort = Number.isInteger(options.port)
      ? options.port
      : (Number(process.env.DMF_BRIDGE_PORT) || DEFAULT_BRIDGE_PORT);
    let retriedEphemeral = false;

    server.on('error', err => {
      if (err && err.code === 'EADDRINUSE' && preferredPort !== 0 && !retriedEphemeral) {
        retriedEphemeral = true;
        console.error(`[DMF] Port ${preferredPort} is in use; falling back to an ephemeral port.`);
        server.listen(0, '127.0.0.1');
        return;
      }
      fail(err);
    });

    server.listen(preferredPort, '127.0.0.1', () => {
      const address = server.address();
      const bridgeUrl = `http://127.0.0.1:${address.port}/dmf-bridge?jobId=${encodeURIComponent(jobId)}`;
      console.error(`[DMF] Local bridge listening on http://127.0.0.1:${address.port} (extension auto-poll ready)`);
      const launched = launchUrlInChrome(bridgeUrl, {
        chromeOverride: options.chrome,
        profileDirectory: options.profileDirectory,
        profileEmail: options.profileEmail,
        profileEmailFile: options.profileEmailFile || DEFAULT_CHROME_PROFILE_EMAIL_FILE
      });
      const emailPart = launched.profileEmail ? ` (${launched.profileEmail})` : '';
      const profileSuffix = launched.profileDirectory ? `, profile: ${launched.profileDirectory}${emailPart}` : '';
      console.error(`[DMF] Triggered real Chrome session (${launched.launcher}${profileSuffix}) for ${domain}…`);

      handshakeTimer = setTimeout(() => {
        if (!handshakeDone) {
          fail(new Error(
            'Timed out waiting for the Decision Makers Finder Chrome extension to pick up the background search job. ' +
            'Ensure Chrome is running and reload the unpacked extension in chrome://extensions.'
          ));
        }
      }, options.handshakeTimeoutMs || 45000);

      overallTimer = setTimeout(() => {
        fail(new Error('Timed out waiting for the background Chrome search to finish.'));
      }, options.timeoutMs || 600000);
    });
  });
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.domain) {
    console.error('Usage: node orchestrator/run-search.mjs --domain <company-url> [--query "<q>"] [--queries "<q1>;;<q2>"] [--extra-query "<q>"] [--extra-queries "<q1>;;<q2>"] [--raw-queries] [--linkedin true|false] [--window-state minimized|normal|focused] [--profile-directory <name>] [--profile-email <email>] [--port <port>] [--out <file.json>]');
    process.exit(1);
  }
  const result = await runOrchestratedSearch(args);
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch(error => {
    console.error(`[DMF] Error: ${error.message}`);
    process.exit(1);
  });
}
