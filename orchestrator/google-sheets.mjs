#!/usr/bin/env node
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isValidEmail, uploadDecisionMaker } from './upload-contact.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const DEFAULT_SHEET_URL_FILE = path.join(ROOT_DIR, 'google-sheet-url.txt');
export const DEFAULT_CLIENT_SECRET_FILE = path.join(ROOT_DIR, 'oauth', 'client_secret.json');
export const DEFAULT_TOKEN_FILE = path.join(ROOT_DIR, 'oauth', 'token.json');

export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
export const DEFAULT_HEADERS = [
  'First Name',
  'Last Name',
  'eMail',
  'Additional eMails',
  'eMail Source',
  'Phone',
  'Relevancy',
  'Title / Role',
  'YouTube Channel Name',
  'YouTube Channel Link',
  'Channel Category',
  'Lead Source',
  'Subscribers',
  'Niche',
  'Website',
  'Country',
  'LinkedIn',
  'LinkedIn Activity',
  'Lead Type',
  'Upwork Job Desc',
  'Good Points',
  'Issues',
  'Facebook Link',
  'Instagram Link',
  'Tiktok Link',
  'Other Links',
  'Lead Submitted By',
  'Tags',
  'GHL Contact ID',
  'Analysis Date',
  'Comments'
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

export function columnIndexToLetter(index) {
  let n = Number(index) + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters || 'A';
}

export function normalizeChannelUrl(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s.startsWith('@')) {
    s = `youtube.com/${s}`;
  }
  s = s
    .replace(/^https?:\/\//, '')
    .replace(/^(?:www\.|m\.)?/, '')
    .split(/[?#]/)[0]
    .replace(/\/(?:videos|featured|about|streams|shorts|playlists|community|posts)\/?$/i, '')
    .replace(/\/+$/, '');
  return s;
}

function splitPersonName(fullName) {
  const cleaned = String(fullName || '').trim();
  if (!cleaned || cleaned === 'Name unavailable' || cleaned === '—') {
    return { firstName: '', lastName: '' };
  }
  const parts = cleaned.split(/\s+/);
  return {
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' ')
  };
}

export function extractNameFromLinkedInUrl(linkedinUrl) {
  const raw = String(linkedinUrl || '').trim();
  if (!raw) return { firstName: '', lastName: '' };
  const match = raw.match(/\/in\/([^/?#]+)/i);
  if (!match) return { firstName: '', lastName: '' };
  let slug = match[1];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // keep raw slug if malformed percent-encoding
  }
  const tokens = slug.split(/[-_]+/).map(t => t.trim()).filter(Boolean);
  while (tokens.length > 1) {
    const last = tokens[tokens.length - 1];
    const isNumericOnly = /^\d+$/.test(last);
    const isLinkedInHash = last.length >= 6 && /[a-z]/i.test(last) && /\d/.test(last);
    if (isNumericOnly || isLinkedInHash) {
      tokens.pop();
    } else {
      break;
    }
  }
  const words = tokens
    .filter(t => /[a-z]/i.test(t))
    .map(t => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());
  return {
    firstName: words[0] || '',
    lastName: words.slice(1).join(' ')
  };
}

export function resolveContactName(item) {
  const explicitFirst = String(item?.firstName ?? '').trim();
  const explicitLast = String(item?.lastName ?? '').trim();
  const isValidExplicit = (v) => Boolean(v) && v !== 'Name unavailable' && v !== '—';
  if (isValidExplicit(explicitFirst) || isValidExplicit(explicitLast)) {
    return {
      firstName: isValidExplicit(explicitFirst) ? explicitFirst : '',
      lastName: isValidExplicit(explicitLast) ? explicitLast : ''
    };
  }
  const person = String(item?.person || item?.name || '').trim();
  if (person && person !== 'Name unavailable' && person !== '—') {
    return splitPersonName(person);
  }
  const linkedinUrl = String(item?.linkedinUrl || item?.linkedInUrl || item?.profileUrl || item?.url || '').trim();
  return extractNameFromLinkedInUrl(linkedinUrl);
}

export function normalizeDomainForDedup(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split(/[/?#]/)[0];
}

function normalizeLinkedInForDedup(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^(?:[a-z]{2,3}\.)?linkedin\.com/, 'linkedin.com')
    .replace(/\/+$/, '');
}

function extractContactsFromPayload(payload, { includeUnconfirmed = false } = {}) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.confirmed)) {
    return [
      ...payload.confirmed,
      ...(includeUnconfirmed && Array.isArray(payload?.unconfirmed) ? payload.unconfirmed : [])
    ];
  }
  if (Array.isArray(payload?.rows)) return payload.rows;
  return [];
}

export function resolveRelevancy(item) {
  const explicit = String(item?.relevancy ?? '').trim();
  if (explicit) {
    const lower = explicit.toLowerCase();
    if (lower.includes('decision')) return 'Decision Maker';
    if (lower.includes('relevant')) return 'Relevant';
    return explicit;
  }
  const title = String(item?.relevantTitle || item?.title || item?.role || '').trim();
  const tier = Number(item?.tier);
  if (/\b(assistant|coordinator|specialist|associate|intern|analyst|junior|jr\.?|administrator|support|representative|rep|editor|strategist|executive assistant|deputy|assistant manager)\b/i.test(title)) {
    return 'Relevant';
  }
  if (
    /\b(founder|co-founder|cofounder|owner|ceo|chief executive|president|cmo|chief marketing|managing director|partner|vp|vice president|head of|director)\b/i.test(title) ||
    [1, 2, 3, 4, 5, 7, 8].includes(tier)
  ) {
    return 'Decision Maker';
  }
  return 'Relevant';
}

export function normalizeEvaluatedRows(
  payload,
  {
    headers = DEFAULT_HEADERS,
    includeUnconfirmed = false,
    includeRelevant = false,
    mainBusinessName = '',
    mainWebsite = '',
    mainYoutube = '',
    mainSubscribers = '',
    mainCountry = '',
    mainLeadType = ''
  } = {}
) {
  const company = String(mainBusinessName || payload?.businessName || payload?.company || payload?.targetCompany || '').trim();
  const website = String(mainWebsite || payload?.website || payload?.domain || '').trim();
  const youtube = String(mainYoutube || payload?.channelUrl || payload?.youtubeChannelLink || payload?.youtube || '').trim();
  const subscribers = String(mainSubscribers ?? payload?.subscribers ?? '').trim();
  const country = String(mainCountry || payload?.country || '').trim();
  const leadType = String(mainLeadType || payload?.leadType || '').trim();
  const contacts = extractContactsFromPayload(payload, { includeUnconfirmed }).filter(
    item => includeRelevant || resolveRelevancy(item) === 'Decision Maker'
  );

  return contacts.map(item => {
    const { firstName, lastName } = resolveContactName(item);
    const rawTitle = String(item.relevantTitle || item.title || item.role || '').trim();
    const title = rawTitle && rawTitle !== 'Title unavailable' ? rawTitle : '';
    const linkedinUrl = String(item.linkedinUrl || item.linkedInUrl || item.profileUrl || item.url || '').trim();
    const rowCompany = String(company || item.businessName || item.company || '').trim();
    const rowWebsite = String(website || item.website || item.domain || '').trim();
    const rowYoutube = String(youtube || item.youtubeChannelLink || item.youtube || '').trim();
    const rowSubscribers = String(subscribers || (item.subscribers != null ? item.subscribers : '')).trim();
    const rowCountry = String(country || item.country || '').trim();
    const rowLeadType = String(leadType || item.leadType || '').trim();
    const relevancy = resolveRelevancy(item);

    const byHeader = {
      'first name': firstName,
      'last name': lastName,
      'relevancy': relevancy,
      'title / role': title,
      'youtube channel name': rowCompany,
      'business name': rowCompany,
      'youtube channel link': rowYoutube,
      'subscribers': rowSubscribers,
      'website': rowWebsite,
      'country': rowCountry,
      'linkedin': linkedinUrl,
      'lead type': rowLeadType
    };

    return headers.map(h => byHeader[String(h || '').trim().toLowerCase()] ?? '');
  });
}

function findChannelNameColumn(headers, fallback = 8) {
  const names = headers.map(header => String(header || '').trim().toLowerCase());
  const channelNameIndex = names.indexOf('youtube channel name');
  if (channelNameIndex !== -1) return channelNameIndex;

  const legacyIndex = names.indexOf('business name');
  return legacyIndex !== -1 ? legacyIndex : fallback;
}

export function dedupKeyForRow(row, headers = DEFAULT_HEADERS) {
  const findCol = (name, fallbackIdx) => {
    const idx = headers.findIndex(h => String(h || '').trim().toLowerCase() === name);
    return idx !== -1 ? idx : fallbackIdx;
  };
  const websiteIdx = findCol('website', 14);
  const businessIdx = findChannelNameColumn(headers);
  const linkedinIdx = findCol('linkedin', 16);
  const firstIdx = findCol('first name', 0);
  const lastIdx = findCol('last name', 1);

  const companyKey =
    normalizeDomainForDedup(row[websiteIdx]) ||
    String(row[businessIdx] || '').trim().toLowerCase();
  const urlRaw = normalizeLinkedInForDedup(row[linkedinIdx]);
  const personKey = [row[firstIdx], row[lastIdx]]
    .map(v => String(v || '').trim().toLowerCase())
    .filter(Boolean)
    .join(' ');
  const identity = urlRaw && urlRaw !== 'not found' && urlRaw !== '—' ? urlRaw : personKey;
  return `${companyKey}||${identity}`;
}

export function isShortlisted(email) {
  return /^[^\s@]+@shortlisted-channel\.com$/i.test(String(email || '').trim());
}

export function personKey(first, last, url) {
  const profile = normalizeLinkedInForDedup(String(url || '').split(/[?#]/)[0]);
  if (profile.startsWith('linkedin.com/in/')) return profile;
  return [first, last].map(v => String(v || '').trim().toLowerCase()).join(' ').trim();
}

function channelMarker(rows, matches) {
  const markers = rows.flatMap((r, i) =>
    i && String(r[0] || '').trim().toUpperCase() === 'ADD NEW CHANNELS BELOW' ? [i] : []
  );
  if (markers.length !== 1 || matches.includes(markers[0])) {
    throw new Error('Expected one ADD NEW CHANNELS BELOW marker in column A.');
  }
  return markers[0];
}

function moveRows(rows, sheetId, anchor, originals, requests) {
  // Track original row identities as each move changes both the marker and later source indices.
  const order = rows.map((_, i) => i);

  for (const original of originals) {
    const from = order.indexOf(original);
    const destinationIndex = order.indexOf(anchor) + 1;
    if (from !== destinationIndex) {
      requests.push({ moveDimension: { source: { sheetId, dimension: 'ROWS', startIndex: from, endIndex: from + 1 }, destinationIndex } });
      order.splice(from, 1);
      order.splice(order.indexOf(anchor) + 1, 0, original);
    }
    anchor = original;
  }
  return order;
}

async function syncChannelGroup({
  urlInfo, accessToken, target, existingValues: rows, targetChannelKey, payload,
  includeUnconfirmed, includeRelevant, fetchImpl
}) {
  const names = (rows[0] || []).map(h => String(h).trim().toLowerCase());
  const column = name => {
    const i = names.indexOf(name);
    if (i < 0 || names.lastIndexOf(name) !== i) throw new Error('Expected one column: ' + name);
    return i;
  };
  const youtube = column('youtube channel link');
  const matches = rows.flatMap((row, i) =>
    i && normalizeChannelUrl(row[youtube]) === targetChannelKey ? [i] : []
  );
  const email = column('email');

  const all = extractContactsFromPayload(payload, { includeUnconfirmed });
  const contacts = all.filter(c => includeRelevant || resolveRelevancy(c) === 'Decision Maker');
  const summary = {
    ok: true, spreadsheetId: urlInfo.spreadsheetId, spreadsheetTitle: target.spreadsheetTitle,
    sheetTitle: target.sheetTitle, sheetUrl: urlInfo.url, channelRowMatched: !!matches.length,
    matchedRowNumbers: matches.map(i => i + 1), insertedAtRow: null, updatedCount: 0, addedCount: 0,
    skippedDuplicates: 0, skippedNonDecisionMakers: all.length - contacts.length, totalInputRows: all.length
  };
  if (!matches.length) return { ...summary, skippedReason: 'No source row for channel' };
  if (!contacts.length) return { ...summary, skippedReason: 'No qualifying contacts' };

  const marker = channelMarker(rows, matches);
  const [first, last, relevance, title, site, linkedin, ghl, job] = [
    'first name', 'last name', 'relevancy', 'title / role', 'website', 'linkedin', 'ghl contact id', 'upwork job desc'
  ].map(column);
  const website = String(payload.website || '').trim() ||
    matches.map(i => String(rows[i][site] || '').trim()).find(Boolean);
  if (!website) throw new Error('Website missing for this channel. Ask the user for the website URL before syncing.');

  const priority = value => Number(value) > 0 ? Number(value) : Infinity;
  contacts.sort((a, b) => priority(a.rank) - priority(b.rank) || priority(a.tier) - priority(b.tier));
  const seen = new Set();
  const ordered = [...matches.filter(i => i > marker), ...matches.filter(i => i < marker)];
  const channelColumn = findChannelNameColumn(names, -1);
  const clean = value => String(value ?? '').trim().toLowerCase();
  const placeholder = matches.find(i => isShortlisted(rows[i][email]) &&
    ![last, relevance, linkedin, title].some(col => clean(rows[i][col])) &&
    (!clean(rows[i][first]) || clean(rows[i][first]) === clean(rows[i][channelColumn])));
  const source = placeholder ?? ordered[0];
  const ranked = [];
  const entries = new Map(ordered.map(original => [original, { original }]));
  const additions = [];
  for (const c of contacts) {
    const { firstName, lastName } = resolveContactName(c);
    const url = String(c.linkedinUrl || c.linkedInUrl || c.profileUrl || c.url || '').trim();
    const key = personKey(firstName, lastName, url);
    if (!key) throw new Error('Missing contact identity');
    if (seen.has(key)) {
      summary.skippedDuplicates++;
      continue;
    }
    seen.add(key);
    const existing = ordered.find(i => i !== placeholder && personKey(rows[i][first], rows[i][last], rows[i][linkedin]) === key);
    const entry = entries.get(existing) || {};
    if (existing === undefined) additions.push(entry);
    ranked.push(entry);
    const role = String(c.relevantTitle || c.title || c.role || '').trim();
    entry.fields = [
      [first, firstName], [last, lastName], [relevance, resolveRelevancy(c)],
      [title, role === 'Title unavailable' ? '' : role], [site, website], [linkedin, url]
    ];
  }
  let merged;
  let group = [...entries.values(), ...additions];
  if (placeholder !== undefined) {
    const lead = ranked[0];
    if (lead.original !== undefined && !rows[lead.original][ghl]) {
      merged = lead.original;
      entries.delete(merged);
    }
    if (lead.original === undefined || merged !== undefined) {
      entries.delete(source);
      lead.original = source;
      group = [...ranked, ...[...entries.values()].filter(entry => !entry.fields)];
    }
  }
  summary.updatedCount = group.filter(entry => entry.fields && entry.original !== undefined).length;
  summary.addedCount = group.filter(entry => entry.original === undefined).length;

  const { sheetId } = target;
  const requests = [];
  const dimension = (startIndex, count = 1) => ({
    sheetId, dimension: 'ROWS', startIndex, endIndex: startIndex + count
  });
  const originals = group.map(e => e.original).filter(i => i !== undefined);
  if (merged !== undefined) originals.push(merged);
  const order = moveRows(rows, sheetId, marker, originals, requests);
  const start = order.indexOf(marker) + 1;
  summary.firstRowNumber = start + 1;
  summary.lastRowNumber = start + group.length;
  const grid = (i, count = 1) => ({ sheetId, startRowIndex: i, endRowIndex: i + count });
  const write = (rowIndex, columnIndex, value) => requests.push({
    updateCells: {
      start: { sheetId, rowIndex, columnIndex },
      rows: [{ values: [value ? { userEnteredValue: { stringValue: String(value) } } : {}] }],
      fields: 'userEnteredValue'
    }
  });
  if (merged !== undefined) {
    const from = order.indexOf(merged);
    const lead = group[0];
    for (const [col, value] of rows[merged].entries()) {
      if (!value || col === ghl || lead.fields.some(([field]) => field === col)) continue;
      if (rows[source][col] && rows[source][col] !== value && !['email', 'tags'].includes(names[col])) {
        throw new Error('Conflicting channel values in ' + names[col]);
      }
      if (rows[source][col] !== value) lead.fields.push([col, value]);
    }
    requests.push({ deleteDimension: { range: dimension(from) } });
  }
  const channelFields = new Set(['youtube channel name', 'business name', 'youtube channel link',
    'channel category', 'subscribers', 'niche', 'country', 'lead type',
    'channel strengths', 'issues', 'lead submitted by', 'analysis date']);
  const shared = ['lead source', 'upwork job desc', 'other links'].map(name => names.indexOf(name));
  for (const [offset, entry] of group.entries()) {
    const index = start + offset;
    if (entry.original === undefined) {
      summary.insertedAtRow ??= index + 1;
      requests.push({ insertDimension: { range: dimension(index), inheritFromBefore: true } });
      // Copy only channel metadata. The source may already contain a person's data.
      for (const [col, name] of names.entries()) {
        if (!channelFields.has(name)) continue;
        const bounds = { startColumnIndex: col, endColumnIndex: col + 1 };
        requests.push({ copyPaste: {
          source: { ...grid(order.indexOf(source)), ...bounds }, destination: { ...grid(index), ...bounds },
          pasteType: 'PASTE_NORMAL'
        } });
      }
    }
    if (entry.fields && entry.original !== source) {
      for (const col of shared) {
        const value = rows[source][col];
        if (!value || rows[entry.original]?.[col]) continue;
        if (names[col] === 'other links' && source !== placeholder && !String(value).includes('upwork.com/jobs/')) continue;
        entry.fields.push([col, value]);
      }
    }
    for (const [col, value] of entry.fields || []) write(index, col, value);
  }
  requests.push(
    { repeatCell: {
      range: { ...grid(start, group.length), startColumnIndex: job, endColumnIndex: job + 1 },
      cell: { userEnteredFormat: { wrapStrategy: 'CLIP' } }, fields: 'userEnteredFormat.wrapStrategy'
    } },
    { updateDimensionProperties: {
      range: dimension(start, group.length), properties: { pixelSize: 23 }, fields: 'pixelSize'
    } }
  );
  await sheetsApiRequest(accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(urlInfo.spreadsheetId)}:batchUpdate`,
    { method: 'POST', body: JSON.stringify({ requests }) }, fetchImpl);

  // Re-read the marker and the moved block before reporting a successful sync.
  const range = encodeURIComponent(`${escapeSheetName(target.sheetTitle)}!A:AZ`);
  const { values = [] } = await sheetsApiRequest(accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(urlInfo.spreadsheetId)}/values/${range}`,
    { method: 'GET' }, fetchImpl);
  const saved = values.flatMap((row, i) => normalizeChannelUrl(row[youtube]) === targetChannelKey ? [i] : []);
  const complete = saved.length === group.length && channelMarker(values, saved) === start - 1;
  const verified = complete && group.every(({ original, fields }, i) => {
    const row = values[start + i];
    return row && normalizeChannelUrl(row[youtube]) === targetChannelKey &&
      (row[ghl] ?? '') === (rows[original]?.[ghl] ?? '') &&
      (fields || []).every(([col, value]) => (row[col] ?? '') === value);
  });
  if (!verified) throw new Error('Sheets accepted the write but channel verification failed. Inspect the group before retrying.');
  return { ...summary, verified };
}

export async function appendEvaluatedRows({
  payload,
  channelUrl = '',
  includeUnconfirmed = false,
  includeRelevant = false,
  sheetUrl = '',
  sheetUrlFile = DEFAULT_SHEET_URL_FILE,
  sheetName = '',
  allowDuplicates = false,
  clientSecretPath = DEFAULT_CLIENT_SECRET_FILE,
  tokenPath = DEFAULT_TOKEN_FILE,
  fetchImpl = fetch
}) {
  const { urlInfo, accessToken, target, escapedTab, existingValues } = await readContactSheet({
    sheetUrl, sheetUrlFile, sheetName, clientSecretPath, tokenPath, fetchImpl
  });
  const targetChannelKey = normalizeChannelUrl(
    channelUrl || payload?.channelUrl || payload?.youtubeChannelLink || payload?.youtube || ''
  );
  if (targetChannelKey) {
    return syncChannelGroup({
      urlInfo, accessToken, target, existingValues, targetChannelKey, payload,
      includeUnconfirmed, includeRelevant, fetchImpl
    });
  }

  const needsHeader = existingValues.length === 0 || existingValues[0].every(cell => !String(cell || '').trim());
  const activeHeaders = needsHeader ? DEFAULT_HEADERS : existingValues[0];
  if (needsHeader) {
    const lastHeaderCol = columnIndexToLetter(DEFAULT_HEADERS.length - 1);
    const headerRange = encodeURIComponent(`${escapedTab}!A1:${lastHeaderCol}1`);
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

  const findCol = (name, fallbackIdx) => {
    const idx = activeHeaders.findIndex(h => String(h || '').trim().toLowerCase() === name);
    return idx !== -1 ? idx : fallbackIdx;
  };
  const firstNameCol = findCol('first name', 0);
  const lastNameCol = findCol('last name', 1);
  const relevancyCol = findCol('relevancy', 6);
  const titleCol = findCol('title / role', 7);
  const businessNameCol = findChannelNameColumn(activeHeaders);
  const youtubeCol = findCol('youtube channel link', 9);
  const subscribersCol = findCol('subscribers', 12);
  const websiteCol = findCol('website', 14);
  const countryCol = findCol('country', 15);
  const linkedinCol = findCol('linkedin', 16);
  const leadTypeCol = findCol('lead type', 18);

  const allContacts = extractContactsFromPayload(payload, { includeUnconfirmed });
  const contacts = allContacts.filter(
    contact => includeRelevant || resolveRelevancy(contact) === 'Decision Maker'
  );
  const skippedNonDecisionMakers = allContacts.length - contacts.length;
  const targetDomainKey = normalizeDomainForDedup(payload?.website || payload?.domain || '');
  const matchedRowIndices = [];
  for (let i = 1; i < existingValues.length; i++) {
    const row = existingValues[i];
    const matches = targetDomainKey && normalizeDomainForDedup(row[websiteCol]) === targetDomainKey;
    if (matches) matchedRowIndices.push(i);
  }

  const mainRow = matchedRowIndices.length > 0 ? (existingValues[matchedRowIndices[0]] || []) : null;
  const channelBusinessName = String(
    mainRow?.[businessNameCol] || payload?.businessName || payload?.company || payload?.targetCompany || ''
  ).trim();
  const channelWebsite = String(mainRow?.[websiteCol] || payload?.website || payload?.domain || '').trim();
  const channelYoutube = String(
    mainRow?.[youtubeCol] || channelUrl || payload?.channelUrl || payload?.youtubeChannelLink || payload?.youtube || ''
  ).trim();
  const channelSubscribers = String(
    mainRow?.[subscribersCol] ?? payload?.subscribers ?? ''
  ).trim();
  const channelCountry = String(
    mainRow?.[countryCol] || payload?.country || ''
  ).trim();
  const channelLeadType = String(
    mainRow?.[leadTypeCol] || payload?.leadType || ''
  ).trim();

  const existingKeys = new Set();
  if (matchedRowIndices.length === 0) {
    const startRow = needsHeader ? 0 : 1;
    for (let i = startRow; i < existingValues.length; i += 1) {
      existingKeys.add(dedupKeyForRow(existingValues[i], activeHeaders));
    }
  }

  const updatedRowIndices = new Set();
  const queuedInsertKeys = new Set();
  const cellUpdates = [];
  const rowsToInsert = [];
  let updatedCount = 0;
  let skippedDuplicates = 0;

  for (const contact of contacts) {
    const { firstName, lastName } = resolveContactName(contact);
    const relevancy = resolveRelevancy(contact);
    const rawTitle = String(contact.relevantTitle || contact.title || contact.role || '').trim();
    const title = rawTitle && rawTitle !== 'Title unavailable' ? rawTitle : '';
    const linkedinUrl = String(contact.linkedinUrl || contact.linkedInUrl || contact.profileUrl || contact.url || '').trim();
    const linkedinKey = normalizeLinkedInForDedup(linkedinUrl);
    const businessName = String(channelBusinessName || contact.businessName || contact.company || '').trim();
    const website = String(channelWebsite || contact.website || contact.domain || '').trim();
    const youtube = String(channelYoutube || contact.youtubeChannelLink || contact.youtube || '').trim();
    const subscribers = String(channelSubscribers || (contact.subscribers != null ? contact.subscribers : '')).trim();
    const country = String(channelCountry || contact.country || '').trim();
    const leadType = String(channelLeadType || contact.leadType || '').trim();

    let matchedRowIdx = -1;
    if (matchedRowIndices.length > 0 && linkedinKey && linkedinKey !== 'not found' && linkedinKey !== '—') {
      matchedRowIdx = matchedRowIndices.find(
        rIdx => normalizeLinkedInForDedup(existingValues[rIdx]?.[linkedinCol]) === linkedinKey
      ) ?? -1;
    }

    if (matchedRowIdx === -1 && relevancy === 'Unconfirmed') {
      const key = personKey(firstName, lastName, linkedinUrl);
      matchedRowIdx = matchedRowIndices.find(i => personKey(existingValues[i][firstNameCol],
        existingValues[i][lastNameCol], existingValues[i][linkedinCol]) === key) ?? -1;
    }

    if (matchedRowIdx !== -1) {
      if (updatedRowIndices.has(matchedRowIdx)) {
        skippedDuplicates += 1;
        continue;
      }
      updatedRowIndices.add(matchedRowIdx);
      updatedCount += 1;

      const existingRow = existingValues[matchedRowIdx] || [];
      const rowNum = matchedRowIdx + 1;
      const pushCell = (colIdx, val) => {
        if (colIdx < 0) return;
        cellUpdates.push({
          range: `${escapedTab}!${columnIndexToLetter(colIdx)}${rowNum}`,
          values: [[val]]
        });
      };

      if (firstName) pushCell(firstNameCol, firstName);
      if (lastName) pushCell(lastNameCol, lastName);
      if (relevancy) pushCell(relevancyCol, relevancy);
      if (title) pushCell(titleCol, title);
      if (linkedinUrl && linkedinKey !== 'not found' && linkedinKey !== '—') pushCell(linkedinCol, linkedinUrl);
      if (!String(existingRow[businessNameCol] || '').trim() && businessName) {
        pushCell(businessNameCol, businessName);
      }
      if (!String(existingRow[youtubeCol] || '').trim() && youtube) {
        pushCell(youtubeCol, youtube);
      }
      if (!String(existingRow[subscribersCol] || '').trim() && subscribers) {
        pushCell(subscribersCol, subscribers);
      }
      if (!String(existingRow[websiteCol] || '').trim() && website) {
        pushCell(websiteCol, website);
      }
      if (!String(existingRow[countryCol] || '').trim() && country) {
        pushCell(countryCol, country);
      }
      if (!String(existingRow[leadTypeCol] || '').trim() && leadType) {
        pushCell(leadTypeCol, leadType);
      }
      continue;
    }

    const batchKey = (linkedinKey && linkedinKey !== 'not found' && linkedinKey !== '—')
      ? linkedinKey
      : `${firstName} ${lastName}`.trim().toLowerCase();
    if (!allowDuplicates && batchKey && queuedInsertKeys.has(batchKey)) {
      skippedDuplicates += 1;
      continue;
    }

    const row = new Array(activeHeaders.length).fill('');
    if (firstNameCol >= 0) row[firstNameCol] = firstName;
    if (lastNameCol >= 0) row[lastNameCol] = lastName;
    if (relevancyCol >= 0) row[relevancyCol] = relevancy;
    if (titleCol >= 0) row[titleCol] = title;
    if (businessNameCol >= 0) row[businessNameCol] = businessName;
    if (youtubeCol >= 0) row[youtubeCol] = youtube;
    if (subscribersCol >= 0) row[subscribersCol] = subscribers;
    if (websiteCol >= 0) row[websiteCol] = website;
    if (countryCol >= 0) row[countryCol] = country;
    if (linkedinCol >= 0) row[linkedinCol] = linkedinUrl;
    if (leadTypeCol >= 0) row[leadTypeCol] = leadType;

    if (matchedRowIndices.length === 0 && !allowDuplicates) {
      const globalKey = dedupKeyForRow(row, activeHeaders);
      if (existingKeys.has(globalKey)) {
        skippedDuplicates += 1;
        continue;
      }
      existingKeys.add(globalKey);
    }

    if (batchKey) queuedInsertKeys.add(batchKey);
    rowsToInsert.push(row);
  }

  // 1. Update matched rows FIRST while 1-based row numbers are unchanged.
  if (cellUpdates.length > 0) {
    await sheetsApiRequest(
      accessToken,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(urlInfo.spreadsheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: cellUpdates
        })
      },
      fetchImpl
    );
  }

  // Insert and populate together so failed writes cannot leave empty rows.
  let insertedAtRow = null;
  if (rowsToInsert.length > 0) {
    if (matchedRowIndices.length > 0) {
      const matchedSet = new Set(matchedRowIndices);
      let endIdx = matchedRowIndices[0];
      while (matchedSet.has(endIdx + 1)) {
        endIdx += 1;
      }
      const insertStartIndex = endIdx + 1;
      insertedAtRow = insertStartIndex + 1; // 1-based sheet row number

      await sheetsApiRequest(
        accessToken,
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(urlInfo.spreadsheetId)}:batchUpdate`,
        {
          method: 'POST',
          body: JSON.stringify({
            requests: [
              {
                insertDimension: {
                  range: {
                    sheetId: target.sheetId,
                    dimension: 'ROWS',
                    startIndex: insertStartIndex,
                    endIndex: insertStartIndex + rowsToInsert.length
                  },
                  inheritFromBefore: true
                }
              },
              {
                updateCells: {
                  start: { sheetId: target.sheetId, rowIndex: insertStartIndex, columnIndex: 0 },
                  rows: rowsToInsert.map(row => ({
                    values: row.map(value => value ? { userEnteredValue: { stringValue: String(value) } } : {})
                  })),
                  fields: 'userEnteredValue'
                }
              }
            ]
          })
        },
        fetchImpl
      );

    } else {
      const appendRange = encodeURIComponent(`${escapedTab}!A:AZ`);
      await sheetsApiRequest(
        accessToken,
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(urlInfo.spreadsheetId)}/values/${appendRange}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
        {
          method: 'POST',
          body: JSON.stringify({ values: rowsToInsert })
        },
        fetchImpl
      );
    }
  }

  return {
    ok: true,
    spreadsheetId: urlInfo.spreadsheetId,
    spreadsheetTitle: target.spreadsheetTitle,
    sheetTitle: target.sheetTitle,
    sheetUrl: urlInfo.url,
    channelRowMatched: matchedRowIndices.length > 0,
    matchedRowNumbers: matchedRowIndices.map(i => i + 1),
    insertedAtRow,
    updatedCount,
    addedCount: rowsToInsert.length,
    skippedDuplicates,
    skippedNonDecisionMakers,
    totalInputRows: allContacts.length
  };
}

export const syncChannelContacts = appendEvaluatedRows;

export async function readContactSheet({
  sheetUrl = '',
  sheetUrlFile = DEFAULT_SHEET_URL_FILE,
  sheetName = '',
  clientSecretPath = DEFAULT_CLIENT_SECRET_FILE,
  tokenPath = DEFAULT_TOKEN_FILE,
  fetchImpl = fetch
} = {}) {
  const urlInfo = sheetUrl ? parseGoogleSheetUrl(sheetUrl) : readGoogleSheetUrlFile(sheetUrlFile);
  if (!urlInfo.ok) throw new Error(urlInfo.error);

  const accessToken = await getValidAccessToken({ clientSecretPath, tokenPath, fetchImpl });
  const target = await resolveTargetSheet(accessToken, urlInfo.spreadsheetId, { gid: urlInfo.gid, sheetName }, fetchImpl);
  const escapedTab = escapeSheetName(target.sheetTitle);

  const existingRange = encodeURIComponent(`${escapedTab}!A:AZ`);
  const existingData = await sheetsApiRequest(
    accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(urlInfo.spreadsheetId)}/values/${existingRange}`,
    { method: 'GET' },
    fetchImpl
  );
  const existingValues = Array.isArray(existingData.values) ? existingData.values : [];
  return { urlInfo, accessToken, target, escapedTab, existingValues };
}

export async function uploadChannelContactsToCrm({
  channelUrl = '', fetchImpl = fetch, uploadContact = uploadDecisionMaker, ...sheetOptions
} = {}) {
  const channelKey = normalizeChannelUrl(channelUrl);
  if (!/^youtube\.com\/@[^\s@/?#]+$/.test(channelKey)) {
    throw new Error('Supply --channel-url with a YouTube @handle or handle URL.');
  }
  const { urlInfo, accessToken, escapedTab, existingValues, target } = await readContactSheet({ ...sheetOptions, fetchImpl });
  const [headers = [], ...rows] = existingValues;
  const column = name => headers.findIndex(header => String(header).trim().toLowerCase() === name);
  const youtubeCol = column('youtube channel link');
  const roleCol = column('relevancy');
  const idCol = column('ghl contact id');
  const emailCol = column('email');
  const phoneCol = column('phone');
  const channelCol = findChannelNameColumn(headers, -1);
  if ([youtubeCol, roleCol, idCol, channelCol].some(index => index < 0) || (emailCol < 0 && phoneCol < 0)) {
    throw new Error('The sheet needs channel name, channel link, relevancy, GHL Contact ID, and email or phone columns.');
  }
  const matches = rows.map((row, index) => ({ row, rowNumber: index + 2 }))
    .filter(({ row }) => normalizeChannelUrl(row[youtubeCol]) === channelKey);
  if (!matches.length) throw new Error('Channel not found in the sheet: ' + channelUrl);
  const channelName = matches.map(({ row }) => String(row[channelCol] ?? '').trim()).find(Boolean);
  if (!channelName) throw new Error('The matching channel rows have no channel name.');
  const handle = String(matches[0].row[youtubeCol]).trim().match(/(?:^|\/)@([^\s@/?#]+)/)[1];

  const indices = matches.map(m => m.rowNumber - 1);
  const marker = channelMarker(existingValues, indices);
  const below = indices.filter(i => i > marker);
  const requests = [];
  const order = moveRows(existingValues, target.sheetId, below[0] ?? marker,
    [...below.slice(1), ...indices.filter(i => i < marker)], requests);
  if (requests.length) {
    const expected = order.map(i => existingValues[i]);
    await sheetsApiRequest(accessToken,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(urlInfo.spreadsheetId)}:batchUpdate`,
      { method: 'POST', body: JSON.stringify({ requests }) }, fetchImpl);
    const fresh = await readContactSheet({ ...sheetOptions, fetchImpl });
    if (JSON.stringify(fresh.existingValues) !== JSON.stringify(expected)) {
      throw new Error('Check grouped rows before CRM upload. Sheet values changed.');
    }
    for (const match of matches) match.rowNumber = order.indexOf(match.rowNumber - 1) + 1;
    matches.sort((a, b) => a.rowNumber - b.rowNumber);
  }

  const firstNameCol = column('first name');
  const lastNameCol = column('last name');
  const uploaded = [];
  const missingContactDetails = [];
  let alreadyUploaded = 0;
  for (const { row, rowNumber } of matches) {
    if (String(row[roleCol] ?? '').trim().toLowerCase() !== 'decision maker') continue;
    if (String(row[idCol] ?? '').trim()) {
      alreadyUploaded += 1;
      continue;
    }
    const email = String(row[emailCol] ?? '').trim();
    const phone = String(row[phoneCol] ?? '').trim();
    if (!isValidEmail(email) && !phone) {
      missingContactDetails.push(rowNumber);
      continue;
    }
    const contact = {
      firstName: String(row[firstNameCol] ?? '').trim(),
      lastName: String(row[lastNameCol] ?? '').trim(),
      ...(isValidEmail(email) ? { email } : {}),
      ...(phone ? { phone } : {})
    };
    try {
      const result = await uploadContact({ contact, channelName, handle });
      const range = encodeURIComponent(`${escapedTab}!${columnIndexToLetter(idCol)}${rowNumber}`);
      await sheetsApiRequest(accessToken,
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(urlInfo.spreadsheetId)}/values/${range}?valueInputOption=RAW`,
        { method: 'PUT', body: JSON.stringify({ values: [[result.contact.id]] }) }, fetchImpl);
      uploaded.push({ rowNumber, contactId: result.contact.id, opportunityId: result.opportunity.id, created: result.created });
    } catch (error) {
      throw new Error(`CRM upload or ID write failed for sheet row ${rowNumber}: ${error.message}`, { cause: error });
    }
  }
  return { channelName, handle, uploaded, alreadyUploaded, missingContactDetails };
}

export async function lookupChannelInSheet({ channelUrl = '', ...sheetOptions } = {}) {
  const targetChannelKey = normalizeChannelUrl(channelUrl);
  if (!targetChannelKey) throw new Error('Missing --channel-url <youtube-channel-url>');
  const { urlInfo, target, existingValues } = await readContactSheet(sheetOptions);

  const notFoundResult = {
    ok: true,
    found: false,
    eligibleSource: false,
    spreadsheetId: urlInfo.spreadsheetId,
    spreadsheetTitle: target.spreadsheetTitle,
    sheetTitle: target.sheetTitle,
    sheetUrl: urlInfo.url,
    queryChannelUrl: channelUrl,
    normalizedChannelUrl: targetChannelKey,
    firstRowNumber: null,
    matchedRowNumbers: [],
    businessName: '',
    youtubeChannelLink: '',
    channelCategory: '',
    niche: '',
    website: '',
    domain: '',
    subscribers: '',
    country: '',
    leadType: '',
    upworkJobDesc: '',
    existingContacts: []
  };

  if (existingValues.length <= 1) {
    return notFoundResult;
  }

  const headers = existingValues[0];
  const findCol = (name, fallbackIdx) => {
    const idx = headers.findIndex(h => String(h || '').trim().toLowerCase() === name);
    return idx !== -1 ? idx : fallbackIdx;
  };
  const firstNameCol = findCol('first name', 0);
  const lastNameCol = findCol('last name', 1);
  const titleCol = findCol('title / role', 7);
  const businessNameCol = findChannelNameColumn(headers);
  const youtubeCol = findCol('youtube channel link', 9);
  const channelCategoryCol = findCol('channel category', 10);
  const subscribersCol = findCol('subscribers', 12);
  const nicheCol = findCol('niche', 13);
  const websiteCol = findCol('website', 14);
  const countryCol = findCol('country', 15);
  const linkedinCol = findCol('linkedin', 16);
  const leadTypeCol = findCol('lead type', 18);
  const upworkJobDescCol = findCol('upwork job desc', 19);

  const matchedRowIndices = [];
  for (let i = 1; i < existingValues.length; i += 1) {
    if (normalizeChannelUrl(existingValues[i]?.[youtubeCol]) === targetChannelKey) {
      matchedRowIndices.push(i);
    }
  }

  if (matchedRowIndices.length === 0) {
    return notFoundResult;
  }

  const mainRow = existingValues[matchedRowIndices[0]] || [];
  const firstNonEmpty = (colIdx) => {
    for (const idx of matchedRowIndices) {
      const candidate = String(existingValues[idx]?.[colIdx] || '').trim();
      if (candidate) return candidate;
    }
    return '';
  };
  const website = firstNonEmpty(websiteCol);
  const channelCategory = firstNonEmpty(channelCategoryCol);
  const niche = firstNonEmpty(nicheCol);
  const upworkJobDesc = firstNonEmpty(upworkJobDescCol);

  return {
    ok: true,
    found: true,
    eligibleSource: matchedRowIndices.some(i => isShortlisted(existingValues[i][findCol('email', -1)])),
    spreadsheetId: urlInfo.spreadsheetId,
    spreadsheetTitle: target.spreadsheetTitle,
    sheetTitle: target.sheetTitle,
    sheetUrl: urlInfo.url,
    queryChannelUrl: channelUrl,
    normalizedChannelUrl: targetChannelKey,
    firstRowNumber: matchedRowIndices[0] + 1,
    matchedRowNumbers: matchedRowIndices.map(i => i + 1),
    businessName: String(mainRow[businessNameCol] || '').trim(),
    youtubeChannelLink: String(mainRow[youtubeCol] || '').trim(),
    channelCategory,
    niche,
    website,
    domain: normalizeDomainForDedup(website),
    subscribers: String(mainRow[subscribersCol] ?? '').trim(),
    country: String(mainRow[countryCol] || '').trim(),
    leadType: String(mainRow[leadTypeCol] || '').trim(),
    upworkJobDesc,
    existingContacts: matchedRowIndices.map(idx => {
      const r = existingValues[idx] || [];
      return {
        rowNumber: idx + 1,
        firstName: String(r[firstNameCol] || '').trim(),
        lastName: String(r[lastNameCol] || '').trim(),
        title: String(r[titleCol] || '').trim(),
        linkedinUrl: String(r[linkedinCol] || '').trim()
      };
    })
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
    channelUrl: '',
    includeUnconfirmed: false,
    includeRelevant: false,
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
    else if (arg === '--channel-url' || arg === '--youtube') opts.channelUrl = next() || '';
    else if (arg === '--include-unconfirmed') opts.includeUnconfirmed = true;
    else if (arg === '--include-relevant') opts.includeRelevant = true;
    else if (arg === '--sheet-url') opts.sheetUrl = next() || '';
    else if (arg === '--sheet-url-file') opts.sheetUrlFile = path.resolve(next() || DEFAULT_SHEET_URL_FILE);
    else if (arg === '--sheet-name' || arg === '--tab') opts.sheetName = next() || '';
    else if (arg === '--allow-duplicates') opts.allowDuplicates = true;
    else if (arg === '--client-secret') opts.clientSecretPath = path.resolve(next() || DEFAULT_CLIENT_SECRET_FILE);
    else if (arg === '--token') opts.tokenPath = path.resolve(next() || DEFAULT_TOKEN_FILE);
    else if (command === 'lookup' && !arg.startsWith('-') && !opts.channelUrl) opts.channelUrl = arg;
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
  if (command === 'lookup') {
    const res = await lookupChannelInSheet(opts);
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (command === 'upload-crm') {
    const res = await uploadChannelContactsToCrm(opts);
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (command === 'append' || command === 'sync') {
    if (!opts.input) {
      throw new Error('Missing --input <evaluated-json-file>');
    }
    const raw = fs.readFileSync(path.resolve(opts.input), 'utf8');
    const payload = JSON.parse(raw);
    const res = await appendEvaluatedRows({ ...opts, payload });
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  console.error('Usage: node orchestrator/google-sheets.mjs <status|auth|lookup|sync|append|upload-crm> [--channel-url <url>] [--input <file.json>] [--include-unconfirmed] [--include-relevant] [--sheet-url <url>] [--sheet-name <tab>] [--allow-duplicates]');
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch(error => {
    console.error(`[Sheets] Error: ${error.message}`);
    process.exit(1);
  });
}
