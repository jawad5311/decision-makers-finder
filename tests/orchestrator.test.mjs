import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_BRIDGE_PORT,
  RUNS_DIR,
  normalizeDomain,
  extractChannelFolderName,
  resolveRunOutputPaths,
  buildBridgeHtml,
  parseCliArgs,
  findChromeProfileWithExtension,
  readChromeProfileEmailFile,
  findChromeProfileByEmail,
  resolveChromeProfile
} from '../orchestrator/run-search.mjs';

import {
  DEFAULT_HEADERS,
  columnIndexToLetter,
  normalizeChannelUrl,
  extractNameFromLinkedInUrl,
  resolveContactName,
  resolveRelevancy,
  lookupChannelInSheet,
  parseGoogleSheetUrl,
  normalizeEvaluatedRows,
  dedupKeyForRow,
  getValidAccessToken,
  appendEvaluatedRows
} from '../orchestrator/google-sheets.mjs';

test('run-search helpers normalize domains, parse CLI args, and safely embed bridge payload', () => {
  assert.equal(normalizeDomain('https://www.HarringtonStarr.com/team?a=1'), 'harringtonstarr.com');
  assert.equal(normalizeDomain('example.co.uk/about'), 'example.co.uk');

  const args = parseCliArgs([
    '--domain', 'https://www.harringtonstarr.com',
    '--channel-url', 'https://www.youtube.com/@HousingWire/videos',
    '--query', 'CMO',
    '--queries', 'Founder;;Head of Marketing',
    '--extra-query', 'podcast host',
    '--extra-queries', 'executive producer;;podcast host',
    '--linkedin', 'true',
    '--window-state', 'focused',
    '--profile-directory', 'Default',
    '--profile-email', 'jawad@ytgrowthexpert.com',
    '--port', '48000',
    '--raw-queries',
    '--open-monitor'
  ]);
  assert.equal(args.domain, 'https://www.harringtonstarr.com');
  assert.equal(args.channelUrl, 'https://www.youtube.com/@HousingWire/videos');
  assert.equal(extractChannelFolderName(args.channelUrl, 'housingwire.com'), 'HousingWire');
  assert.equal(extractChannelFolderName('youtube.com/@keepingitrealpodcast4208', 'keepingitrealpod.com'), 'keepingitrealpodcast4208');
  assert.equal(extractChannelFolderName('', 'example.com'), 'example.com');
  assert.equal(path.basename(RUNS_DIR), 'runs');
  assert.equal(path.basename(path.dirname(RUNS_DIR)), 'decision-makers-finder');

  const tmpRunsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmf-run-paths-'));
  const firstPaths = resolveRunOutputPaths(tmpRunsDir);
  assert.equal(path.basename(firstPaths.jsonPath), 'raw.json');
  assert.equal(path.basename(firstPaths.csvPath), 'raw.csv');
  fs.writeFileSync(firstPaths.jsonPath, '{}');
  const secondPaths = resolveRunOutputPaths(tmpRunsDir);
  assert.equal(path.basename(secondPaths.jsonPath), 'raw-2.json');
  assert.equal(path.basename(secondPaths.csvPath), 'raw-2.csv');
  fs.rmSync(tmpRunsDir, { recursive: true, force: true });
  assert.deepEqual(args.queries, ['CMO', 'Founder', 'Head of Marketing']);
  assert.deepEqual(args.extraQueries, ['podcast host', 'executive producer', 'podcast host']);
  assert.equal(args.rawQueries, true);
  assert.equal(args.linkedIn, true);
  assert.equal(args.windowState, 'focused');
  assert.equal(args.profileDirectory, 'Default');
  assert.equal(args.profileEmail, 'jawad@ytgrowthexpert.com');
  assert.equal(args.port, 48000);
  assert.equal(args.openMonitor, true);

  const defaultArgs = parseCliArgs(['--domain', 'example.com']);
  assert.equal(defaultArgs.port, DEFAULT_BRIDGE_PORT);
  assert.equal(defaultArgs.handshakeTimeoutMs, 45000);

  const html = buildBridgeHtml({ jobId: 'j1', domain: 'a.com', note: '</script><img src=x>' });
  assert.match(html, /meta name="dmf-orchestrator-bridge" content="1"/);
  assert.equal(html.includes('</script><img'), false);

  const alreadyClaimedHtml = buildBridgeHtml({ alreadyClaimed: true, jobId: 'j1' });
  assert.match(alreadyClaimedHtml, /meta name="dmf-orchestrator-bridge" content="1"/);
  assert.match(alreadyClaimedHtml, /"alreadyClaimed":true/);
});

test('findChromeProfileWithExtension locates the Chrome profile containing the unpacked extension', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmf-profile-test-'));
  const extDir = path.join(tmpDir, 'my-ext');
  fs.mkdirSync(path.join(tmpDir, 'Default'), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, 'Profile 3'), { recursive: true });

  fs.writeFileSync(
    path.join(tmpDir, 'Default', 'Secure Preferences'),
    JSON.stringify({ extensions: { settings: { abcdef: { path: extDir } } } })
  );
  fs.writeFileSync(
    path.join(tmpDir, 'Profile 3', 'Secure Preferences'),
    JSON.stringify({ extensions: { settings: { other: { path: path.join(tmpDir, 'other-ext') } } } })
  );

  assert.equal(findChromeProfileWithExtension('', { userDataDir: tmpDir, extensionDir: extDir }), 'Default');
  assert.equal(findChromeProfileWithExtension('Profile 3', { userDataDir: tmpDir, extensionDir: extDir }), 'Profile 3');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('readChromeProfileEmailFile, findChromeProfileByEmail, and resolveChromeProfile support optional email config', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmf-email-profile-test-'));
  const extDir = path.join(tmpDir, 'my-ext');
  const emailFile = path.join(tmpDir, 'chrome-profile-email.txt');

  fs.mkdirSync(path.join(tmpDir, 'Default'), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, 'Profile 3'), { recursive: true });
  fs.writeFileSync(
    path.join(tmpDir, 'Local State'),
    JSON.stringify({
      profile: {
        info_cache: {
          Default: { name: 'Jawad', user_name: 'muhammadjawad5311@gmail.com' },
          'Profile 3': { name: 'ytgrowthexpert.com', user_name: 'jawad@ytgrowthexpert.com' }
        }
      }
    })
  );
  fs.writeFileSync(
    path.join(tmpDir, 'Default', 'Secure Preferences'),
    JSON.stringify({ extensions: { settings: { abcdef: { path: extDir } } } })
  );

  // Missing file -> empty string
  assert.equal(readChromeProfileEmailFile(emailFile), '');

  // Comments-only file -> falls back to extension profile ('Default')
  fs.writeFileSync(emailFile, '# comment\n// another\n\n');
  assert.equal(readChromeProfileEmailFile(emailFile), '');
  const fallback = resolveChromeProfile({ profileEmailFile: emailFile, userDataDir: tmpDir, extensionDir: extDir });
  assert.equal(fallback.profileDirectory, 'Default');
  assert.equal(fallback.source, 'extension');

  // Email configured in file -> resolves case-insensitively to Profile 3
  fs.writeFileSync(emailFile, '# target profile\nJAWAD@ytgrowthexpert.com\n');
  assert.equal(readChromeProfileEmailFile(emailFile), 'JAWAD@ytgrowthexpert.com');
  assert.equal(findChromeProfileByEmail('jawad@ytgrowthexpert.com', { userDataDir: tmpDir }), 'Profile 3');
  assert.equal(findChromeProfileByEmail('missing@example.com', { userDataDir: tmpDir }), null);

  const byEmail = resolveChromeProfile({ profileEmailFile: emailFile, userDataDir: tmpDir, extensionDir: extDir });
  assert.equal(byEmail.profileDirectory, 'Profile 3');
  assert.equal(byEmail.source, 'email');
  assert.equal(byEmail.extensionDetected, false);

  // Unknown configured email throws clear error
  assert.throws(
    () => resolveChromeProfile({ profileEmail: 'unknown@example.com', profileEmailFile: emailFile, userDataDir: tmpDir, extensionDir: extDir }),
    /No Chrome profile found matching email/
  );

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('parseGoogleSheetUrl handles comments, spreadsheet IDs, gid hash/query, and rejects invalid URLs', () => {
  const validHash = parseGoogleSheetUrl(`
    # comment line
    // another comment
    https://docs.google.com/spreadsheets/d/1AbCdEf_12345-xyz/edit#gid=987654
  `);
  assert.equal(validHash.ok, true);
  assert.equal(validHash.spreadsheetId, '1AbCdEf_12345-xyz');
  assert.equal(validHash.gid, 987654);

  const validQuery = parseGoogleSheetUrl('https://docs.google.com/spreadsheets/d/abc123/edit?gid=42');
  assert.equal(validQuery.ok, true);
  assert.equal(validQuery.gid, 42);

  const empty = parseGoogleSheetUrl('# only comments\n\n');
  assert.equal(empty.ok, false);

  const notSheet = parseGoogleSheetUrl('https://example.com/not-a-sheet');
  assert.equal(notSheet.ok, false);
});

test('getValidAccessToken refreshes expired access tokens via OAuth refresh_token', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmf-oauth-test-'));
  const clientPath = path.join(tmpDir, 'client_secret.json');
  const tokenPath = path.join(tmpDir, 'token.json');

  fs.writeFileSync(clientPath, JSON.stringify({
    installed: {
      client_id: 'cid-123',
      client_secret: 'csec-456',
      token_uri: 'https://oauth2.googleapis.com/token'
    }
  }));
  fs.writeFileSync(tokenPath, JSON.stringify({
    access_token: 'old-expired-token',
    refresh_token: 'ref-789',
    expiry_date: Date.now() - 10000
  }));

  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, opts });
    return {
      ok: true,
      status: 200,
      json: async () => ({ access_token: 'fresh-token-999', expires_in: 3600 })
    };
  };

  const token = await getValidAccessToken({ clientSecretPath: clientPath, tokenPath, fetchImpl: mockFetch });
  assert.equal(token, 'fresh-token-999');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://oauth2.googleapis.com/token');

  const saved = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
  assert.equal(saved.access_token, 'fresh-token-999');
  assert.equal(saved.refresh_token, 'ref-789');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('appendEvaluatedRows writes headers on empty sheet, appends rows, and deduplicates existing entries', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmf-sheets-test-'));
  const clientPath = path.join(tmpDir, 'client_secret.json');
  const tokenPath = path.join(tmpDir, 'token.json');

  fs.writeFileSync(clientPath, JSON.stringify({
    installed: { client_id: 'cid', client_secret: 'csec' }
  }));
  fs.writeFileSync(tokenPath, JSON.stringify({
    access_token: 'valid-token',
    refresh_token: 'ref',
    expiry_date: Date.now() + 3600000
  }));

  let sheetValues = [];
  const apiCalls = [];
  const mockFetch = async (url, opts = {}) => {
    apiCalls.push({ method: opts.method || 'GET', url, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.includes('?fields=properties.title')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          properties: { title: 'Lead Research Sheet' },
          sheets: [
            { properties: { sheetId: 0, title: 'Overview', index: 0 } },
            { properties: { sheetId: 555, title: 'Decision Makers', index: 1 } }
          ]
        })
      };
    }
    if ((opts.method || 'GET') === 'GET' && url.includes('/values/')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ values: sheetValues })
      };
    }
    if (opts.method === 'PUT' && url.includes('/values/')) {
      const body = JSON.parse(opts.body);
      sheetValues = [...body.values];
      return { ok: true, status: 200, text: async () => JSON.stringify({ updatedRows: 1 }) };
    }
    if (opts.method === 'POST' && url.includes('/values:batchUpdate')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ totalUpdatedCells: 1 }) };
    }
    if (opts.method === 'POST' && url.includes(':append')) {
      const body = JSON.parse(opts.body);
      sheetValues.push(...body.values);
      return { ok: true, status: 200, text: async () => JSON.stringify({ updates: { updatedRows: body.values.length } }) };
    }
    return { ok: false, status: 404, text: async () => 'not found' };
  };

  const payload = {
    company: 'Harrington Starr',
    domain: 'harringtonstarr.com',
    confirmed: [
      {
        rank: 1,
        tier: 4,
        person: 'Chris Marais',
        linkedinUrl: 'https://www.linkedin.com/in/christianmarais/',
        relevantTitle: 'Head of Marketing & Communications',
        verification: 'Confirmed from supplied data',
        linkAnalysis: 'Heading and title match target company.'
      }
    ],
    unconfirmed: [
      {
        rank: '—',
        tier: '—',
        person: 'Alex Reed',
        linkedinUrl: 'https://www.linkedin.com/in/alex-reed/',
        relevantTitle: 'COO',
        verification: 'Unconfirmed',
        linkAnalysis: 'Outside 8-tier priority list.'
      }
    ]
  };

  const rows = normalizeEvaluatedRows(payload);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].length, DEFAULT_HEADERS.length);
  assert.equal(rows[0][0], 'Chris');
  assert.equal(rows[0][1], 'Marais');
  assert.equal(rows[0][6], 'Decision Maker');
  assert.equal(rows[0][7], 'Head of Marketing & Communications');
  assert.equal(rows[0][8], 'Harrington Starr');
  assert.equal(rows[0][14], 'harringtonstarr.com');
  assert.equal(rows[0][16], 'https://www.linkedin.com/in/christianmarais/');
  assert.equal(rows[0][27], '');
  assert.equal(rows[0][29], '');
  assert.equal(dedupKeyForRow(rows[0]), 'harringtonstarr.com||linkedin.com/in/christianmarais');

  const sheetUrl = 'https://docs.google.com/spreadsheets/d/SHEET123/edit#gid=555';
  const res1 = await appendEvaluatedRows({
    payload,
    sheetUrl,
    clientSecretPath: clientPath,
    tokenPath,
    fetchImpl: mockFetch
  });

  assert.equal(res1.ok, true);
  assert.equal(res1.sheetTitle, 'Decision Makers');
  assert.equal(res1.channelRowMatched, false);
  assert.equal(res1.updatedCount, 0);
  assert.equal(res1.addedCount, 1);
  assert.equal(res1.skippedDuplicates, 0);
  assert.deepEqual(sheetValues[0], DEFAULT_HEADERS);
  assert.equal(sheetValues.length, 2);

  // Second run with same payload matches existing row by Website and updates in place without duplicating.
  const res2 = await appendEvaluatedRows({
    payload,
    sheetUrl,
    clientSecretPath: clientPath,
    tokenPath,
    fetchImpl: mockFetch
  });
  assert.equal(res2.addedCount, 0);
  assert.equal(res2.updatedCount, 1);
  assert.equal(sheetValues.length, 2);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('normalizeChannelUrl, extractNameFromLinkedInUrl, and resolveContactName parse URLs and fallback names', () => {
  assert.equal(columnIndexToLetter(0), 'A');
  assert.equal(columnIndexToLetter(25), 'Z');
  assert.equal(columnIndexToLetter(26), 'AA');
  assert.equal(columnIndexToLetter(30), 'AE');

  assert.equal(normalizeChannelUrl('https://www.youtube.com/@HousingWire/'), 'youtube.com/@housingwire');
  assert.equal(normalizeChannelUrl('http://m.youtube.com/@HousingWire/videos?sub_confirmation=1'), 'youtube.com/@housingwire');
  assert.equal(normalizeChannelUrl('@HousingWire'), 'youtube.com/@housingwire');

  assert.deepEqual(
    extractNameFromLinkedInUrl('https://www.linkedin.com/in/inul-chowdhury-818a00157/'),
    { firstName: 'Inul', lastName: 'Chowdhury' }
  );
  assert.deepEqual(
    extractNameFromLinkedInUrl('linkedin.com/in/jane-doe-3b41a21b'),
    { firstName: 'Jane', lastName: 'Doe' }
  );
  assert.deepEqual(
    resolveContactName({ person: 'Name unavailable', linkedinUrl: 'https://www.linkedin.com/in/sarah-connor-12345/' }),
    { firstName: 'Sarah', lastName: 'Connor' }
  );
  assert.deepEqual(
    resolveContactName({ person: 'Clayton Collins', linkedinUrl: 'https://www.linkedin.com/in/claytoncollins/' }),
    { firstName: 'Clayton', lastName: 'Collins' }
  );

  assert.equal(resolveRelevancy({ relevancy: 'decision maker' }), 'Decision Maker');
  assert.equal(resolveRelevancy({ relevancy: 'relevant' }), 'Relevant');
  assert.equal(resolveRelevancy({ relevantTitle: 'VP of Marketing' }), 'Decision Maker');
  assert.equal(resolveRelevancy({ relevantTitle: 'CEO' }), 'Decision Maker');
  assert.equal(resolveRelevancy({ relevantTitle: 'Marketing Assistant' }), 'Relevant');
  assert.equal(resolveRelevancy({ relevantTitle: 'Marketing Coordinator' }), 'Relevant');
  assert.equal(resolveRelevancy({ relevantTitle: 'Marketing Manager' }), 'Relevant');
});

test('normalization and dedup recognize both channel name headers when moved', () => {
  for (const name of ['Business Name', 'YouTube Channel Name']) {
    const headers = ['First Name', 'Last Name', 'Website', 'LinkedIn', 'Unused', name];
    const [row] = normalizeEvaluatedRows({
      businessName: 'Example Channel',
      confirmed: [{ person: 'Jane Doe', relevantTitle: 'CEO' }]
    }, { headers });
    assert.equal(row[5], 'Example Channel');
    assert.equal(dedupKeyForRow(row, headers), 'example channel||jane doe');
  }
});

for (const headerName of ['Business Name', 'YouTube Channel Name']) {
  const headers = [...DEFAULT_HEADERS];
  if (headerName === 'YouTube Channel Name') {
    [headers[8], headers[20]] = [headers[20], headerName];
  } else {
    headers[8] = headerName;
  }
test(`appendEvaluatedRows inserts at the marker and updates existing channel contacts (${headerName})`, async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmf-channel-sync-test-'));
  const clientPath = path.join(tmpDir, 'client_secret.json');
  const tokenPath = path.join(tmpDir, 'token.json');

  fs.writeFileSync(clientPath, JSON.stringify({
    installed: { client_id: 'cid', client_secret: 'csec' }
  }));
  fs.writeFileSync(tokenPath, JSON.stringify({
    access_token: 'valid-token',
    refresh_token: 'ref',
    expiry_date: Date.now() + 3600000
  }));

  const makeRow = (overrides = {}) => {
    const r = new Array(headers.length).fill('');
    for (const [k, v] of Object.entries(overrides)) {
      const idx = headers.indexOf(k === 'Business Name' ? headerName : k);
      if (idx !== -1) r[idx] = v;
    }
    return r;
  };

  let sheetValues = [
    [...headers],
    makeRow({
      'First Name': 'HousingWire',
      'eMail': 'hwplusmember@housingwire.com',
      'Relevancy': 'Relevant',
      'Business Name': 'HousingWire',
      'YouTube Channel Link': 'youtube.com/@HousingWire',
      'Subscribers': '8970',
      'Website': 'https://www.housingwire.com/',
      'Country': 'United States',
      'LinkedIn': 'linkedin.com/company/housingwire',
      'Lead Type': 'Out-Bound',
      'Lead Source': 'Upwork',
      'Upwork Job Desc': 'Video editing',
      'Other Links': 'https://example.org/',
      'Tags': 'business'
    }),
    makeRow({
      'First Name': 'Clayton',
      'Last Name': 'Collins',
      'eMail': 'clayton@hwmedia.com',
      'Relevancy': 'Decision Maker',
      'Title / Role': 'CEO',
      'Business Name': 'HousingWire',
      'YouTube Channel Link': 'youtube.com/@HousingWire',
      'Subscribers': '8970',
      'Website': 'https://www.housingwire.com/',
      'Country': 'United States',
      'LinkedIn': 'linkedin.com/in/claytoncollins',
      'Tags': 'individual'
    }),
    ['ADD NEW CHANNELS BELOW'],
    makeRow({
      'First Name': 'Lab Coat Agents',
      'Business Name': 'Lab Coat Agents',
      'YouTube Channel Link': 'youtube.com/@LabCoatAgents',
      'Website': 'https://www.labcoatagents.com/'
    })
  ];

  const colLetterToIdx = (letters) => {
    let idx = 0;
    for (const ch of letters) idx = idx * 26 + (ch.charCodeAt(0) - 64);
    return idx - 1;
  };

  const mockFetch = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    if (url.includes('?fields=properties.title')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          properties: { title: 'Clients Sheet' },
          sheets: [{ properties: { sheetId: 0, title: 'Sheet1', index: 0 } }]
        })
      };
    }
    if (method === 'GET' && url.includes('/values/')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ values: sheetValues }) };
    }
    if (method === 'POST' && url.includes('/values:batchUpdate')) {
      const body = JSON.parse(opts.body);
      for (const item of body.data) {
        const m = item.range.match(/!([A-Z]+)(\d+)$/);
        assert.ok(m, `Expected single-cell range, got ${item.range}`);
        const colIdx = colLetterToIdx(m[1]);
        const rowIdx = Number(m[2]) - 1;
        while (sheetValues[rowIdx].length <= colIdx) sheetValues[rowIdx].push('');
        sheetValues[rowIdx][colIdx] = item.values[0][0];
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ totalUpdatedCells: body.data.length }) };
    }
    if (method === 'POST' && url.includes(':batchUpdate')) {
      const body = JSON.parse(opts.body);
      for (const req of body.requests) {
        if (req.insertDimension) {
          const { startIndex, endIndex } = req.insertDimension.range;
          const count = endIndex - startIndex;
          const blanks = Array.from({ length: count }, () => new Array(headers.length).fill(''));
          sheetValues.splice(startIndex, 0, ...blanks);
        } else if (req.updateCells) {
          const { start, rows } = req.updateCells;
          rows.forEach(({ values }, offset) => {
            sheetValues[start.rowIndex + offset] = values.map(cell => cell.userEnteredValue?.stringValue ?? '');
          });
        }
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ replies: [{}] }) };
    }
    return { ok: false, status: 404, text: async () => `unhandled ${method} ${url}` };
  };

  const sheetUrl = 'https://docs.google.com/spreadsheets/d/SHEET123/edit#gid=0';

  // Multi-row channel: Clayton Collins (Decision Maker) matches row 3 (index 2), Sarah Connor (Decision Maker) is new and inserted at row 5 above Lab Coat Agents, while Bob Junior (Relevant) is skipped by default.
  const payload = {
    channelUrl: 'https://www.youtube.com/@HousingWire/',
    company: 'HousingWire',
    domain: 'housingwire.com',
    confirmed: [
      {
        person: 'Clayton Collins',
        linkedinUrl: 'https://www.linkedin.com/in/claytoncollins/',
        relevantTitle: 'Chief Executive Officer',
        relevancy: 'Decision Maker'
      },
      {
        person: 'Name unavailable',
        linkedinUrl: 'https://www.linkedin.com/in/sarah-connor-9988a12/',
        relevantTitle: 'Marketing Director',
        relevancy: 'Decision Maker'
      },
      {
        person: 'Bob Junior',
        linkedinUrl: 'https://www.linkedin.com/in/bob-junior-112233/',
        relevantTitle: 'Marketing Coordinator',
        relevancy: 'Relevant'
      }
    ]
  };

  const res1 = await appendEvaluatedRows({
    payload,
    sheetUrl,
    clientSecretPath: clientPath,
    tokenPath,
    fetchImpl: mockFetch
  });

  assert.equal(res1.channelRowMatched, true);
  assert.deepEqual(res1.matchedRowNumbers, [2, 3]);
  assert.equal(res1.updatedCount, 1);
  assert.equal(res1.addedCount, 1);
  assert.equal(res1.skippedNonDecisionMakers, 1);
  assert.equal(res1.insertedAtRow, 5);

  // Row 3 (index 2) updated title/relevancy/LinkedIn while preserving email, subscribers, YouTube link, and tags!
  assert.equal(sheetValues[2][headers.indexOf('Title / Role')], 'Chief Executive Officer');
  assert.equal(sheetValues[2][headers.indexOf('Relevancy')], 'Decision Maker');
  assert.equal(sheetValues[2][headers.indexOf('eMail')], 'clayton@hwmedia.com');
  assert.equal(sheetValues[2][headers.indexOf('Subscribers')], '8970');
  assert.equal(sheetValues[2][headers.indexOf('Tags')], 'individual');

  assert.equal(sheetValues[3][0], 'ADD NEW CHANNELS BELOW');
  const insertedRow = sheetValues[4];
  for (const field of ['Lead Source', 'Upwork Job Desc', 'Other Links']) {
    assert.equal(insertedRow[headers.indexOf(field)], sheetValues[1][headers.indexOf(field)]);
  }
  assert.equal(insertedRow[headers.indexOf('First Name')], 'Sarah');
  assert.equal(insertedRow[headers.indexOf('Last Name')], 'Connor');
  assert.equal(insertedRow[headers.indexOf('Relevancy')], 'Decision Maker');
  assert.equal(insertedRow[headers.indexOf('Title / Role')], 'Marketing Director');
  assert.equal(insertedRow[headers.indexOf(headerName)], 'HousingWire');
  assert.equal(insertedRow[headers.indexOf('YouTube Channel Link')], 'youtube.com/@HousingWire');
  assert.equal(insertedRow[headers.indexOf('Subscribers')], '');
  assert.equal(insertedRow[headers.indexOf('Website')], 'https://www.housingwire.com/');
  assert.equal(insertedRow[headers.indexOf('Country')], '');
  assert.equal(insertedRow[headers.indexOf('LinkedIn')], 'https://www.linkedin.com/in/sarah-connor-9988a12/');
  assert.equal(insertedRow[headers.indexOf('Lead Type')], '');
  assert.equal(insertedRow[headers.indexOf('eMail')], '');
  assert.equal(insertedRow[headers.indexOf('Channel Category')], '');
  assert.equal(insertedRow[headers.indexOf('Niche')], '');
  assert.equal(insertedRow[headers.indexOf('Lead Submitted By')], '');
  assert.equal(insertedRow[headers.indexOf('Tags')], '');
  assert.equal(insertedRow[headers.indexOf('Analysis Date')], '');
  assert.equal(insertedRow[headers.indexOf('Comments')], '');

  // Row 6 (index 5) is Lab Coat Agents shifted down intact.
  assert.equal(sheetValues[5][headers.indexOf(headerName)], 'Lab Coat Agents');

  // Second run with the same payload matches BOTH Clayton and Sarah by LinkedIn and inserts 0 duplicates!
  const res2 = await appendEvaluatedRows({
    payload,
    sheetUrl,
    clientSecretPath: clientPath,
    tokenPath,
    fetchImpl: mockFetch
  });
  assert.equal(res2.updatedCount, 2);
  assert.equal(res2.addedCount, 0);
  assert.equal(sheetValues.length, 6);

  // A second channel inserts above the previous channel, even when its source is below the marker.
  const res3 = await appendEvaluatedRows({
    payload: {
      channelUrl: 'https://youtube.com/@LabCoatAgents',
      confirmed: [
        {
          person: 'Tristan Ahumada',
          linkedinUrl: 'https://www.linkedin.com/in/tristanahumada/',
          relevantTitle: 'CEO & Co-Founder'
        }
      ]
    },
    sheetUrl,
    clientSecretPath: clientPath,
    tokenPath,
    fetchImpl: mockFetch
  });
  assert.equal(res3.channelRowMatched, true);
  assert.deepEqual(res3.matchedRowNumbers, [6]);
  assert.equal(res3.insertedAtRow, 5);
  assert.equal(res3.addedCount, 1);
  assert.equal(sheetValues[4][headers.indexOf('First Name')], 'Tristan');
  assert.equal(sheetValues[4][headers.indexOf('Last Name')], 'Ahumada');
  assert.equal(sheetValues[4][headers.indexOf(headerName)], 'Lab Coat Agents');
  assert.equal(sheetValues[4][headers.indexOf('Website')], 'https://www.labcoatagents.com/');

  const sync = data => appendEvaluatedRows({
    payload: data, sheetUrl, clientSecretPath: clientPath, tokenPath, fetchImpl: mockFetch
  });
  const batch = {
    ...payload, website: 'https://new.example/team/',
    confirmed: ['One', 'Two', 'Three'].map(person => ({
      person: 'Test ' + person, relevancy: 'Decision Maker', linkedinUrl: 'Not found'
    }))
  };
  const before = structuredClone(sheetValues);
  assert.equal((await sync(batch)).addedCount, 3);
  assert.deepEqual(sheetValues.slice(7), before.slice(4));
  assert.deepEqual(sheetValues.slice(0, 4), before.slice(0, 4));
  for (const row of sheetValues.slice(4, 7)) {
    assert.equal(row[headers.indexOf('Website')], batch.website);
    assert.equal(row[headers.indexOf('Lead Source')], 'Upwork');
  }
  assert.equal((await sync(batch)).addedCount, 0);
  const missing = { ...batch, channelUrl: '@newchannel', website: '' };
  await assert.rejects(sync(missing), /Website missing/);
  assert.equal((await sync({ ...missing, website: 'https://newchannel.example' })).addedCount, 3);
  sheetValues.push(['ADD NEW CHANNELS BELOW']);
  await assert.rejects(sync(batch), /Expected one/);
  sheetValues.pop();
  sheetValues[3] = [];
  await assert.rejects(sync(batch), /Expected one/);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
}

for (const headerName of ['Business Name', 'YouTube Channel Name']) {
  const headers = [...DEFAULT_HEADERS];
  if (headerName === 'YouTube Channel Name') {
    [headers[8], headers[20]] = [headers[20], headerName];
  } else {
    headers[8] = headerName;
  }
test(`lookupChannelInSheet finds first channel row, returns website/domain and metadata, and handles missing channels (${headerName})`, async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmf-lookup-test-'));
  const clientPath = path.join(tmpDir, 'client_secret.json');
  const tokenPath = path.join(tmpDir, 'token.json');

  fs.writeFileSync(clientPath, JSON.stringify({
    installed: { client_id: 'cid', client_secret: 'csec' }
  }));
  fs.writeFileSync(tokenPath, JSON.stringify({
    access_token: 'valid-token',
    refresh_token: 'ref',
    expiry_date: Date.now() + 3600000
  }));

  const makeRow = (overrides = {}) => {
    const r = new Array(headers.length).fill('');
    for (const [k, v] of Object.entries(overrides)) {
      const idx = headers.indexOf(k === 'Business Name' ? headerName : k);
      if (idx !== -1) r[idx] = v;
    }
    return r;
  };

  const sheetValues = [
    [...headers],
    makeRow({
      'First Name': 'HousingWire',
      'Business Name': 'HousingWire',
      'YouTube Channel Link': 'youtube.com/@HousingWire',
      'Channel Category': 'Real Estate',
      'Subscribers': '8970',
      'Niche': 'Mortgage Podcast',
      'Website': 'https://www.housingwire.com/',
      'Country': 'United States',
      'LinkedIn': 'linkedin.com/company/housingwire',
      'Lead Type': 'Out-Bound'
    }),
    makeRow({
      'First Name': 'Clayton',
      'Last Name': 'Collins',
      'Title / Role': 'CEO',
      'Business Name': 'HousingWire',
      'YouTube Channel Link': 'youtube.com/@HousingWire',
      'Subscribers': '8970',
      'Website': 'https://www.housingwire.com/',
      'Country': 'United States',
      'LinkedIn': 'linkedin.com/in/claytoncollins',
      'Lead Type': 'Out-Bound',
      'Upwork Job Desc': 'Looking for YouTube SEO help for our weekly housing podcast.'
    })
  ];

  const mockFetch = async (url) => {
    if (url.includes('?fields=properties.title')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          properties: { title: 'Clients Sheet' },
          sheets: [{ properties: { sheetId: 0, title: 'Sheet1', index: 0 } }]
        })
      };
    }
    if (url.includes('/values/')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ values: sheetValues }) };
    }
    return { ok: false, status: 404, text: async () => 'not found' };
  };

  const sheetUrl = 'https://docs.google.com/spreadsheets/d/SHEET123/edit#gid=0';
  const found = await lookupChannelInSheet({
    channelUrl: 'https://www.youtube.com/@HousingWire/videos',
    sheetUrl,
    clientSecretPath: clientPath,
    tokenPath,
    fetchImpl: mockFetch
  });

  assert.equal(found.ok, true);
  assert.equal(found.found, true);
  assert.equal(found.firstRowNumber, 2);
  assert.deepEqual(found.matchedRowNumbers, [2, 3]);
  assert.equal(found.businessName, 'HousingWire');
  assert.equal(found.channelCategory, 'Real Estate');
  assert.equal(found.niche, 'Mortgage Podcast');
  assert.equal(found.website, 'https://www.housingwire.com/');
  assert.equal(found.domain, 'housingwire.com');
  assert.equal(found.subscribers, '8970');
  assert.equal(found.country, 'United States');
  assert.equal(found.leadType, 'Out-Bound');
  assert.equal(found.upworkJobDesc, 'Looking for YouTube SEO help for our weekly housing podcast.');
  assert.equal(found.existingContacts.length, 2);
  assert.equal(found.existingContacts[1].linkedinUrl, 'linkedin.com/in/claytoncollins');

  const missing = await lookupChannelInSheet({
    channelUrl: 'https://youtube.com/@DoesNotExist',
    sheetUrl,
    clientSecretPath: clientPath,
    tokenPath,
    fetchImpl: mockFetch
  });
  assert.equal(missing.ok, true);
  assert.equal(missing.found, false);
  assert.equal(missing.website, '');
  assert.equal(missing.domain, '');
  assert.equal(missing.channelCategory, '');
  assert.equal(missing.niche, '');
  assert.equal(missing.upworkJobDesc, '');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
}
