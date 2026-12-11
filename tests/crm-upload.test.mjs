import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { uploadDecisionMaker } from '../orchestrator/upload-contact.mjs';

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
