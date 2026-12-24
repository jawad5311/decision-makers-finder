import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { uploadDecisionMaker } from '../orchestrator/upload-contact.mjs';
import { uploadChannelContactsToCrm } from '../orchestrator/google-sheets.mjs';

test('creates a missing card, links to the exact existing card, and safely replays', async t => {
  const stateDirectory = await mkdtemp(join(tmpdir(), 'decision-maker-crm-'));
  t.after(() => rm(stateDirectory, { recursive: true, force: true }));
  const config = { baseUrl: 'https://crm.example', locationId: 'location', token: 'fake' };
  const nearby = { id: 'other', name: 'Studio - @studio2', pipelineId: 'pipeline' };
  const cards = [nearby];
  const relations = [];
  let uploads = 0;
  const fetchRequest = async (url, request) => {
    const { pathname, searchParams } = new URL(url);
    const body = request.body && JSON.parse(request.body);
    switch (pathname) {
      case '/opportunities/pipelines':
        return Response.json({ pipelines: [{ name: 'YouTube Channel Outreach', id: 'pipeline', stages: [{ name: 'Shortlisted Channel', id: 'stage' }] }] });
      case '/opportunities/search':
        assert.equal(searchParams.get('q'), 'Studio - @studio');
        assert.equal(searchParams.get('pipelineId'), 'pipeline');
        return Response.json({ opportunities: cards, meta: { total: cards.length } });
      case '/contacts/upsert':
        assert.equal(body.locationId, 'location');
        uploads++;
        return Response.json({ contact: { id: body.email } });
      case '/opportunities/':
        assert.equal(body.pipelineStageId, 'stage');
        assert.equal(body.status, 'open');
        cards.push({ ...body, id: 'new' });
        return Response.json({ opportunity: cards.at(-1) });
      case '/associations/objectKey/opportunity':
        return Response.json({ associations: [{ key: 'OPPORTUNITIES_CONTACTS_ADDITIONAL_ASSOCIATION',
          firstObjectKey: 'contact', secondObjectKey: 'opportunity', id: 'additional' }] });
      case '/associations/relations/new':
        return Response.json({ relations });
      case '/associations/relations':
        assert.deepEqual(body, { locationId: 'location', pipelineId: 'pipeline', associationId: 'additional',
          firstRecordId: 'second@example.com', secondRecordId: 'new' });
        relations.push(body);
        return Response.json(body);
      default:
        assert.fail(pathname);
    }
  };
  const upload = email => uploadDecisionMaker({ channelName: 'Studio', handle: '@studio', contact: { email } },
    { config, fetchRequest, stateDirectory });
  assert.equal((await upload('first@example.com')).created, true);
  assert.equal((await upload('second@example.com')).created, false);
  assert.equal((await upload('second@example.com')).opportunity.id, 'new');
  assert.equal(cards.length, 2);
  assert.equal(cards[1].contactId, 'first@example.com');
  assert.equal(relations.length, 1);
  cards.push({ ...cards[1], id: 'duplicate' });
  await assert.rejects(upload('third@example.com'), /Ambiguous/);
  assert.equal(uploads, 3);
});

test('uploads pending decision makers for one channel and records IDs for retries', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'decision-maker-crm-sheet-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const clientSecretPath = join(directory, 'client.json');
  const tokenPath = join(directory, 'token.json');
  await writeFile(clientSecretPath, JSON.stringify({ installed: { client_id: 'id', client_secret: 'secret' } }));
  await writeFile(tokenPath, JSON.stringify({ access_token: 'token', expiry_date: Date.now() + 3600000 }));

  const rows = [
    ['YouTube Channel Name', 'YouTube Channel Link', 'Relevancy', 'eMail', 'Phone', 'GHL Contact ID', 'First Name'],
    ['ADD NEW CHANNELS BELOW'],
    ['Studio', 'youtube.com/@Studio'],
    ['', '@Studio', 'Decision Maker', 'sam@example.com', '', '', 'Sam'],
    ['', '@Studio', 'Decision Maker', 'invalid', '+15555550123', '', 'Kim'],
    ['', '@Studio', 'Decision Maker'],
    ['', '@Studio', 'Relevant', 'relevant@example.com'],
    ['Other', '@Other', 'Decision Maker', 'other@example.com'],
    ['', '@Studio', 'Decision Maker', 'previous@example.com', '', 'previous-id']
  ];
  const fetchImpl = async (url, request) => {
    const { pathname, searchParams } = new URL(url);
    if (searchParams.has('fields')) return Response.json({ sheets: [{ properties: { sheetId: 0, title: 'Leads' } }] });
    if (request.method === 'GET') return Response.json({ values: rows });
    if (pathname.endsWith(':batchUpdate')) {
      for (const { moveDimension: move } of JSON.parse(request.body).requests) {
        const i = move.source.startIndex;
        const d = move.destinationIndex;
        rows.splice(d > i ? d - 1 : d, 0, rows.splice(i, 1)[0]);
      }
      return Response.json({});
    }
    const [, row] = decodeURIComponent(pathname).match(/\/values\/'Leads'!F(\d+)$/);
    assert.equal(searchParams.get('valueInputOption'), 'RAW');
    rows[Number(row) - 1][5] = JSON.parse(request.body).values[0][0];
    return Response.json({});
  };
  const calls = [];
  const uploadContact = async input => {
    calls.push(input);
    return { contact: { id: `contact-${calls.length}` }, opportunity: { id: 'card' }, created: calls.length === 1 };
  };
  const options = { channelUrl: '@studio', sheetUrl: 'https://docs.google.com/spreadsheets/d/TEST/edit#gid=0',
    clientSecretPath, tokenPath, fetchImpl, uploadContact };
  const result = await uploadChannelContactsToCrm(options);
  assert.deepEqual(calls, [
    { channelName: 'Studio', handle: 'Studio', contact: { firstName: 'Sam', lastName: '', email: 'sam@example.com' } },
    { channelName: 'Studio', handle: 'Studio', contact: { firstName: 'Kim', lastName: '', phone: '+15555550123' } }
  ]);
  assert.deepEqual(result.uploaded, [
    { rowNumber: 4, contactId: 'contact-1', opportunityId: 'card', created: true },
    { rowNumber: 5, contactId: 'contact-2', opportunityId: 'card', created: false }
  ]);
  assert.deepEqual(result.missingContactDetails, [6]);
  assert.equal(result.alreadyUploaded, 1);
  const retry = await uploadChannelContactsToCrm(options);
  assert.equal(retry.alreadyUploaded, 3);
  assert.deepEqual(retry.uploaded, []);
  assert.equal(calls.length, 2);
});
