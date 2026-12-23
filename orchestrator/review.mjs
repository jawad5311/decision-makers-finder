import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  appendEvaluatedRows, isShortlisted, normalizeChannelUrl, normalizeDomainForDedup, personKey,
  readContactSheet, resolveContactName, resolveRelevancy
} from './google-sheets.mjs';
import { createGhlApi, loadConfig, withUploadState } from './upload-contact.mjs';

export async function ensureReviewTask({ contactId, target, sheetUrl }, {
  api, config, now = Date.now, directory = join(homedir(), '.decision-makers-finder', 'review-tasks')
} = {}) {
  if (!/^[\w-]+$/.test(contactId || '')) throw new Error('Missing or invalid source GHL contact ID.');
  config ??= await loadConfig();
  api ??= createGhlApi(config);
  const { users } = await api('/users/?locationId=' + encodeURIComponent(config.locationId));
  const matches = users.filter(u => !u.deleted && /\bhaseeb\b/i.test(u.name));
  if (matches.length !== 1 || !matches[0].id) throw new Error('Expected one active Haseeb in the GHL location.');
  const [user] = matches;
  const path = '/contacts/' + contactId + '/tasks';
  const title = 'Review unconfirmed profiles for ' + target;
  const body = [
    'Check the profiles marked Unconfirmed for ' + target + ' in the sheet.',
    'Verify each person’s company, role and LinkedIn profile. Record your findings in the sheet.',
    sheetUrl
  ].join('\n');
  return withUploadState(directory, JSON.stringify([config.locationId, contactId, target]), async () => {
    const { tasks } = await api(path);
    const open = tasks.filter(t => t.title === title && t.completed === false);
    if (open.length > 1) throw new Error('Multiple open review tasks found. Check GHL before retrying.');
    const dueDate = new Date(Math.floor(now() / 1000) * 1000 + 86400000).toISOString();
    const current = open[0] ?? (await api(path, {
      title, body, dueDate, assignedTo: user.id, completed: false
    })).task;
    if (!current?.id) throw new Error('Missing GHL task ID. Check the task list before retrying.');
    const { task } = await api(path + '/' + encodeURIComponent(current.id));
    if (task?.id !== current.id || task.title !== title || task.assignedTo !== user.id ||
        task.completed !== false || (task.contactId && task.contactId !== contactId) ||
        !Number.isFinite(Date.parse(task.dueDate)) || (!open.length && Date.parse(task.dueDate) !== Date.parse(dueDate))) {
      throw new Error('Could not verify the review task, assignee or due date. Inspect GHL before retrying.');
    }
    return { status: open.length ? 'reused' : 'created', id: task.id, assignedTo: user.name, dueDate: task.dueDate };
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
    relevance: String(row[col('relevancy')] || '').trim().toLowerCase(),
    id: String(row[col('ghl contact id')] || '').trim()
  }));
}

export async function syncReview(payload, {
  sheetOptions = {}, read = readContactSheet, sync = appendEvaluatedRows, assign = ensureReviewTask, taskOnly = false
} = {}) {
  const channel = normalizeChannelUrl(payload.channelUrl || payload.youtubeChannelLink || payload.youtube);
  const target = channel || normalizeDomainForDedup(payload.website || payload.domain);
  if (!target || !Array.isArray(payload.confirmed) || !Array.isArray(payload.unconfirmed)) {
    throw new Error('Supply a channel or domain and both confirmed and unconfirmed arrays.');
  }
  const confirmed = payload.confirmed.filter(c => resolveRelevancy(c) === 'Decision Maker');
  const seen = new Set(payload.confirmed.map(identity));
  const confirmedNames = new Set(payload.confirmed.map(c => {
    const { firstName, lastName } = resolveContactName(c);
    return personKey(firstName, lastName);
  }));
  let sourceId;
  if (payload.unconfirmed.length) {
    const previous = inspect(await read(sheetOptions), channel, target);
    sourceId = previous[0]?.id;
    for (const row of previous) {
      if (row.relevance === 'decision maker') {
        seen.add(row.key);
        confirmedNames.add(row.name);
      }
    }
  }
  const pending = [];
  for (const c of payload.unconfirmed) {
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
  const result = { sheet, unconfirmedCount: pending.length, task: { status: 'not needed' } };
  if (sheet.skippedReason || !pending.length) return result;

  try {
    const snapshot = await read(sheetOptions);
    const rows = inspect(snapshot, channel, target);
    if (!pending.every(c => rows.some(row => row.key === identity(c) && row.relevance === 'unconfirmed'))) {
      throw new Error('Unconfirmed profiles could not be verified in the sheet.');
    }
    if (channel && (!rows[0]?.eligible || rows[0].id !== sourceId)) {
      throw new Error('Channel source is no longer eligible or has changed.');
    }
    const ids = new Set(rows.map(r => r.id).filter(Boolean));
    const contactId = channel ? rows[0]?.id : ids.size === 1 ? [...ids][0] : '';
    if (!contactId) throw new Error('No unambiguous source GHL contact ID. No CRM contact was created.');
    const sheetUrl = snapshot.urlInfo.url.split('#')[0] + '#gid=' + snapshot.target.sheetId;
    result.task = await assign({ contactId, target, sheetUrl });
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
