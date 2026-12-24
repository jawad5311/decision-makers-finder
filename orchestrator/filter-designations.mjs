import { readFile, rename, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Full role matches mirror the Finder's eight tiers. Substrings such as
// "President" in "Vice President of Sales" are not a designation match.
const targets = [
  /^(?:chief marketing officer|cmo)$/,
  /^chief marketing (?:and )?communications? officer$/,
  /^(?:vp|vice president) (?:of )?marketing$/,
  /^head (?:of )?marketing(?: (?:and )?communications?)?$/,
  /^(?:(?:digital )?marketing director|director (?:of )?(?:digital )?marketing)$/,
  /^(?:(?:digital |content )?marketing manager|manager (?:of )?(?:digital |content )?marketing)$/,
  /^(?:founder|co ?founder|owner|co ?owner|business owner)$/,
  /^(?:ceo|chief executive officer|president)$/
];

function normalize(value) {
  return String(value || '').toLowerCase().replaceAll('.', '').replaceAll('&', ' and ')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

const unavailable = /^(?:|n a|na|unknown|none|not (?:found|listed|mentioned|provided|available)|unavailable|no (?:title|designation|role)(?: mentioned| provided| listed)?|(?:title|designation|role) (?:unavailable|unknown|not (?:available|found|listed|mentioned|provided)))$/;

function classify(contact, podcast, verified) {
  const title = [contact.relevantTitle, contact.title, contact.role, contact.designation]
    .map(normalize).find(value => !unavailable.test(value));
  if (!title) return 'missing';
  // Older run files have no channel flag. Only accept an explicit, evidenced
  // podcast role there, never a bare Host or an unrelated channel.
  const host = /^(?:podcast )?(?:co ?)?host$/.test(title);
  const legacyHost = podcast === undefined && title.startsWith('podcast ') &&
    verified && contact.linkAnalysis?.trim();
  if (host && (podcast === true || legacyHost ||
      (podcast === undefined && contact.independentPodcastOwner === true && contact.linkAnalysis?.trim()))) {
    return 'podcast-host';
  }
  if (contact.independentPodcastOwner === true && contact.linkAnalysis?.trim() &&
      /^(?:executive producer|creator)$/.test(title)) return 'target';
  const role = title.replace(/\b(?:mktg|mkt)\b/g, 'marketing').replace(/\bmgr\b/g, 'manager')
    .replace(/\bdir\b/g, 'director').replace(/\bcomms\b/g, 'communications');
  return targets.some(pattern => pattern.test(role)) ? 'target' : 'outside';
}

export function filterDesignations(payload) {
  if (!Array.isArray(payload.confirmed) || !Array.isArray(payload.unconfirmed)) {
    throw new Error('Expected confirmed and unconfirmed profile arrays.');
  }
  const confirmed = [];
  const unconfirmed = [];
  const disqualified = [...(payload.disqualified ?? [])];
  function route(contact, verified) {
    const result = classify(contact, payload.isPodcastChannel, verified);
    if (result === 'outside') {
      disqualified.push({ ...contact, verification: 'Disqualified', reason: 'Outside target designations' });
    } else if (result === 'podcast-host' && verified) {
      confirmed.push({ ...contact, tier: 7, relevancy: 'Decision Maker' });
    } else if (result === 'missing') {
      unconfirmed.push({ ...contact, relevantTitle: 'Title unavailable', rank: null, tier: null,
        verification: verified ? 'Unconfirmed' : contact.verification || 'Unconfirmed' });
    } else {
      (verified ? confirmed : unconfirmed).push(contact);
    }
  }
  payload.confirmed.forEach(c => route(c, true));
  payload.unconfirmed.forEach(c => route(c, false));
  return { ...payload, confirmed, unconfirmed, disqualified };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  if (!file) throw new Error('Supply the evaluated profiles JSON path.');
  const result = filterDesignations(JSON.parse(await readFile(file, 'utf8')));
  const temp = file + '.' + process.pid + '.tmp';
  await writeFile(temp, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  await rename(temp, file);
  console.log(JSON.stringify({ confirmed: result.confirmed.length, unconfirmed: result.unconfirmed.length,
    disqualified: result.disqualified.length }));
}
