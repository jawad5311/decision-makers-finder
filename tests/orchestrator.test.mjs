import { ensureReviewTask, syncReview } from '../orchestrator/review.mjs';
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
test(`appendEvaluatedRows moves shortlisted groups, ranks contacts and preserves contact identities (${headerName})`, async () => {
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

  const marker = 'ADD NEW CHANNELS BELOW';
  const channelUrl = 'youtube.com/@HousingWire';
  const source = makeRow({
    'First Name': 'HousingWire', 'Business Name': 'HousingWire',
    'YouTube Channel Link': channelUrl, eMail: 'lead@Shortlisted-Channel.com',
    Website: 'https://original.example/', 'Lead Source': 'Upwork', 'Upwork Job Desc': 'Long\ntext',
    Country: 'United States', Subscribers: '8970', Tags: 'channel', Comments: 'keep',
    'GHL Contact ID': 'original-id', 'Other Links': 'https://example.org/'
  });
  const extra = makeRow({
    'YouTube Channel Link': channelUrl, 'First Name': 'Existing', 'GHL Contact ID': 'existing-id',
    eMail: 'existing@example.org', LinkedIn: 'linkedin.com/in/existing'
  });
  const unrelated = makeRow({ 'First Name': 'Unrelated' });
  let sheetValues = [headers, source.slice(), unrelated, [marker], ['Another row'], extra.slice()];
  let writes = 0;
  const response = data => ({ ok: true, text: async () => JSON.stringify(data) });
  const mockFetch = async (url, opts = {}) => {
    if (url.includes('?fields=properties.title')) {
      return response({ sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }] });
    }
    if (opts.method === 'GET') {
      const range = decodeURIComponent(url).match(/!A(\d+):[A-Z]+(\d+)$/);
      return response({ values: range ? sheetValues.slice(Number(range[1]) - 1, Number(range[2])) : sheetValues });
    }
    assert.ok(url.endsWith(':batchUpdate'));
    writes++;
    const { requests } = JSON.parse(opts.body);
    for (const req of requests) {
      if (req.moveDimension) {
        const { source: { startIndex: i }, destinationIndex: d } = req.moveDimension;
        const [row] = sheetValues.splice(i, 1);
        sheetValues.splice(d > i ? d - 1 : d, 0, row);
      } else if (req.deleteDimension) {
        sheetValues.splice(req.deleteDimension.range.startIndex, 1);
      } else if (req.insertDimension) {
        sheetValues.splice(req.insertDimension.range.startIndex, 0, makeRow());
      } else if (req.copyPaste) {
        const { source: s, destination: d } = req.copyPaste;
        for (let col = s.startColumnIndex ?? 0; col < (s.endColumnIndex ?? headers.length); col++) {
          assert.notEqual(headers[col], 'GHL Contact ID');
          sheetValues[d.startRowIndex][col] = sheetValues[s.startRowIndex][col];
        }
      } else if (req.updateCells) {
        const { start, rows } = req.updateCells;
        sheetValues[start.rowIndex][start.columnIndex] = rows[0].values[0].userEnteredValue?.stringValue ?? '';
      } else if (req.repeatCell) {
        assert.equal(req.repeatCell.cell.userEnteredFormat.wrapStrategy, 'CLIP');
        assert.equal(req.repeatCell.range.startColumnIndex, headers.indexOf('Upwork Job Desc'));
      } else {
        assert.equal(req.updateDimensionProperties.properties.pixelSize, 23);
      }
    }
    return response({});
  };
  const options = {
    sheetUrl: 'https://docs.google.com/spreadsheets/d/SHEET123/edit#gid=0',
    clientSecretPath: clientPath, tokenPath, fetchImpl: mockFetch
  };
  const sync = data => appendEvaluatedRows({ ...options, payload: data });
  const second = { person: 'Sarah Connor', rank: 2, relevantTitle: 'Marketing Director', linkedinUrl: 'linkedin.com/in/sarah' };
  const payload = {
    channelUrl: '@HousingWire', website: 'https://new.example/about',
    confirmed: [
      second, { person: 'Chris Owner', rank: 1, relevantTitle: 'CEO', linkedinUrl: 'linkedin.com/in/chris' },
      { person: 'Bob Junior', relevancy: 'Relevant' }, second,
      { person: 'Third Person', rank: 3, relevantTitle: 'President', linkedinUrl: 'Not found' }
    ]
  };
  assert.equal((await lookupChannelInSheet({ ...options, channelUrl })).eligibleSource, true);
  assert.ok((await sync({ ...payload, channelUrl: '@missing' })).skippedReason);
  sheetValues[1][2] = 'lead@shortlisted-channel.com.invalid';
  assert.equal((await lookupChannelInSheet({ ...options, channelUrl })).eligibleSource, false);
  const initial = structuredClone(sheetValues);
  assert.equal((await sync(payload)).addedCount, 3);
  assert.deepEqual(sheetValues.slice(2).map(row => row[0]), [marker, 'Existing', 'HousingWire', 'Chris', 'Sarah', 'Third', 'Another row']);
  assert.equal(sheetValues[5][2], '');
  sheetValues = initial;
  writes = 0;
  sheetValues[1] = source.slice();
  assert.ok((await sync({ ...payload, confirmed: [] })).skippedReason);
  sheetValues[1][14] = '';
  await assert.rejects(sync({ ...payload, website: '' }), /Website missing/);
  sheetValues[1] = source.slice();
  sheetValues.push([marker]);
  await assert.rejects(sync(payload), /Expected one/);
  sheetValues.pop();
  assert.equal(writes, 0);

  const result = await sync(payload);
  assert.equal(result.verified, true);
  assert.equal(result.addedCount, 2);
  assert.equal(result.updatedCount, 1);
  assert.equal(result.firstRowNumber, 4);
  assert.equal(result.skippedDuplicates, 1);
  assert.equal(result.skippedNonDecisionMakers, 1);
  assert.equal(writes, 1);
  assert.deepEqual(sheetValues.map(r => r[0]), ['First Name', 'Unrelated', marker, 'Chris', 'Sarah', 'Third', 'Existing', 'Another row']);
  assert.deepEqual(sheetValues[6], extra);
  for (const [offset, name, last, role, url] of [
    [0, 'Chris', 'Owner', 'CEO', 'linkedin.com/in/chris'],
    [1, 'Sarah', 'Connor', 'Marketing Director', 'linkedin.com/in/sarah'],
    [2, 'Third', 'Person', 'President', 'Not found']
  ]) {
    const expected = source.slice();
    if (offset) {
      for (const key of ['eMail', 'Tags', 'Comments']) expected[headers.indexOf(key)] = '';
    }
    for (const [key, value] of Object.entries({
      'First Name': name, 'Last Name': last, 'Title / Role': role, LinkedIn: url, Relevancy: 'Decision Maker',
      Website: payload.website, 'GHL Contact ID': offset ? '' : 'original-id'
    })) expected[headers.indexOf(key)] = value;
    assert.deepEqual(sheetValues[3 + offset], expected);
  }
  const before = structuredClone(sheetValues);
  assert.equal((await sync({ ...payload, website: '' })).addedCount, 0);
  assert.deepEqual(sheetValues, before);
  const duplicate = makeRow({
    'First Name': 'Chris', 'Last Name': 'Owner', LinkedIn: 'linkedin.com/in/chris',
    'YouTube Channel Link': channelUrl, eMail: 'chris@example.com', Phone: '123'
  });
  sheetValues = [headers, [marker], source.slice(), duplicate];
  assert.equal((await sync(payload)).addedCount, 2);
  assert.deepEqual(sheetValues.slice(2).map(row => [row[0], row[2], row[28]]), [
    ['Chris', 'chris@example.com', 'original-id'], ['Sarah', '', ''], ['Third', '', '']
  ]);
  assert.equal(sheetValues[2][5], '123');
  sheetValues[2][25] = 'https://www.upwork.com/jobs/~123';
  for (const col of [11, 19, 25]) sheetValues[3][col] = '';
  assert.equal((await sync(payload)).addedCount, 0);
  for (const col of [11, 19, 25]) assert.equal(sheetValues[3][col], sheetValues[2][col]);
  await assert.rejects(appendEvaluatedRows({
    ...options, payload,
    fetchImpl: async (url, opts) => {
      const response = await mockFetch(url, opts);
      if (url.endsWith(':batchUpdate')) sheetValues.push(source.slice());
      return response;
    }
  }), /verification failed/);
  const personRow = name => makeRow({
    'First Name': name, 'YouTube Channel Link': channelUrl, 'GHL Contact ID': name,
    eMail: name === 'John' ? 'lead@shortlisted-channel.com' : ''
  });
  sheetValues = [headers, personRow('John'), unrelated, personRow('Sarah'), [marker], ['Other'], personRow('Alex')];
  const discovery = { ...payload, confirmed: ['Jessica', 'William'].map(person => ({ person, relevantTitle: 'CEO' })) };
  assert.equal((await sync(discovery)).addedCount, 2);
  assert.deepEqual(sheetValues.slice(3, 8).map(r => [r[0], r[28]]), [
    ['Alex', 'Alex'], ['John', 'John'], ['Sarah', 'Sarah'], ['Jessica', ''], ['William', '']
  ]);
  assert.equal((await sync(discovery)).addedCount, 0);
  assert.equal((await lookupChannelInSheet({ ...options, channelUrl })).eligibleSource, true);
  sheetValues = [headers, [marker], unrelated, source.slice()];
  const single = await sync({ ...payload, website: '', confirmed: [second] });
  assert.equal(single.addedCount, 0);
  assert.equal(sheetValues[2][0], 'Sarah');
  assert.equal(sheetValues[2][14], source[14]);
  assert.deepEqual(sheetValues[3], unrelated);

  const unconfirmed = [
    { person: 'Pat Lee', linkedinUrl: 'Not found', relevancy: 'Relevant', relevantTitle: 'Title unavailable', rank: 1 },
    { person: 'Lee Doe', linkedinUrl: 'linkedin.com/in/lee', relevantTitle: 'Owner' },
    { person: 'Paul Leppard', relevantTitle: 'Managing Partner', relevancy: 'Decision Maker' },
    { person: 'Sarah Connor', linkedinUrl: 'Not found' }
  ];
  const review = { ...payload, confirmed: [second, { person: 'Bob Junior', relevantTitle: 'Marketing Manager', relevancy: 'Relevant' }], unconfirmed };
  let requests = 0;
  const reviewOptions = { sheetOptions: options, assign: async () => {
    requests++;
    return { status: 'created' };
  } };
  const reviewed = await syncReview(review, reviewOptions);
  assert.equal(reviewed.task.status, 'created');
  assert.equal(reviewed.confirmedCount, 1);
  assert.equal(reviewed.unconfirmedCount, 2);
  assert.deepEqual(sheetValues.slice(2, 5).map(r => [r[0], r[6], r[28]]), [
    ['Sarah', 'Decision Maker', 'original-id'], ['Pat', 'Unconfirmed', ''], ['Lee', 'Unconfirmed', '']
  ]);
  assert.equal((await syncReview(review, reviewOptions)).sheet.addedCount, 0);
  assert.equal((await syncReview({ ...review, unconfirmed: [] }, reviewOptions)).task.status, 'created');
  assert.equal(requests, 3);
  const writesBeforeRetry = writes;
  const retry = await syncReview(review, { ...reviewOptions, taskOnly: true });
  assert.equal(retry.task.status, 'created');
  assert.equal(writes, writesBeforeRetry);
  for (const row of sheetValues.slice(2)) row[2] = 'real@example.org';
  assert.equal((await syncReview(review, { ...reviewOptions, taskOnly: true })).task.status, 'created');
  assert.equal(requests, 5);

  sheetValues = [headers, source.slice(), [marker]];
  const only = { ...review, confirmed: [], unconfirmed: unconfirmed.slice(0, 1) };
  const failed = await syncReview(only, { ...reviewOptions, assign: async () => { throw new Error('GHL unavailable'); } });
  assert.equal(failed.sheet.verified, true);
  assert.equal(failed.task.status, 'unverified');
  assert.equal(sheetValues[2][6], 'Unconfirmed');
  assert.equal((await syncReview(review, reviewOptions)).sheet.verified, true);
  assert.deepEqual(sheetValues.slice(2).map(row => row[0]), ['Pat', 'Sarah', 'Lee']);

  const two = [...review.confirmed, second, { person: 'Jay Smith', relevantTitle: 'Owner' }];
  for (const n of [2, 3, 4]) {
    sheetValues = [headers, source.slice(), [marker]];
    const confirmed = [...two, ...['Max Jones', 'Alex Ross'].slice(0, n - 2).map(person => ({ person, relevantTitle: 'CEO' }))];
    let task;
    const result = await syncReview({ ...review, confirmed }, {
      ...reviewOptions, assign: async details => { task = details; return { status: 'created' }; }
    });
    assert.equal(result.task.status, 'created');
    assert.equal(task.link, 'https://www.youtube.com/@HousingWire');
    assert.equal(task.confirmedCount, n);
    assert.equal(task.unconfirmedCount, n < 3 ? 2 : 0);
    assert.equal(sheetValues.filter(r => r[6] === 'Decision Maker').length, n);
    assert.equal(sheetValues.filter(r => r[6] === 'Unconfirmed').length, task.unconfirmedCount);
    assert.equal(sheetValues.length, n + task.unconfirmedCount + 2);
  }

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

test('Haseeb review uses only the verified GHL project list and preserves deadlines', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dmf-review-task-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const users = [{ id: 'h', name: 'M Haseeb' }];
  const config = { locationId: 'loc' };
  const space = { ...config, id: '6b21386453fd6888698b3390', name: 'YouTube Channel Outreach' };
  const list = { ...config, id: '6b21386553fd6888698b33e0', name: 'Channels Outreach', parentId: space.id };
  const listPath = '/projects/lists/' + list.id;
  const tasks = [];
  const api = async p => {
    assert.equal(p, '/users/?locationId=loc');
    return { users };
  };
  const projects = async (p, data, method) => {
    if (p === '/projects/spaces/' + space.id) return space;
    if (p === listPath) return list;
    if (p === listPath + '/tasks?limit=100') return { tasks: [], nextCursor: 'next' };
    if (p === listPath + '/tasks?limit=100&cursor=next') return { tasks };
    if (p === '/projects/tasks/t1') {
      if (data) {
        assert.equal(method, 'PATCH');
        assert.deepEqual(Object.keys(data), ['body']);
        Object.assign(tasks[0].properties, data);
      }
      return { task: tasks[0] };
    }
    assert.equal(p, listPath + '/tasks');
    const { assignees, ...properties } = data;
    tasks.push({ ...config, id: 't1', assignees, properties: { ...properties, primaryListId: list.id, completed: false } });
    return { task: tasks[0] };
  };
  const run = (confirmedCount = 1, unconfirmedCount = 2) => ensureReviewTask({
    target: 'youtube.com/@example', link: 'https://www.youtube.com/@Example', confirmedCount, unconfirmedCount
  }, { api, projects, config, now: () => Date.parse('2026-12-31T00:00:00Z'), directory });
  assert.equal((await run()).status, 'created');
  const props = tasks[0].properties;
  assert.equal(props.dueDate, '2027-01-01T06:00:00.000Z');
  assert.deepEqual(tasks[0].assignees, ['h']);
  assert.ok(props.body.includes('href="https://www.youtube.com/@Example"'));
  assert.ok(props.body.includes('sync-with-crm-ytge-skill'));
  assert.equal((await run()).status, 'reused');
  assert.equal((await run(3, 0)).status, 'updated');
  assert.match(props.body, /3 confirmed profiles.*0 unconfirmed profiles/);
  assert.equal(props.dueDate, '2027-01-01T06:00:00.000Z');
  tasks[0].assignees = ['wrong'];
  await assert.rejects(run(), /verify/);
  users.push({ id: 'other', name: 'Haseeb' });
  await assert.rejects(run(), /one active/);
  list.parentId = 'wrong';
  await assert.rejects(run(), /Channels Outreach/);
  assert.equal(tasks.length, 1);
});
