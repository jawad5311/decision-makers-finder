import { filterDesignations } from './filter-designations.mjs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  appendEvaluatedRows, isShortlisted, normalizeChannelUrl, normalizeDomainForDedup, personKey,
  readContactSheet, resolveContactName, resolveRelevancy
} from './google-sheets.mjs';
import { createGhlApi, loadConfig, projectApi, withUploadState } from './upload-contact.mjs';

function dueIn30Hours(now) {
  return new Date(now + 30 * 60 * 60 * 1000).toISOString();
}

function reviewBody(link, confirmedCount, unconfirmedCount, channel) {
  const count = (n, label) => n + ' ' + label + (n === 1 ? ' profile' : ' profiles');
  return [
    'Confirm the decision makers for the following ' + (channel ? 'YouTube channel.' : 'company.'),
    '',
    link,
    '',
    count(confirmedCount, 'confirmed'),
    count(unconfirmedCount, 'unconfirmed'),
    '',
    'After reviewing the ' + (channel ? 'channel' : 'company') + ', sync contacts with crm using the sync-with-crm-ytge-skill'
  ].join('\n');
}

const spaceId = '6b21386453fd6888698b3390';
const listId = '6b21386553fd6888698b33e0';

function readable(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim();
}

export async function ensureReviewTask({ target, link, confirmedCount, unconfirmedCount }, {
  config, api, projects, now = Date.now, directory = join(homedir(), '.decision-makers-finder', 'review-tasks')
} = {}) {
  config ??= await loadConfig();
  api ??= createGhlApi(config);
  projects ??= await projectApi(config);
  const [space, list, { users }] = await Promise.all([
    projects('/projects/spaces/' + spaceId), projects('/projects/lists/' + listId),
    api('/users/?locationId=' + encodeURIComponent(config.locationId))
  ]);
  if (space.id !== spaceId || space.name !== 'YouTube Channel Outreach' ||
      list.id !== listId || list.parentId !== spaceId || list.name !== 'Channels Outreach' ||
      [space, list].some(item => item.locationId !== config.locationId)) {
    throw new Error('Cannot verify GoHighLevel YouTube Channel Outreach / Channels Outreach.');
  }
  const matches = users.filter(u => !u.deleted && /\bhaseeb\b/i.test(u.name));
  if (matches.length !== 1 || !matches[0].id) throw new Error('Expected one active Haseeb in the GHL location.');
  const [user] = matches;
  const path = '/projects/lists/' + listId + '/tasks';
  const title = 'Confirm decision makers for ' + target;
  const body = reviewBody(link, confirmedCount, unconfirmedCount, target.startsWith('youtube.com/'))
    .split('\n').map(line => {
      const safe = line.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
      return line === link ? '<p><a href="' + safe + '">' + safe + '</a></p>' : '<p>' + safe + '</p>';
    }).join('');
  return withUploadState(directory, JSON.stringify([listId, target]), async () => {
    const open = [];
    const cursors = new Set();
    let cursor;
    do {
      if (cursors.has(cursor)) throw new Error('Repeated project task cursor.');
      cursors.add(cursor);
      const page = await projects(path + '?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      open.push(...page.tasks.filter(t => t.properties.title === title && !t.properties.completed));
      cursor = page.nextCursor;
    } while (cursor);
    if (open.length > 1) throw new Error('Multiple open review tasks in Channels Outreach.');
    const [existing] = open;
    const owned = t => t?.locationId === config.locationId && t.properties.primaryListId === listId &&
      t.assignees?.length === 1 && t.assignees[0] === user.id;
    if (existing && (!owned(existing) || !existing.id || !Date.parse(existing.properties.dueDate))) {
      throw new Error('Cannot verify existing review task destination, owner or deadline.');
    }
    const dueDate = existing?.properties.dueDate ?? dueIn30Hours(now());
    let id = existing?.id;
    let status = 'reused';
    if (!existing) {
      id = (await projects(path, { title, body, dueDate, assignees: [user.id] })).task?.id;
      status = 'created';
    } else if (readable(existing.properties.body) !== readable(body)) {
      await projects('/projects/tasks/' + encodeURIComponent(id), { body }, 'PATCH');
      status = 'updated';
    }
    if (!id) throw new Error('Missing project task ID. Inspect Channels Outreach before retrying.');
    const { task } = await projects('/projects/tasks/' + encodeURIComponent(id));
    if (task?.id !== id || !owned(task) || task.properties.title !== title || task.properties.completed ||
        readable(task.properties.body) !== readable(body) || Date.parse(task.properties.dueDate) !== Date.parse(dueDate)) {
      throw new Error('Could not verify the Channels Outreach review task.');
    }
    return { status, id, assignedTo: user.name, dueDate, space: space.name, list: list.name };
  });
}

function identity(contact) {
  const { firstName, lastName } = resolveContactName(contact);
  return personKey(firstName, lastName, contact.linkedinUrl || contact.linkedInUrl || contact.profileUrl || contact.url);
}

function inspect(sheet, channel, target) {
  const [headers = [], ...data] = sheet.existingValues;
  const col = name => headers.findIndex(h => String(h).trim().toLowerCase() === name);
  const key = col(channel ? 'youtube channel link' : 'website');
  const normalize = channel ? normalizeChannelUrl : normalizeDomainForDedup;
  return data.filter(r => normalize(r[key]) === target).map(row => ({
    key: personKey(row[col('first name')], row[col('last name')], row[col('linkedin')]),
    name: personKey(row[col('first name')], row[col('last name')]),
    eligible: isShortlisted(row[col('email')]),
    relevance: String(row[col('relevancy')] || ''),
    id: String(row[col('ghl contact id')] || '').trim()
  }));
}

export async function syncReview(payload, {
  sheetOptions = {}, read = readContactSheet, sync = appendEvaluatedRows, assign = ensureReviewTask, taskOnly = false
} = {}) {
  const rawChannel = String(payload.channelUrl || payload.youtubeChannelLink || payload.youtube || '').trim();
  const channel = normalizeChannelUrl(rawChannel);
  const target = channel || normalizeDomainForDedup(payload.website || payload.domain);
  if (!target || !Array.isArray(payload.confirmed) || !Array.isArray(payload.unconfirmed)) {
    throw new Error('Supply a channel or domain and both confirmed and unconfirmed arrays.');
  }
  payload = filterDesignations(payload);
  const confirmedKeys = new Set();
  const confirmed = payload.confirmed.filter(c => {
    if (resolveRelevancy(c) !== 'Decision Maker') return false;
    const key = identity(c);
    if (!key) throw new Error('Confirmed contact needs a name or LinkedIn URL.');
    if (confirmedKeys.has(key)) return false;
    confirmedKeys.add(key);
    return true;
  });
  const seen = new Set(payload.confirmed.map(identity));
  const confirmedNames = new Set(payload.confirmed.map(c => {
    const { firstName, lastName } = resolveContactName(c);
    return personKey(firstName, lastName);
  }));
  let sourceId;
  if (payload.unconfirmed.length || confirmed.length) {
    const previous = inspect(await read(sheetOptions), channel, target);
    sourceId = previous.find(row => row.eligible)?.id;
    for (const row of previous) {
      if (row.relevance.trim().toLowerCase() === 'decision maker') {
        seen.add(row.key);
        confirmedNames.add(row.name);
      }
    }
  }
  const pending = [];
  for (const c of confirmed.length >= 3 ? [] : payload.unconfirmed) {
    const key = identity(c);
    if (!key) throw new Error('Unconfirmed profile needs a name or LinkedIn URL.');
    if (seen.has(key) || confirmedNames.has(key)) continue;
    seen.add(key);
    pending.push({ ...c, relevancy: 'Unconfirmed', tier: null, rank: null });
  }
  // Stable ordering puts confirmed contacts first even when their ranks are absent.
  const sheet = taskOnly ? { taskOnly } : await sync({
    ...sheetOptions, includeRelevant: true,
    payload: { ...payload, confirmed: [...confirmed, ...pending], unconfirmed: [] }
  });
  const result = { sheet, confirmedCount: confirmed.length, unconfirmedCount: pending.length, task: { status: 'not needed' } };
  if (sheet.skippedReason || (!pending.length && !confirmed.length)) return result;

  try {
    const snapshot = await read(sheetOptions);
    const rows = inspect(snapshot, channel, target);
    const saved = (c, label) => rows.some(row => row.key === identity(c) && row.relevance === label);
    if (!confirmed.every(c => saved(c, 'Decision Maker'))) {
      throw new Error('Confirmed decision makers could not be verified in the sheet.');
    }
    if (!pending.every(c => saved(c, 'Unconfirmed'))) {
      throw new Error('Unconfirmed profiles could not be verified in the sheet.');
    }
    if (channel && !rows.some(row => row.eligible && row.id === sourceId)) {
      throw new Error('Channel source is no longer eligible or has changed.');
    }
    // Preserve case-sensitive YouTube channel IDs when converting handles and bare links.
    const link = channel
      ? 'https://www.youtube.com/' + rawChannel.replace(/^(?:https?:\/\/)?(?:(?:www|m)\.)?youtube\.com\//i, '').split(/[?#]/)[0]
      : 'https://' + target;
    result.task = await assign({ target, link, confirmedCount: confirmed.length, unconfirmedCount: pending.length });
  } catch (error) {
    result.task = { status: 'unverified', error: error.message };
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , input, mode] = process.argv;
    if (!input || (mode && mode !== '--task-only')) throw new Error('Usage: node orchestrator/review.mjs <evaluated.json> [--task-only]');
    const result = await syncReview(JSON.parse(await readFile(input, 'utf8')), { taskOnly: Boolean(mode) });
    console.log(JSON.stringify(result, null, 2));
    if (result.task.status === 'unverified') process.exitCode = 1;
  } catch (error) {
    console.error('[Review]', error.message);
    process.exitCode = 1;
  }
}
