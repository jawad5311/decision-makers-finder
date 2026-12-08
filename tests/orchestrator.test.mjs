import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  normalizeDomain,
  buildBridgeHtml,
  parseCliArgs
} from '../orchestrator/run-search.mjs';

import {
  DEFAULT_HEADERS,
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
    '--query', 'CMO',
    '--queries', 'Founder;;Head of Marketing',
    '--linkedin', 'true',
    '--window-state', 'normal',
    '--open-monitor'
  ]);
  assert.equal(args.domain, 'https://www.harringtonstarr.com');
  assert.deepEqual(args.queries, ['CMO', 'Founder', 'Head of Marketing']);
  assert.equal(args.linkedIn, true);
  assert.equal(args.windowState, 'normal');
  assert.equal(args.openMonitor, true);

  const html = buildBridgeHtml({ jobId: 'j1', domain: 'a.com', note: '</script><img src=x>' });
  assert.match(html, /meta name="dmf-orchestrator-bridge" content="1"/);
  assert.equal(html.includes('</script><img'), false);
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

  const rows = normalizeEvaluatedRows(payload, { dateStr: '2026-12-08' });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].length, DEFAULT_HEADERS.length);
  assert.equal(rows[0][0], 'Chris');
  assert.equal(rows[0][1], 'Marais');
  assert.equal(rows[0][6], 'Decision Maker');
  assert.equal(rows[0][7], 'Head of Marketing & Communications');
  assert.equal(rows[0][8], 'Harrington Starr');
  assert.equal(rows[0][14], 'harringtonstarr.com');
  assert.equal(rows[0][16], 'https://www.linkedin.com/in/christianmarais/');
  assert.equal(rows[0][29], '2026-12-08');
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
  assert.equal(res1.addedCount, 2);
  assert.equal(res1.skippedDuplicates, 0);
  assert.deepEqual(sheetValues[0], DEFAULT_HEADERS);
  assert.equal(sheetValues.length, 3);

  // Second run with same payload skips both as duplicates.
  const res2 = await appendEvaluatedRows({
    payload,
    sheetUrl,
    clientSecretPath: clientPath,
    tokenPath,
    fetchImpl: mockFetch
  });
  assert.equal(res2.addedCount, 0);
  assert.equal(res2.skippedDuplicates, 2);
  assert.equal(sheetValues.length, 3);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
