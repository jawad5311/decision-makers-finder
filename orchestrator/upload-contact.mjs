import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dataDirectory = 'D:/Work/ChatGPT-Work/data';
const defaultStateDirectory = join(homedir(), '.decision-makers-finder', 'crm-upload');

export async function loadConfig() {
  const [token, locationId] = await Promise.all([
    readFile(join(dataDirectory, 'api-token-ghl-for-contact-uploading.txt'), 'utf8'),
    readFile(join(dataDirectory, 'ghl-ytge-location-id.txt'), 'utf8')
  ]);
  if (!token.trim() || !locationId.trim()) throw new Error('Missing HighLevel token or location ID.');
  return { token: token.trim(), locationId: locationId.trim(), baseUrl: 'https://services.leadconnectorhq.com' };
}

export function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function ghlHeaders(config, includeContentType) {
  return {
    Authorization: 'Bearer ' + config.token,
    Version: 'v3',
    ...(config.locationId ? { 'Location-Id': config.locationId } : {}),
    Accept: 'application/json',
    ...(includeContentType ? { 'Content-Type': 'application/json' } : {})
  };
}

export async function withUploadState(directory, key, run) {
  await mkdir(directory, { recursive: true });
  const prefix = join(directory, createHash('sha256').update(key).digest('hex'));
  const lock = prefix + '.lock';
  const filename = prefix + '.json';
  const temporary = prefix + '.tmp';

  try {
    await mkdir(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('Another upload is active for this channel. Retry after it finishes. If it crashed, check the CRM before clearing ' + lock);
  }

  try {
    return await run({
      async read() {
        try {
          return JSON.parse(await readFile(filename, 'utf8'));
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          return null;
        }
      },
      async write(value) {
        await writeFile(temporary, JSON.stringify(value));
        await rename(temporary, filename);
      },
      async clear() {
        await rm(filename, { force: true });
      }
    });
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}
export async function uploadDecisionMaker({ contact: details, channelName, handle }, options = {}) {
  if (!isValidEmail(details?.email) && !(typeof details?.phone === 'string' && details.phone.trim())) throw new Error('Supply a contact email or phone.');
  if (details.tags !== undefined && (!Array.isArray(details.tags) || details.tags.some(tag =>
    typeof tag !== 'string' || tag.trim().toLowerCase() === 'youtube-outreach-test-shortlist'))) {
    throw new Error('Invalid or reserved decision-maker tags.');
  }
  const config = options.config ?? await loadConfig();
  return saveOpportunityContact({ config, channelName, handle, fetchRequest: options.fetchRequest ?? fetch, stateDirectory: options.stateDirectory ?? defaultStateDirectory }, async api => {
    const { contact } = await api('/contacts/upsert', { ...details, locationId: config.locationId });
    return contact;
  });
}

// Projects resolves the location from its token and rejects Location-Id headers.
export async function projectApi({ baseUrl }) {
  const token = (await readFile(join(dataDirectory, 'ghl-project-management-token.txt'), 'utf8')).trim();
  if (!token) throw new Error('Missing HighLevel project management token.');
  return createGhlApi({ baseUrl, token });
}

export function createGhlApi(config, fetchRequest = fetch) {
  return async function api(path, body, method = body ? 'POST' : 'GET') {
    const response = await fetchRequest(config.baseUrl + path, {
      method, headers: ghlHeaders(config, Boolean(body)),
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) {
      const error = new Error('HighLevel ' + path.split('?')[0] + ' (' + response.status + ')');
      error.status = response.status;
      throw error;
    }
    return response.json();
  };
}

async function saveOpportunityContact({ config, channelName, handle, fetchRequest, stateDirectory }, saveContact) {
  const name = channelName?.trim();
  const slug = handle?.trim().replace(/^@/, '');
  if (!name || !slug || /[\s@/?#]/.test(slug)) throw new Error('Supply a channel name and handle.');
  const { locationId } = config;
  const title = name + ' - @' + slug;
  const key = JSON.stringify(['decisionMakerCard', config.baseUrl, locationId, title]);
  const api = createGhlApi(config, fetchRequest);
  function unique(rows, target) {
    const matches = rows.filter(row => row.name === target);
    if (matches.length !== 1 || !matches[0].id) throw new Error('Expected one ' + target);
    return matches[0];
  }
  return withUploadState(stateDirectory, key, async state => {
    const query = new URLSearchParams({ locationId });
    const { pipelines } = await api('/opportunities/pipelines?' + query);
    const pipeline = unique(pipelines, 'YouTube Channel Outreach');
    const matches = new Map();
    const search = new URLSearchParams({ locationId, pipelineId: pipeline.id, q: title, limit: '100' });
    let count = 0;
    while (true) {
      const { opportunities, meta } = await api('/opportunities/search?' + search);
      if (!Array.isArray(opportunities) || !Number.isInteger(Number(meta?.total)) || meta?.total == null) throw new Error('Invalid opportunity search response.');
      for (const card of opportunities) {
        if (card.pipelineId === pipeline.id && card.name === title) matches.set(card.id, card);
      }
      count += opportunities.length;
      if (count >= meta.total) break;
      if (!opportunities.length || !meta.startAfterId || search.get('startAfterId') === meta.startAfterId) {
        throw new Error('Incomplete opportunity search.');
      }
      search.set('startAfterId', meta.startAfterId);
      search.set('startAfter', meta.startAfter);
    }
    const stored = await state.read();
    if (stored?.id && !matches.has(stored.id)) {
      try {
        const { opportunity } = await api('/opportunities/' + encodeURIComponent(stored.id));
        if (opportunity.name === title && opportunity.pipelineId === pipeline.id) matches.set(opportunity.id, opportunity);
      } catch (error) {
        if (error.status !== 404) throw error;
      }
    }
    if (matches.size > 1) throw new Error('Ambiguous exact opportunity title: ' + title);
    let [opportunity] = matches.values();
    const created = !opportunity;
    if (created && stored?.pending) throw new Error('Previous opportunity creation is unconfirmed. Reconcile the card before retrying.');
    const stage = created && unique(pipeline.stages, 'Shortlisted Channel');
    const contact = await saveContact(api);
    if (!contact?.id) throw new Error('Contact upsert returned no ID.');
    if (created) {
      await state.write({ pending: true });
      try {
        ({ opportunity } = await api('/opportunities/', { locationId, pipelineId: pipeline.id,
          pipelineStageId: stage.id, name: title, contactId: contact.id, status: 'open' }));
      } catch (error) {
        if ([400, 401, 403, 422, 429].includes(error.status)) await state.clear();
        throw error;
      }
    }
    if (!opportunity?.id) throw new Error('Opportunity returned no ID.');
    await state.write({ id: opportunity.id });
    if (opportunity.contactId !== contact.id) {
      const { associations } = await api('/associations/objectKey/opportunity?' + query);
      const definitions = associations.filter(a => a.key === 'OPPORTUNITIES_CONTACTS_ADDITIONAL_ASSOCIATION' &&
        a.firstObjectKey === 'contact' && a.secondObjectKey === 'opportunity');
      if (definitions.length !== 1 || !definitions[0].id) throw new Error('Additional Contacts association unavailable.');
      const associationId = definitions[0].id;
      const relationQuery = new URLSearchParams({ locationId, limit: '100' });
      let linked = false;
      for (let skip = 0; ; skip += 100) {
        relationQuery.set('skip', skip);
        const { relations } = await api('/associations/relations/' + encodeURIComponent(opportunity.id) + '?' + relationQuery);
        linked = relations.some(r => r.associationId === associationId && r.firstRecordId === contact.id && r.secondRecordId === opportunity.id);
        if (linked || relations.length < 100) break;
      }
      if (!linked) await api('/associations/relations', {
        locationId, pipelineId: pipeline.id, associationId,
        firstRecordId: contact.id, secondRecordId: opportunity.id
      });
    }
    return { contact, opportunity, created };
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const inputPath = process.argv[2];
    if (!inputPath) throw new Error('Usage: node orchestrator/upload-contact.mjs <contact.json>');
    const input = JSON.parse(await readFile(inputPath, 'utf8'));
    const result = await uploadDecisionMaker(input);
    console.log(JSON.stringify({
      contactId: result.contact.id,
      opportunityId: result.opportunity.id,
      created: result.created
    }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
