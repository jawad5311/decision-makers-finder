#!/usr/bin/env node
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const DEFAULT_SHEET_URL_FILE = path.join(ROOT_DIR, 'google-sheet-url.txt');
export const DEFAULT_CLIENT_SECRET_FILE = path.join(ROOT_DIR, 'oauth', 'client_secret.json');
export const DEFAULT_TOKEN_FILE = path.join(ROOT_DIR, 'oauth', 'token.json');

export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
export const DEFAULT_HEADERS = [
  'Date',
  'Company',
  'Domain',
  'Section',
  'Rank',
  'Tier',
  'Person',
  'LinkedIn URL',
  'Relevant Title',
  'Verification',
  'Link Analysis'
];

export function parseGoogleSheetUrl(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    let parsed;
    try {
      parsed = new URL(line);
    } catch {
      return { ok: false, error: `Invalid Google Sheet URL: "${line}"` };
    }
    const idMatch = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    if (!idMatch) {
      return { ok: false, error: `URL does not look like a Google Sheet (/spreadsheets/d/<id>): "${line}"` };
    }
    const spreadsheetId = idMatch[1];
    let gid = null;
    const hashGid = parsed.hash.match(/gid=(\d+)/i);
    const queryGid = parsed.searchParams.get('gid');
    if (hashGid) gid = Number(hashGid[1]);
    else if (queryGid && /^\d+$/.test(queryGid)) gid = Number(queryGid);
    return { ok: true, url: parsed.toString(), spreadsheetId, gid };
  }
  return {
    ok: false,
    error: `No Google Sheet URL found. Paste your spreadsheet URL in ${path.basename(DEFAULT_SHEET_URL_FILE)}.`
  };
}

export function readGoogleSheetUrlFile(filePath = DEFAULT_SHEET_URL_FILE) {
  if (!fs.existsSync(filePath)) {
    return { ok: false, error: `Google Sheet URL file not found: ${filePath}` };
  }
  return parseGoogleSheetUrl(fs.readFileSync(filePath, 'utf8'));
}

export function loadOAuthClientConfig(clientSecretPath = DEFAULT_CLIENT_SECRET_FILE) {
  const envId = String(process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
  const envSecret = String(process.env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
  if (envId && envSecret) {
    return {
      ok: true,
      source: 'env',
      clientId: envId,
      clientSecret: envSecret,
      authUri: 'https://accounts.google.com/o/oauth2/auth',
      tokenUri: 'https://oauth2.googleapis.com/token'
    };
  }
  if (!fs.existsSync(clientSecretPath)) {
    return {
      ok: false,
      error: `OAuth client credentials not found at ${clientSecretPath}. Download a Desktop App OAuth client JSON from Google Cloud Console and save it there (see oauth/client_secret.example.json), or set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET.`
    };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(clientSecretPath, 'utf8'));
    const cfg = raw.installed || raw.web || raw;
    if (!cfg?.client_id || !cfg?.client_secret) {
      return { ok: false, error: `Missing client_id or client_secret in ${clientSecretPath}.` };
    }
    return {
      ok: true,
      source: clientSecretPath,
      clientId: String(cfg.client_id).trim(),
      clientSecret: String(cfg.client_secret).trim(),
      authUri: cfg.auth_uri || 'https://accounts.google.com/o/oauth2/auth',
      tokenUri: cfg.token_uri || 'https://oauth2.googleapis.com/token'
    };
  } catch (error) {
    return { ok: false, error: `Could not parse ${clientSecretPath}: ${error.message}` };
  }
}

function base64Url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function openBrowserUrl(url) {
  if (process.platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return;
  }
  if (process.platform === 'darwin') {
    const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
    child.unref();
    return;
  }
  const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
  child.unref();
}

export async function authorizeOAuth({
  clientSecretPath = DEFAULT_CLIENT_SECRET_FILE,
  tokenPath = DEFAULT_TOKEN_FILE,
  timeoutMs = 300000
} = {}) {
  const client = loadOAuthClientConfig(clientSecretPath);
  if (!client.ok) throw new Error(client.error);

  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = base64Url(crypto.randomBytes(16));

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;

    const cleanup = () => {
      clearTimeout(timer);
      server.close();
    };
    const fail = err => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const done = value => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const server = http.createServer(async (req, res) => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        res.writeHead(503);
        res.end('Server closing');
        return;
      }
      const redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${address.port}`);
      if (reqUrl.pathname !== '/oauth2callback') {
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      const returnedError = reqUrl.searchParams.get('error');
      if (returnedError) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<h1>Authorization failed</h1><p>${returnedError}</p>`);
        fail(new Error(`Google OAuth error: ${returnedError}`));
        return;
      }

      const returnedState = reqUrl.searchParams.get('state');
      const code = reqUrl.searchParams.get('code');
      if (!code || returnedState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h1>Invalid OAuth state or missing authorization code</h1>');
        fail(new Error('Invalid OAuth state or missing authorization code.'));
        return;
      }

      try {
        const tokenRes = await fetch(client.tokenUri, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: client.clientId,
            client_secret: client.clientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
            code_verifier: codeVerifier
          })
        });
        const tokenData = await tokenRes.json();
        if (!tokenRes.ok || !tokenData.access_token) {
          throw new Error(`Token exchange failed (HTTP ${tokenRes.status}): ${JSON.stringify(tokenData)}`);
        }
        const savedToken = {
          access_token: tokenData.access_token,
          refresh_token: tokenData.refresh_token || null,
          token_type: tokenData.token_type || 'Bearer',
          scope: tokenData.scope || SHEETS_SCOPE,
          expiry_date: Date.now() + (Number(tokenData.expires_in || 3600) * 1000)
        };
        fs.mkdirSync(path.dirname(tokenPath), { recursive: true });
        fs.writeFileSync(tokenPath, JSON.stringify(savedToken, null, 2), 'utf8');

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body style="font-family:system-ui;padding:32px;background:#161618;color:#f5f5f7"><h2>Google Sheets authorized!</h2><p>You can close this tab and return to Antigravity.</p></body></html>');
        done({ ok: true, tokenPath, hasRefreshToken: Boolean(savedToken.refresh_token), scope: savedToken.scope });
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<h1>Token exchange failed</h1><p>${String(err.message || err)}</p>`);
        fail(err);
      }
    });

    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;
      const authUrl = new URL(client.authUri);
      authUrl.searchParams.set('client_id', client.clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', SHEETS_SCOPE);
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent');
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('state', state);

      console.error('[Sheets OAuth] Opening Google authorization page in your browser…');
      console.error(`[Sheets OAuth] If it does not open automatically, visit:\n${authUrl.toString()}`);
      openBrowserUrl(authUrl.toString());

      timer = setTimeout(() => {
        fail(new Error('Timed out waiting for Google OAuth authorization callback.'));
      }, timeoutMs);
    });
  });
}

export async function getValidAccessToken({
  clientSecretPath = DEFAULT_CLIENT_SECRET_FILE,
  tokenPath = DEFAULT_TOKEN_FILE,
  fetchImpl = fetch
} = {}) {
  if (!fs.existsSync(tokenPath)) {
    throw new Error(`Google OAuth token not found at ${tokenPath}. Run: node orchestrator/google-sheets.mjs auth`);
  }
  const token = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
  const expiresAt = Number(token.expiry_date || 0);
  if (token.access_token && expiresAt > Date.now() + 60000) {
    return token.access_token;
  }
  if (!token.refresh_token) {
    throw new Error('Google OAuth access token expired and no refresh_token is saved. Re-run: node orchestrator/google-sheets.mjs auth');
  }
  const client = loadOAuthClientConfig(clientSecretPath);
  if (!client.ok) throw new Error(client.error);

  const res = await fetchImpl(client.tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: token.refresh_token,
      grant_type: 'refresh_token'
    })
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Failed to refresh Google OAuth token (HTTP ${res.status}): ${JSON.stringify(data)}`);
  }
  const updated = {
    ...token,
    access_token: data.access_token,
    expiry_date: Date.now() + (Number(data.expires_in || 3600) * 1000)
  };
  fs.writeFileSync(tokenPath, JSON.stringify(updated, null, 2), 'utf8');
  return updated.access_token;
}

function escapeSheetName(title) {
  return `'${String(title).replace(/'/g, "''")}'`;
}

async function sheetsApiRequest(accessToken, url, options = {}, fetchImpl = fetch) {
  const res = await fetchImpl(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const errMsg = json?.error?.message || text || `HTTP ${res.status}`;
    throw new Error(`Google Sheets API error (HTTP ${res.status}): ${errMsg}`);
  }
  return json;
}

export async function resolveTargetSheet(accessToken, spreadsheetId, { gid = null, sheetName = '' } = {}, fetchImpl = fetch) {
  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties(sheetId,title,index)`;
  const meta = await sheetsApiRequest(accessToken, metaUrl, { method: 'GET' }, fetchImpl);
  const sheets = Array.isArray(meta.sheets) ? meta.sheets.map(s => s.properties) : [];
  if (!sheets.length) {
    throw new Error('Target spreadsheet contains no sheet tabs.');
  }
  let chosen = null;
  if (sheetName) {
    chosen = sheets.find(s => s.title.toLowerCase() === sheetName.toLowerCase());
    if (!chosen) {
      throw new Error(`Sheet tab "${sheetName}" not found. Available tabs: ${sheets.map(s => s.title).join(', ')}`);
    }
  } else if (Number.isInteger(gid)) {
    chosen = sheets.find(s => s.sheetId === gid) || sheets[0];
  } else {
    chosen = sheets[0];
  }
  return {
    spreadsheetTitle: meta.properties?.title || spreadsheetId,
    sheetId: chosen.sheetId,
    sheetTitle: chosen.title,
    availableTabs: sheets.map(s => s.title)
  };
}

export function normalizeEvaluatedRows(payload, { dateStr = new Date().toISOString().slice(0, 10) } = {}) {
  const company = String(payload?.company || payload?.targetCompany || payload?.domain || '').trim();
  const domain = String(payload?.domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];

  const buildRow = (item, defaultSection) => {
    const rowCompany = String(item.company || company || domain).trim();
    const rowDomain = String(item.domain || domain).trim();
    const section = String(item.section || defaultSection || 'Confirmed').trim();
    const rank = item.rank != null && item.rank !== '' ? String(item.rank) : '—';
    const tier = item.tier != null && item.tier !== '' ? String(item.tier) : '—';
    const person = String(item.person || item.name || 'Name unavailable').trim();
    const linkedinUrl = String(item.linkedinUrl || item.linkedInUrl || item.profileUrl || item.url || '').trim();
    const title = String(item.relevantTitle || item.title || 'Title unavailable').trim();
    const verification = String(item.verification || (section === 'Confirmed' ? 'Confirmed from supplied data' : 'Unconfirmed')).trim();
    const linkAnalysis = String(item.linkAnalysis || item.evidence || '').trim();
    return [
      String(item.date || dateStr),
      rowCompany,
      rowDomain,
      section,
      rank,
      tier,
      person,
      linkedinUrl,
      title,
      verification,
      linkAnalysis
    ];
  };

  const rows = [];
  if (Array.isArray(payload)) {
    for (const item of payload) rows.push(buildRow(item, item?.section || 'Confirmed'));
    return rows;
  }
  if (Array.isArray(payload?.confirmed)) {
    for (const item of payload.confirmed) rows.push(buildRow(item, 'Confirmed'));
  }
  if (Array.isArray(payload?.unconfirmed)) {
    for (const item of payload.unconfirmed) rows.push(buildRow(item, 'Unconfirmed'));
  }
  if (Array.isArray(payload?.rows)) {
    for (const item of payload.rows) rows.push(buildRow(item, item?.section || 'Confirmed'));
  }
  return rows;
}

export function dedupKeyForRow(row) {
  const companyKey = String(row[2] || row[1] || '').trim().toLowerCase();
  const urlRaw = String(row[7] || '').trim().toLowerCase().replace(/\/+$/, '');
  const personKey = String(row[6] || '').trim().toLowerCase();
  const identity = urlRaw && urlRaw !== 'not found' && urlRaw !== '—' ? urlRaw : personKey;
  return `${companyKey}||${identity}`;
}

export async function appendEvaluatedRows({
  payload,
  sheetUrl = '',
  sheetUrlFile = DEFAULT_SHEET_URL_FILE,
  sheetName = '',
  allowDuplicates = false,
  clientSecretPath = DEFAULT_CLIENT_SECRET_FILE,
  tokenPath = DEFAULT_TOKEN_FILE,
  fetchImpl = fetch
}) {
  const urlInfo = sheetUrl ? parseGoogleSheetUrl(sheetUrl) : readGoogleSheetUrlFile(sheetUrlFile);
  if (!urlInfo.ok) throw new Error(urlInfo.error);

  const accessToken = await getValidAccessToken({ clientSecretPath, tokenPath, fetchImpl });
  const target = await resolveTargetSheet(accessToken, urlInfo.spreadsheetId, { gid: urlInfo.gid, sheetName }, fetchImpl);
  const escapedTab = escapeSheetName(target.sheetTitle);

  const existingRange = encodeURIComponent(`${escapedTab}!A:K`);
  const existingData = await sheetsApiRequest(
    accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(urlInfo.spreadsheetId)}/values/${existingRange}`,
    { method: 'GET' },
    fetchImpl
  );
  const existingValues = Array.isArray(existingData.values) ? existingData.values : [];

  const needsHeader = existingValues.length === 0 || existingValues[0].every(cell => !String(cell || '').trim());
  if (needsHeader) {
    const headerRange = encodeURIComponent(`${escapedTab}!A1:K1`);
    await sheetsApiRequest(
      accessToken,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(urlInfo.spreadsheetId)}/values/${headerRange}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        body: JSON.stringify({ values: [DEFAULT_HEADERS] })
      },
      fetchImpl
    );
  }

  const existingKeys = new Set();
  const startRow = needsHeader ? 0 : 1;
  for (let i = startRow; i < existingValues.length; i += 1) {
    existingKeys.add(dedupKeyForRow(existingValues[i]));
  }

  const candidateRows = normalizeEvaluatedRows(payload);
  const rowsToAppend = [];
  let skippedDuplicates = 0;

  for (const row of candidateRows) {
    const key = dedupKeyForRow(row);
    if (!allowDuplicates && existingKeys.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    existingKeys.add(key);
    rowsToAppend.push(row);
  }

  if (rowsToAppend.length > 0) {
    const appendRange = encodeURIComponent(`${escapedTab}!A:K`);
    await sheetsApiRequest(
      accessToken,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(urlInfo.spreadsheetId)}/values/${appendRange}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({ values: rowsToAppend })
      },
      fetchImpl
    );
  }

  return {
    ok: true,
    spreadsheetId: urlInfo.spreadsheetId,
    spreadsheetTitle: target.spreadsheetTitle,
    sheetTitle: target.sheetTitle,
    sheetUrl: urlInfo.url,
    addedCount: rowsToAppend.length,
    skippedDuplicates,
    totalInputRows: candidateRows.length
  };
}

export async function checkStatus({
  sheetUrl = '',
  sheetUrlFile = DEFAULT_SHEET_URL_FILE,
  sheetName = '',
  clientSecretPath = DEFAULT_CLIENT_SECRET_FILE,
  tokenPath = DEFAULT_TOKEN_FILE,
  fetchImpl = fetch
} = {}) {
  const urlInfo = sheetUrl ? parseGoogleSheetUrl(sheetUrl) : readGoogleSheetUrlFile(sheetUrlFile);
  const clientInfo = loadOAuthClientConfig(clientSecretPath);
  const hasTokenFile = fs.existsSync(tokenPath);
  const result = {
    sheetUrlConfigured: urlInfo.ok,
    sheetUrl: urlInfo.ok ? urlInfo.url : null,
    spreadsheetId: urlInfo.ok ? urlInfo.spreadsheetId : null,
    gid: urlInfo.ok ? urlInfo.gid : null,
    sheetUrlError: urlInfo.ok ? null : urlInfo.error,
    oauthClientConfigured: clientInfo.ok,
    oauthClientSource: clientInfo.ok ? clientInfo.source : null,
    oauthClientError: clientInfo.ok ? null : clientInfo.error,
    oauthAuthorized: false,
    spreadsheetTitle: null,
    targetTab: null,
    ready: false
  };

  if (hasTokenFile && clientInfo.ok) {
    try {
      const accessToken = await getValidAccessToken({ clientSecretPath, tokenPath, fetchImpl });
      result.oauthAuthorized = true;
      if (urlInfo.ok) {
        const target = await resolveTargetSheet(accessToken, urlInfo.spreadsheetId, { gid: urlInfo.gid, sheetName }, fetchImpl);
        result.spreadsheetTitle = target.spreadsheetTitle;
        result.targetTab = target.sheetTitle;
        result.availableTabs = target.availableTabs;
        result.ready = true;
      }
    } catch (error) {
      result.oauthError = error.message;
    }
  }
  return result;
}

function parseCliArgs(argv) {
  const command = argv[0] || 'status';
  const opts = {
    input: '',
    sheetUrl: '',
    sheetUrlFile: DEFAULT_SHEET_URL_FILE,
    sheetName: '',
    allowDuplicates: false,
    clientSecretPath: DEFAULT_CLIENT_SECRET_FILE,
    tokenPath: DEFAULT_TOKEN_FILE
  };
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--input' || arg === '-i') opts.input = next() || '';
    else if (arg === '--sheet-url') opts.sheetUrl = next() || '';
    else if (arg === '--sheet-url-file') opts.sheetUrlFile = path.resolve(next() || DEFAULT_SHEET_URL_FILE);
    else if (arg === '--sheet-name' || arg === '--tab') opts.sheetName = next() || '';
    else if (arg === '--allow-duplicates') opts.allowDuplicates = true;
    else if (arg === '--client-secret') opts.clientSecretPath = path.resolve(next() || DEFAULT_CLIENT_SECRET_FILE);
    else if (arg === '--token') opts.tokenPath = path.resolve(next() || DEFAULT_TOKEN_FILE);
  }
  return { command, opts };
}

async function main() {
  const { command, opts } = parseCliArgs(process.argv.slice(2));
  if (command === 'auth') {
    const res = await authorizeOAuth({
      clientSecretPath: opts.clientSecretPath,
      tokenPath: opts.tokenPath
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (command === 'status') {
    const res = await checkStatus(opts);
    console.log(JSON.stringify(res, null, 2));
    if (!res.ready) process.exitCode = 1;
    return;
  }
  if (command === 'append') {
    if (!opts.input) {
      throw new Error('Missing --input <evaluated-json-file>');
    }
    const raw = fs.readFileSync(path.resolve(opts.input), 'utf8');
    const payload = JSON.parse(raw);
    const res = await appendEvaluatedRows({ ...opts, payload });
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  console.error('Usage: node orchestrator/google-sheets.mjs <status|auth|append> [--input <file.json>] [--sheet-url <url>] [--sheet-name <tab>] [--allow-duplicates]');
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch(error => {
    console.error(`[Sheets] Error: ${error.message}`);
    process.exit(1);
  });
}
