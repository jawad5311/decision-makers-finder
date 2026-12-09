const RUN_STATE_KEY = 'decisionMakerRunState';
const RUN_HISTORY_KEY = 'decisionMakerRunHistory';
const EXPORT_TEXT_KEY = 'decisionMakerExportText';
const PENDING_AI_KEY = 'decisionMakerPendingAi';
const NEXT_PROFILE_ALARM = 'dmf-next-profile';
const BRIDGE_POLL_ALARM = 'dmf-orchestrator-bridge-poll';
const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:47832';
const AI_URL_FILE = 'ai-url.txt';
const MONITOR_PAGE = 'monitor.html';
const SETTINGS_PAGE = 'settings.html';
const MAX_LOGS = 200;
const MAX_HISTORY_RUNS = 10;
const PROFILE_DELAY_MIN_MS = 15000;
const PROFILE_DELAY_MAX_MS = 30000;
const MAX_PROFILE_TABS = 3;
let stateOperations = Promise.resolve();

// Tab updates, result messages, and Stop can arrive together. Serialize writes
// so concurrent callbacks cannot overwrite each other's collected data.
function enqueueStateOperation(operation) {
  const result = stateOperations.then(operation);
  stateOperations = result.catch(() => undefined);
  return result;
}

function cleanDomain(value) {
  return String(value || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0].trim();
}

function buildSearchUrl(domain, query, linkedIn = false, rawQueries = false) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return null;
  const suffix = linkedIn && !/\blinkedin\b/i.test(cleanQuery) ? ' linkedin' : '';
  if (rawQueries) {
    return `https://www.google.com/search?q=${encodeURIComponent(`${cleanQuery}${suffix}`)}`;
  }
  const cleanHost = cleanDomain(domain);
  if (!cleanHost || !/^[a-z0-9.-]+$/i.test(cleanHost)) return null;
  return `https://www.google.com/search?q=${encodeURIComponent(`${cleanHost} ${cleanQuery}${suffix}`)}`;
}

function randomDelayMs(minSeconds, maxSeconds) {
  return (Math.floor(Math.random() * (maxSeconds - minSeconds + 1)) + minSeconds) * 1000;
}

function validateHttpUrl(rawValue, sourceLabel = 'settings') {
  const value = String(rawValue || '').trim();
  if (!value) return { ok: false, error: 'No AI Chat URL configured.' };
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { ok: true, url: parsed.toString() };
    }
    return { ok: false, error: `AI Chat URL in ${sourceLabel} must start with http:// or https://.` };
  } catch {
    return { ok: false, error: `Invalid AI Chat URL in ${sourceLabel}: "${value}"` };
  }
}

function parseAiUrlFile(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    return validateHttpUrl(line, AI_URL_FILE);
  }
  return { ok: false, error: 'No AI Chat URL configured. Set it in Settings or paste it in ai-url.txt.' };
}

async function readConfiguredAiUrlFromFile() {
  if (typeof chrome?.runtime?.getURL !== 'function' || typeof fetch !== 'function') {
    return { ok: false, error: 'No AI Chat URL configured. Set it in Settings.' };
  }
  try {
    const response = await fetch(chrome.runtime.getURL(AI_URL_FILE), { cache: 'no-store' });
    if (!response.ok) {
      return { ok: false, error: `Could not load ${AI_URL_FILE} (HTTP ${response.status}).` };
    }
    return parseAiUrlFile(await response.text());
  } catch (error) {
    return { ok: false, error: `Could not read ${AI_URL_FILE}: ${String(error)}` };
  }
}

function normalizeSkillName(rawSkill) {
  return String(rawSkill || '').trim();
}

async function readAiConfig() {
  const stored = await chrome.storage.local.get({ aiChatUrl: '', aiSkillName: '' });
  const skillName = normalizeSkillName(stored.aiSkillName);
  if (String(stored.aiChatUrl || '').trim()) {
    const validated = validateHttpUrl(stored.aiChatUrl, 'Settings');
    return { ...validated, skillName, source: 'settings' };
  }
  const fileResult = await readConfiguredAiUrlFromFile();
  return { ...fileResult, skillName, source: 'file' };
}

function appendLog(logs, level, message, detail = '') {
  const existing = Array.isArray(logs) ? logs : [];
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
    level,
    message,
    detail
  };
  return [...existing, entry].slice(-MAX_LOGS);
}

function sanitizeCell(value) {
  return String(value ?? '').replace(/,/g, '').replace(/[\t\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function buildSavedRows(state) {
  return (state.profileLinks || []).map(link => {
    const matches = (state.records || []).filter(item => String(item.link).toLowerCase() === String(link).toLowerCase());
    return {
      profileUrl: sanitizeCell(link),
      heading: sanitizeCell(matches.find(item => item.heading)?.heading || ''),
      title: sanitizeCell(matches.find(item => item.div1)?.div1 || ''),
      description: sanitizeCell(matches.find(item => item.div2)?.div2 || '')
    };
  });
}

function buildExportRows(state) {
  return [
    ['profile url', 'heading', 'title', 'description'],
    ...buildSavedRows(state).map(row => [row.profileUrl, row.heading, row.title, row.description])
  ];
}

function exportRowsToText(rows, domain = '') {
  const csv = rows.map(row => row.map(value => sanitizeCell(value)).join(',')).join('\n');
  const cleanHost = cleanDomain(domain);
  return cleanHost ? `Company: ${cleanHost}\n\n${csv}` : csv;
}

function deriveCurrentTask(state) {
  const queries = Array.isArray(state.queries) ? state.queries : [];
  const totalQueries = queries.length;
  const nextIdx = state.nextQueryIndex || 0;
  const savedCount = (state.profileLinks || []).length;
  const noun = savedCount === 1 ? 'profile' : 'profiles';

  if (state.phase === 'paused') {
    return `Paused — ${savedCount} unique ${noun} saved`;
  }
  if (state.phase === 'waiting-verification') {
    const activeQuery = queries[Math.max(0, nextIdx - 1)] || '';
    const pausedTabs = (state.pendingNextSearchTabs || []).length;
    if (pausedTabs > 0) {
      return `Verification needed — ${pausedTabs} other ${pausedTabs === 1 ? 'tab' : 'tabs'} paused until CAPTCHA is solved`;
    }
    return activeQuery
      ? `Verification needed for "${activeQuery}" — complete check in the Google search tab`
      : 'Waiting for Google verification in the search tab';
  }
  if (state.phase === 'searching') {
    if (state.waitingNextDelay && nextIdx < totalQueries) {
      return `Preparing search ${nextIdx + 1} of ${totalQueries}: "${queries[nextIdx]}"`;
    }
    if (nextIdx > 0 && nextIdx <= totalQueries) {
      const currentQuery = queries[nextIdx - 1];
      return `Searching ${nextIdx} of ${totalQueries} in Google tab: "${currentQuery}"`;
    }
    if (totalQueries > 0) {
      return `Opening Google search 1 of ${totalQueries}: "${queries[0]}"`;
    }
    return 'Searching Google…';
  }
  if (state.phase === 'opening-profiles') {
    const idx = Math.min((state.profileIndex || 0) + 1, Math.max(savedCount, 1));
    return `Opening LinkedIn profile ${idx} of ${savedCount}`;
  }
  if (state.phase === 'complete') {
    return `Complete — ${savedCount} unique ${noun} saved`;
  }
  if (state.phase === 'stopped') {
    return `Stopped — ${savedCount} unique ${noun} saved`;
  }
  if (state.phase === 'error') {
    return 'Search stopped because of an error';
  }
  return 'Ready to search';
}

async function getRunState(runId = null) {
  const result = await chrome.storage.local.get({
    [RUN_STATE_KEY]: { running: false, phase: 'idle', logs: [], profileLinks: [], records: [], savedRows: [] },
    [RUN_HISTORY_KEY]: {}
  });
  const current = result[RUN_STATE_KEY];
  if (runId && current?.runId !== runId) {
    return result[RUN_HISTORY_KEY]?.[runId] || current;
  }
  return current;
}

async function setRunState(state, { preserveTask = false } = {}) {
  const next = preserveTask ? state : { ...state, currentTask: deriveCurrentTask(state) };
  const payload = { [RUN_STATE_KEY]: next };
  if (next.runId) {
    const existing = await chrome.storage.local.get({ [RUN_HISTORY_KEY]: {} });
    const history = { ...(existing[RUN_HISTORY_KEY] || {}), [next.runId]: next };
    const entries = Object.entries(history).sort((a, b) => (b[1]?.startedAt || 0) - (a[1]?.startedAt || 0)).slice(0, MAX_HISTORY_RUNS);
    payload[RUN_HISTORY_KEY] = Object.fromEntries(entries);
  }
  await chrome.storage.local.set(payload);
  return next;
}

async function updateRunById(runId, updater, options = {}) {
  const current = await getRunState();
  if (!runId || current.runId === runId) {
    return setRunState(updater(current), options);
  }
  const stored = await chrome.storage.local.get({ [RUN_HISTORY_KEY]: {} });
  const history = { ...(stored[RUN_HISTORY_KEY] || {}) };
  if (!history[runId]) return current;
  const updated = options.preserveTask
    ? updater(history[runId])
    : { ...updater(history[runId]), currentTask: deriveCurrentTask(updater(history[runId])) };
  history[runId] = updated;
  await chrome.storage.local.set({ [RUN_HISTORY_KEY]: history });
  return updated;
}

async function findNormalWindowId(preferredWindowId) {
  if (!chrome.windows) return null;
  if (Number.isInteger(preferredWindowId) && typeof chrome.windows.get === 'function') {
    try {
      const win = await chrome.windows.get(preferredWindowId);
      if (win?.id && win.type === 'normal') return win.id;
    } catch {
      // Fall through to finding another normal window.
    }
  }
  if (typeof chrome.windows.getLastFocused === 'function') {
    try {
      const last = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
      if (last?.id) return last.id;
    } catch {
      // Fall through.
    }
  }
  if (typeof chrome.windows.getAll === 'function') {
    try {
      const all = await chrome.windows.getAll({ windowTypes: ['normal'] });
      if (all?.[0]?.id) return all[0].id;
    } catch {
      // Ignore.
    }
  }
  return null;
}

async function createBrowserTab(state, options) {
  const createOptions = { ...options };
  if (chrome.windows && !Number.isInteger(createOptions.windowId)) {
    const windowId = await findNormalWindowId(state?.sourceWindowId);
    if (Number.isInteger(windowId)) createOptions.windowId = windowId;
  }
  try {
    return await chrome.tabs.create(createOptions);
  } catch (error) {
    if ('windowId' in createOptions || 'index' in createOptions) {
      delete createOptions.windowId;
      delete createOptions.index;
      return chrome.tabs.create(createOptions);
    }
    throw error;
  }
}

function validateLocalCallbackUrl(rawValue) {
  const value = String(rawValue || '').trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:') return null;
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

async function notifyOrchestrator(state, eventType, extra = {}) {
  const callbackOrigin = validateLocalCallbackUrl(state?.orchestrator?.callbackUrl);
  if (!callbackOrigin || typeof fetch !== 'function') return false;
  const savedRows = Array.isArray(state.savedRows) && state.savedRows.length
    ? state.savedRows
    : buildSavedRows(state);
  const payload = {
    event: eventType,
    jobId: state.orchestrator.jobId,
    token: state.orchestrator.token,
    runId: state.runId || null,
    domain: state.domain || '',
    phase: state.phase || 'idle',
    queries: state.queries || [],
    queriesCompleted: state.queriesCompleted || 0,
    totalProfilesFound: state.totalProfilesFound || 0,
    savedRows,
    csv: exportRowsToText(buildExportRows(state), state.domain),
    logs: state.logs || [],
    ...extra
  };
  try {
    await fetch(`${callbackOrigin}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return true;
  } catch {
    return false;
  }
}

async function createBackgroundSearchWindow(url, { minimized = true, focused = false } = {}) {
  if (!chrome.windows?.create) return null;
  let win = null;
  if (minimized) {
    try {
      win = await chrome.windows.create({ url, type: 'normal', state: 'minimized' });
    } catch {
      win = await chrome.windows.create({ url, type: 'normal', focused: false });
    }
  } else {
    win = await chrome.windows.create({ url, type: 'normal', focused: Boolean(focused) });
  }
  let tab = win?.tabs?.[0] || null;
  if (!tab && Number.isInteger(win?.id) && typeof chrome.tabs?.query === 'function') {
    const tabs = await chrome.tabs.query({ windowId: win.id }).catch(() => []);
    tab = tabs?.[0] || null;
  }
  return { windowId: win?.id ?? tab?.windowId ?? null, tab };
}

async function focusSearchTabForVerification(state, tabId) {
  let windowId = Number.isInteger(state?.searchWindowId) ? state.searchWindowId : null;
  if (Number.isInteger(tabId) && typeof chrome.tabs?.update === 'function') {
    try {
      const updatedTab = await chrome.tabs.update(tabId, { active: true });
      if (Number.isInteger(updatedTab?.windowId)) windowId = updatedTab.windowId;
    } catch {
      // Ignore if tab no longer exists.
    }
  }
  if (!Number.isInteger(windowId) && Number.isInteger(tabId) && typeof chrome.tabs?.get === 'function') {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (Number.isInteger(tab?.windowId)) windowId = tab.windowId;
    } catch {
      // Ignore.
    }
  }
  if (Number.isInteger(windowId) && typeof chrome.windows?.update === 'function') {
    try {
      await chrome.windows.update(windowId, { state: 'normal', focused: true });
    } catch {
      await chrome.windows.update(windowId, { focused: true }).catch(() => undefined);
    }
  }
}

async function createSearchTabNextToSource(state, url, { active = true } = {}) {
  let windowId = Number.isInteger(state?.sourceWindowId) ? state.sourceWindowId : null;
  let index = null;
  if (Number.isInteger(state?.sourceTabId) && typeof chrome.tabs?.get === 'function') {
    try {
      const sourceTab = await chrome.tabs.get(state.sourceTabId);
      if (Number.isInteger(sourceTab?.windowId)) windowId = sourceTab.windowId;
      if (Number.isInteger(sourceTab?.index)) index = sourceTab.index + 1;
    } catch {
      // Source tab may have been closed; fall back to normal window.
    }
  }
  const createOptions = { url, active };
  if (Number.isInteger(windowId)) createOptions.windowId = windowId;
  if (Number.isInteger(index)) createOptions.index = index;
  const tab = await createBrowserTab(state, createOptions);
  if (active && chrome.windows?.update && Number.isInteger(tab?.windowId)) {
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
  }
  return tab;
}

async function openTabAndFocus(state, url) {
  const tab = await createBrowserTab(state, { url, active: true });
  if (chrome.windows?.update && Number.isInteger(tab?.windowId)) {
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
  }
  return tab;
}

async function openMonitorWindow(state, { focus = true, forceNew = false } = {}) {
  if (!chrome.windows?.create || typeof chrome.runtime?.getURL !== 'function') return null;
  const baseMonitorUrl = chrome.runtime.getURL(MONITOR_PAGE);
  const monitorUrl = state?.runId
    ? `${baseMonitorUrl}?runId=${encodeURIComponent(state.runId)}`
    : baseMonitorUrl;

  if (!forceNew && Number.isInteger(state?.monitorWindowId) && typeof chrome.windows.get === 'function') {
    try {
      const existing = await chrome.windows.get(state.monitorWindowId, { populate: true });
      const matchesMonitor = !existing?.tabs?.length || existing.tabs.some(tab => String(tab.url || '').startsWith(baseMonitorUrl));
      if (existing?.id && matchesMonitor) {
        if (typeof chrome.windows.update === 'function') {
          await chrome.windows.update(existing.id, { focused: focus }).catch(() => undefined);
        }
        return existing.id;
      }
    } catch {
      // Window no longer exists; create a fresh one below.
    }
  }

  const createOptions = {
    url: monitorUrl,
    type: 'popup',
    width: 1120,
    height: 820,
    focused: focus
  };

  if (Number.isInteger(state?.sourceWindowId) && typeof chrome.windows.get === 'function') {
    try {
      const sourceWin = await chrome.windows.get(state.sourceWindowId);
      if (Number.isInteger(sourceWin?.left) && Number.isInteger(sourceWin?.top) && Number.isInteger(sourceWin?.width)) {
        createOptions.left = Math.max(sourceWin.left + 16, sourceWin.left + sourceWin.width - createOptions.width - 24);
        createOptions.top = sourceWin.top + 48;
      }
    } catch {
      // Use default placement.
    }
  }

  try {
    const win = await chrome.windows.create(createOptions);
    return win?.id ?? null;
  } catch {
    delete createOptions.left;
    delete createOptions.top;
    const win = await chrome.windows.create(createOptions);
    return win?.id ?? null;
  }
}

async function openSettingsWindow() {
  if (!chrome.windows?.create || typeof chrome.runtime?.getURL !== 'function') return null;
  const settingsUrl = chrome.runtime.getURL(SETTINGS_PAGE);
  const { settingsWindowId } = await chrome.storage.local.get({ settingsWindowId: null });
  if (Number.isInteger(settingsWindowId) && typeof chrome.windows.get === 'function') {
    try {
      const existing = await chrome.windows.get(settingsWindowId, { populate: true });
      const matches = !existing?.tabs?.length || existing.tabs.some(tab => String(tab.url || '').startsWith(settingsUrl));
      if (existing?.id && matches) {
        await chrome.windows.update?.(existing.id, { focused: true }).catch(() => undefined);
        return existing.id;
      }
    } catch {
      // Window closed; recreate below.
    }
  }
  const win = await chrome.windows.create({
    url: settingsUrl,
    type: 'popup',
    width: 480,
    height: 680,
    focused: true
  });
  return win?.id ?? null;
}

async function finishRun(phase = 'complete', logMessage = '') {
  await chrome.alarms.clear(NEXT_PROFILE_ALARM);
  const state = await getRunState();
  const prevSearchTabs = [...new Set([...(state.searchTabIds || []), ...(state.searchTabId != null ? [state.searchTabId] : [])])];
  const prevSearchWindowId = state.searchWindowId;
  const count = (state.profileLinks || []).length;
  const noun = count === 1 ? 'profile' : 'profiles';
  const defaultMsg = phase === 'complete'
    ? `Run complete — ${count} unique ${noun} saved`
    : phase === 'stopped'
      ? `Search stopped (${count} unique ${noun} saved)`
      : 'Search stopped because of an error';
  const level = phase === 'complete' ? 'success' : phase === 'stopped' ? 'warning' : 'error';
  const nextState = {
    ...state,
    running: false,
    paused: false,
    pausedFromPhase: null,
    resumeAction: null,
    phase,
    waitingNextDelay: false,
    searchTabId: null,
    searchTabIds: [],
    searchWindowId: null,
    verificationTabs: [],
    pendingNextSearchTabs: [],
    finishedAt: Date.now(),
    logs: appendLog(state.logs, level, logMessage || defaultMsg)
  };
  await setRunState(nextState);
  for (const tabId of prevSearchTabs) {
    await chrome.tabs.remove(tabId).catch(() => undefined);
  }
  if (Number.isInteger(prevSearchWindowId) && typeof chrome.windows?.remove === 'function') {
    await chrome.windows.remove(prevSearchWindowId).catch(() => undefined);
  }
  await notifyOrchestrator(nextState, 'finished', { phase });
  return nextState;
}

function buildSearchQueryText(domain, query, linkedIn = false, rawQueries = false) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return '';
  const suffix = linkedIn && !/\blinkedin\b/i.test(cleanQuery) ? ' linkedin' : '';
  if (rawQueries) {
    return `${cleanQuery}${suffix}`;
  }
  const cleanHost = cleanDomain(domain);
  if (!cleanHost) return '';
  return `${cleanHost} ${cleanQuery}${suffix}`;
}

async function launchNextSearch(preferredTabId = null) {
  const state = await getRunState();
  if (!state.running || state.paused || (state.verificationTabs || []).length > 0 || state.nextQueryIndex >= state.queries.length) return;
  const queryIndex = state.nextQueryIndex;
  const queryText = state.queries[queryIndex];
  const fullQueryText = buildSearchQueryText(state.domain, queryText, state.linkedIn, state.rawQueries);
  const url = `${buildSearchUrl(state.domain, queryText, state.linkedIn, state.rawQueries)}#dmf-run=${encodeURIComponent(state.runId)}&dmf-query=${queryIndex}`;

  const targetTabId = Number.isInteger(preferredTabId) ? preferredTabId : state.searchTabId;
  if (Number.isInteger(targetTabId)) {
    const tabId = targetTabId;
    const nextSearchTabIds = [...new Set([...(state.searchTabIds || []), tabId])];
    const nextSearchTabQueries = { ...(state.searchTabQueries || {}), [tabId]: queryIndex };
    const nextPendingTabs = (state.pendingNextSearchTabs || []).filter(id => id !== tabId);
    await setRunState({
      ...state,
      waitingNextDelay: false,
      nextQueryIndex: queryIndex + 1,
      searchTabId: state.searchTabId ?? tabId,
      searchTabIds: nextSearchTabIds,
      searchTabQueries: nextSearchTabQueries,
      pendingNextSearchTabs: nextPendingTabs,
      logs: appendLog(
        state.logs,
        'progress',
        `Searching ${queryIndex + 1}/${state.queries.length} in same Google window: "${queryText}"`,
        fullQueryText
      )
    });

    if (typeof chrome.tabs?.sendMessage === 'function') {
      try {
        const res = await chrome.tabs.sendMessage(tabId, {
          type: 'RUN_NEXT_GOOGLE_QUERY',
          runId: state.runId,
          queryIndex,
          queryText: fullQueryText,
          url
        });
        if (res?.ok) return;
      } catch {
        // Content script unavailable; fall back to tabs.update below.
      }
    }

    if (typeof chrome.tabs?.update === 'function') {
      try {
        await chrome.tabs.update(tabId, { url });
        return;
      } catch {
        // Search tab was closed; open a new tab below.
      }
    }
  }

  let tab = null;
  let searchWindowId = state.searchWindowId ?? null;
  if (state.backgroundMode) {
    const bgWin = await createBackgroundSearchWindow(url, {
      minimized: state.windowState === 'minimized',
      focused: state.windowState === 'focused'
    });
    tab = bgWin?.tab || null;
    searchWindowId = bgWin?.windowId ?? null;
  }
  if (!tab) {
    tab = await createSearchTabNextToSource(state, url, { active: !state.backgroundMode });
    if (state.backgroundMode && Number.isInteger(tab?.windowId)) {
      searchWindowId = tab.windowId;
    }
  }
  const latest = await getRunState();
  if (!latest.running) {
    if (tab?.id != null) await chrome.tabs.remove(tab.id).catch(() => undefined);
    return;
  }

  const nextTabIds = tab?.id != null
    ? [...new Set([...(latest.searchTabIds || []), tab.id])]
    : [...(latest.searchTabIds || [])];
  const nextTabQueries = tab?.id != null
    ? { ...(latest.searchTabQueries || {}), [tab.id]: queryIndex }
    : { ...(latest.searchTabQueries || {}) };

  await setRunState({
    ...latest,
    waitingNextDelay: false,
    nextQueryIndex: queryIndex + 1,
    searchTabId: latest.searchTabId ?? tab?.id ?? null,
    searchTabIds: nextTabIds,
    searchWindowId,
    searchTabQueries: nextTabQueries,
    logs: appendLog(
      latest.logs,
      'progress',
      `Opened Google search ${queryIndex + 1}/${latest.queries.length}: "${queryText}"`,
      fullQueryText
    )
  });
}

async function saveExportText(state) {
  const text = exportRowsToText(buildExportRows(state), state?.domain);
  await chrome.storage.local.set({ [EXPORT_TEXT_KEY]: text });
  return text;
}

async function saveAndCopyExport(state) {
  const text = await saveExportText(state);
  if (!state?.backgroundMode && state.sourceTabId != null && chrome.tabs.sendMessage) {
    await chrome.tabs.sendMessage(state.sourceTabId, { type: 'COPY_EXPORT_TEXT', text }).catch(() => undefined);
  }
  return text;
}

async function startProfileQueue(state) {
  await saveAndCopyExport(state);
  const count = state.profileLinks.length;
  const noun = count === 1 ? 'profile' : 'profiles';
  const searchedState = {
    ...state,
    waitingNextDelay: false,
    searchTabId: null,
    searchTabIds: [],
    logs: appendLog(state.logs, 'success', `All ${state.queries.length} searches complete — saved ${count} unique ${noun}`)
  };

  if (searchedState.openLinkedInProfiles === false || !searchedState.profileLinks.length) {
    await setRunState(searchedState);
    const msg = searchedState.profileLinks.length
      ? `All searches complete — ${count} unique ${noun} saved`
      : 'All searches complete — no LinkedIn profiles found';
    return finishRun('complete', msg);
  }
  const nextState = {
    ...searchedState,
    phase: 'opening-profiles',
    profileIndex: -1,
    currentProfileUrl: null,
    profileTabIds: []
  };
  await setRunState(nextState);
  await openNextProfile(nextState);
}

async function openNextProfile(state) {
  const nextIndex = state.profileIndex + 1;
  if (nextIndex >= state.profileLinks.length) return finishRun('complete');
  const profileUrl = state.profileLinks[nextIndex];
  const tab = await createBrowserTab(state, { url: profileUrl, active: false });
  const delayMs = randomDelayMs(15, 30);
  const hasMore = (state.profileTabIds || []).length + 1 < MAX_PROFILE_TABS && nextIndex + 1 < state.profileLinks.length;
  let logs = appendLog(
    state.logs,
    'progress',
    `Opening LinkedIn profile ${nextIndex + 1}/${state.profileLinks.length}`,
    profileUrl
  );
  if (hasMore) {
    logs = appendLog(logs, 'info', `Next profile queued in ${Math.round(delayMs / 1000)}s`);
  }
  const nextState = {
    ...state,
    profileIndex: nextIndex,
    currentProfileUrl: profileUrl,
    profileTabIds: [...(state.profileTabIds || []), tab.id],
    profileTabOpenedAt: { ...(state.profileTabOpenedAt || {}), [tab.id]: Date.now() },
    logs
  };
  await setRunState(nextState);
  if (hasMore) {
    await scheduleNextProfile(delayMs);
  }
  return nextState;
}

async function scheduleNextProfile(delayMs = randomDelayMs(15, 30)) {
  await chrome.alarms.clear(NEXT_PROFILE_ALARM);
  await chrome.alarms.create(NEXT_PROFILE_ALARM, { when: Date.now() + delayMs });
}

async function startRun(message, sender) {
  const domain = cleanDomain(message.domain);
  const savedSettings = await chrome.storage.local.get({
    linkedIn: false,
    openLinkedInProfiles: false,
    queries: ['decision makers'],
    settingsWindowId: null
  });
  const baseQueries = Array.isArray(message.queries) && message.queries.length ? message.queries : savedSettings.queries;
  const extraQueries = Array.isArray(message.extraQueries) ? message.extraQueries : [];
  const seenQueries = new Set();
  const queries = [...(Array.isArray(baseQueries) ? baseQueries : []), ...extraQueries]
    .map(value => String(value).trim())
    .filter(value => {
      if (!value) return false;
      const key = value.toLowerCase();
      if (seenQueries.has(key)) return false;
      seenQueries.add(key);
      return true;
    });
  await chrome.storage.local.set({ [EXPORT_TEXT_KEY]: '' });
  const linkedIn = typeof message.linkedIn === 'boolean'
    ? message.linkedIn
    : savedSettings.linkedIn === true;
  const rawQueries = Boolean(message.rawQueries);
  if (!domain || !queries.length || !buildSearchUrl(domain, queries[0], linkedIn, rawQueries)) {
    return { started: false, error: 'A valid domain and at least one query are required.' };
  }
  const current = await getRunState();
  if (current.running) {
    if (!message.backgroundMode) {
      await openMonitorWindow(current, { focus: true });
    }
    return { started: false, error: 'A search is already running.' };
  }

  const backgroundMode = Boolean(message.backgroundMode);
  const windowState = message.windowState === 'focused'
    ? 'focused'
    : (message.windowState === 'normal' ? 'normal' : 'minimized');
  const openMonitor = message.openMonitor !== undefined ? Boolean(message.openMonitor) : !backgroundMode;
  const orchestrator = message.orchestrator && validateLocalCallbackUrl(message.orchestrator.callbackUrl)
    ? {
      jobId: String(message.orchestrator.jobId || ''),
      token: String(message.orchestrator.token || ''),
      callbackUrl: validateLocalCallbackUrl(message.orchestrator.callbackUrl)
    }
    : null;

  const sourceWindowId = Number.isInteger(message.sourceWindowId)
    ? message.sourceWindowId
    : Number.isInteger(sender.tab?.windowId)
      ? sender.tab.windowId
      : await findNormalWindowId(null);

  const state = {
    running: true,
    paused: false,
    pausedFromPhase: null,
    resumeAction: null,
    runId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    phase: 'searching',
    backgroundMode,
    windowState,
    orchestrator,
    waitingNextDelay: false,
    domain,
    queries,
    rawQueries,
    linkedIn,
    openLinkedInProfiles: typeof message.openLinkedInProfiles === 'boolean'
      ? message.openLinkedInProfiles
      : (backgroundMode ? false : savedSettings.openLinkedInProfiles === true),
    records: [],
    savedRows: [],
    nextQueryIndex: 0,
    queriesCompleted: 0,
    searchTabId: null,
    searchTabIds: [],
    searchWindowId: null,
    searchTabQueries: {},
    verificationTabs: [],
    pendingNextSearchTabs: [],
    profileLinks: [],
    totalProfilesFound: 0,
    profileIndex: -1,
    profileTabIds: [],
    sourceTabId: message.sourceTabId || sender.tab?.id || null,
    sourceWindowId: Number.isInteger(sourceWindowId) ? sourceWindowId : null,
    monitorWindowId: null,
    settingsWindowId: current.settingsWindowId ?? savedSettings.settingsWindowId ?? null,
    startedAt: Date.now(),
    logs: appendLog(
      [],
      'info',
      `Started ${backgroundMode ? 'background ' : ''}search for ${domain}`,
      `${queries.length} ${queries.length === 1 ? 'query' : 'queries'}${linkedIn ? ' · +linkedin' : ''}`
    )
  };
  await chrome.alarms.clear(NEXT_PROFILE_ALARM);
  await setRunState(state);

  // Move focus to the Google search tab/window first (or launch in background), then optionally show the log window.
  await launchNextSearch();
  const latestState = await getRunState();
  let monitorWindowId = null;
  if (openMonitor) {
    monitorWindowId = await openMonitorWindow(latestState, { focus: true, forceNew: true });
    if (Number.isInteger(monitorWindowId)) {
      await setRunState({ ...latestState, monitorWindowId });
    }
  }
  await notifyOrchestrator(latestState, 'started');
  return { started: true, monitorWindowId, runId: latestState.runId };
}

async function advanceReadySearchTabs(readyTabIds) {
  for (const readyTabId of readyTabIds) {
    const latest = await getRunState();
    if (!latest.running || latest.paused || (latest.verificationTabs || []).length > 0) return;
    if (latest.nextQueryIndex < latest.queries.length) {
      await launchNextSearch(readyTabId);
    } else {
      const remainingIds = (latest.searchTabIds || []).filter(id => id !== readyTabId);
      const remainingPending = (latest.pendingNextSearchTabs || []).filter(id => id !== readyTabId);
      const nextSearchTabId = latest.searchTabId === readyTabId ? (remainingIds[0] ?? null) : latest.searchTabId;
      await setRunState({
        ...latest,
        searchTabId: nextSearchTabId,
        searchTabIds: remainingIds,
        pendingNextSearchTabs: remainingPending
      });
      await chrome.tabs.remove(readyTabId).catch(() => undefined);
    }
  }
  const finalState = await getRunState();
  const hasInFlightQueries = Object.keys(finalState.searchTabQueries || {}).length > 0;
  const hasVerification = (finalState.verificationTabs || []).length > 0;
  const hasPendingTabs = (finalState.pendingNextSearchTabs || []).length > 0;
  if (
    finalState.running &&
    !finalState.paused &&
    finalState.nextQueryIndex >= finalState.queries.length &&
    !hasInFlightQueries &&
    !hasVerification &&
    !hasPendingTabs
  ) {
    await startProfileQueue(finalState);
  }
}

async function acceptGoogleResults(message, sender) {
  const state = await getRunState();
  const tabId = sender.tab?.id;
  const isActiveTab = tabId != null && (state.searchTabId === tabId || (state.searchTabIds || []).includes(tabId));
  if (!state.running || !['searching', 'waiting-verification', 'paused'].includes(state.phase) || !isActiveTab) {
    return { accepted: false };
  }

  const queryIndex = state.searchTabQueries?.[tabId];
  const queryLabel = Number.isInteger(queryIndex) ? state.queries?.[queryIndex] : '';

  if (message.verificationRequired) {
    const verificationTabs = [...new Set([...(state.verificationTabs || []), tabId])];
    const logs = appendLog(
      state.logs,
      'warning',
      `Google verification needed${queryLabel ? ` for "${queryLabel}"` : ''}`,
      state.backgroundMode
        ? 'Focused the Chrome search window so you can complete verification.'
        : 'Show the search tab and complete verification to resume.'
    );
    const waitingState = await setRunState({
      ...state,
      phase: state.paused ? 'paused' : 'waiting-verification',
      pausedFromPhase: state.paused ? 'waiting-verification' : state.pausedFromPhase,
      verificationTabs,
      logs
    });
    if (state.backgroundMode) {
      await focusSearchTabForVerification(waitingState, tabId);
    }
    await notifyOrchestrator(waitingState, 'verification-required', {
      queryLabel,
      message: 'Google verification/CAPTCHA detected — Chrome window has been focused for completion.'
    });
    return { accepted: true, waitingForVerification: true };
  }

  if (!Number.isInteger(queryIndex)) {
    return { accepted: false };
  }

  const combined = new Map((state.profileLinks || []).map(link => [link.toLowerCase(), link]));
  const prevUniqueCount = combined.size;
  const links = Array.isArray(message.links) ? message.links : [];
  const records = (Array.isArray(message.records) ? message.records : []).map(item => ({
    ...item,
    link: sanitizeCell(item?.link),
    heading: sanitizeCell(item?.heading),
    div1: sanitizeCell(item?.div1),
    div2: sanitizeCell(item?.div2)
  }));
  for (const link of links) {
    const key = String(link).toLowerCase();
    if (!combined.has(key)) combined.set(key, link);
  }
  const nextProfileLinks = [...combined.values()];
  const newUniqueCount = nextProfileLinks.length - prevUniqueCount;
  const nextRecords = [...(state.records || []), ...records];

  const wasWaitingVerification = (state.verificationTabs || []).includes(tabId);
  const remainingVerificationTabs = (state.verificationTabs || []).filter(id => id !== tabId);
  const nextSearchTabIds = [...new Set([...(state.searchTabIds || []), tabId])];
  const nextTabQueries = { ...(state.searchTabQueries || {}) };
  delete nextTabQueries[tabId];

  const baseState = {
    ...state,
    phase: state.paused ? 'paused' : (remainingVerificationTabs.length ? 'waiting-verification' : 'searching'),
    queriesCompleted: state.queriesCompleted + 1,
    searchTabId: state.searchTabId ?? tabId,
    searchTabIds: nextSearchTabIds,
    verificationTabs: remainingVerificationTabs,
    profileLinks: nextProfileLinks,
    records: nextRecords,
    totalProfilesFound: (state.totalProfilesFound || 0) + links.length
  };
  const savedRows = buildSavedRows(baseState);
  const hasMoreQueries = baseState.nextQueryIndex < baseState.queries.length;

  let logs = appendLog(
    state.logs,
    newUniqueCount > 0 ? 'success' : 'info',
    `Collected ${queryLabel ? `"${queryLabel}"` : 'search'} (${newUniqueCount} new, ${nextProfileLinks.length} saved)`,
    `${links.length} profile links found in search`
  );

  if (state.paused) {
    const pausedState = {
      ...baseState,
      savedRows,
      waitingNextDelay: false,
      pausedFromPhase: remainingVerificationTabs.length ? 'waiting-verification' : 'searching',
      resumeAction: hasMoreQueries ? 'launch-next-search' : 'start-profile-queue',
      searchTabQueries: nextTabQueries,
      pendingNextSearchTabs: [...new Set([...(state.pendingNextSearchTabs || []), tabId])],
      logs
    };
    await setRunState(pausedState);
    await saveExportText(pausedState);
    if (!hasMoreQueries && !Object.keys(nextTabQueries).length && !remainingVerificationTabs.length) {
      await setRunState({ ...pausedState, searchTabId: null, searchTabIds: [], pendingNextSearchTabs: [] });
      await chrome.tabs.remove(tabId).catch(() => undefined);
    }
    return { accepted: true, profiles: nextProfileLinks.length };
  }

  if (remainingVerificationTabs.length > 0) {
    const pendingNextSearchTabs = [...new Set([...(state.pendingNextSearchTabs || []), tabId])];
    const waitingNextState = {
      ...baseState,
      savedRows,
      waitingNextDelay: false,
      searchTabQueries: nextTabQueries,
      pendingNextSearchTabs,
      logs: appendLog(
        logs,
        'info',
        'Paused next search on tab while waiting for Google verification',
        'Extracted current page; will continue automatically once CAPTCHA is solved.'
      )
    };
    await setRunState(waitingNextState);
    await saveExportText(waitingNextState);
    await notifyOrchestrator(waitingNextState, 'progress', {
      queryLabel,
      newUniqueCount,
      totalSaved: nextProfileLinks.length
    });
    return { accepted: true, profiles: nextProfileLinks.length, pausedForVerification: true };
  }

  const pausedTabs = (state.pendingNextSearchTabs || []).filter(
    id => id !== tabId && nextSearchTabIds.includes(id) && !(id in nextTabQueries)
  );
  const hasOtherActiveQueries = Object.keys(nextTabQueries).length > 0;

  if (hasMoreQueries || pausedTabs.length > 0 || hasOtherActiveQueries) {
    const nextState = {
      ...baseState,
      savedRows,
      waitingNextDelay: false,
      searchTabQueries: nextTabQueries,
      pendingNextSearchTabs: [],
      logs: pausedTabs.length > 0
        ? appendLog(
          logs,
          'info',
          `Verification solved — resuming ${pausedTabs.length} paused ${pausedTabs.length === 1 ? 'tab' : 'tabs'}`
        )
        : logs
    };
    await setRunState(nextState);
    await saveExportText(nextState);
    if (state.backgroundMode && wasWaitingVerification && state.windowState === 'minimized' && Number.isInteger(state.searchWindowId) && typeof chrome.windows?.update === 'function') {
      await chrome.windows.update(state.searchWindowId, { state: 'minimized' }).catch(() => undefined);
    }
    await notifyOrchestrator(nextState, 'progress', {
      queryLabel,
      newUniqueCount,
      totalSaved: nextProfileLinks.length
    });
    await advanceReadySearchTabs([...pausedTabs, tabId]);

    return { accepted: true, profiles: nextProfileLinks.length };
  }

  const doneState = {
    ...baseState,
    savedRows,
    waitingNextDelay: false,
    searchTabId: null,
    searchTabIds: [],
    searchTabQueries: {},
    pendingNextSearchTabs: [],
    logs
  };
  await setRunState(doneState);
  await saveExportText(doneState);
  await chrome.tabs.remove(tabId).catch(() => undefined);
  await startProfileQueue(doneState);
  return { accepted: true, profiles: nextProfileLinks.length };
}

async function pauseRun() {
  const state = await getRunState();
  if (!state.running || state.paused || state.phase === 'paused') {
    return { paused: Boolean(state.paused), state };
  }
  const resumeAction = state.waitingNextDelay ? 'launch-next-search' : state.resumeAction || null;
  await chrome.alarms.clear(NEXT_PROFILE_ALARM);
  const nextState = await setRunState({
    ...state,
    paused: true,
    pausedFromPhase: state.phase,
    resumeAction,
    waitingNextDelay: false,
    phase: 'paused',
    logs: appendLog(state.logs, 'warning', 'Search paused')
  });
  return { paused: true, state: nextState };
}

async function resumeRun() {
  const state = await getRunState();
  if (!state.running || (!state.paused && state.phase !== 'paused')) {
    return { resumed: false, state };
  }
  const targetPhase = state.pausedFromPhase || 'searching';
  const resumeAction = state.resumeAction || null;
  const resumedState = await setRunState({
    ...state,
    paused: false,
    pausedFromPhase: null,
    resumeAction: null,
    phase: targetPhase,
    logs: appendLog(state.logs, 'info', 'Search resumed')
  });

  if (resumeAction === 'launch-next-search') {
    await launchNextSearch();
  } else if (resumeAction === 'start-profile-queue') {
    await startProfileQueue(resumedState);
  } else if (targetPhase === 'searching') {
    const activeTabId = resumedState.searchTabId ?? resumedState.searchTabIds?.[0] ?? null;
    if (Number.isInteger(activeTabId) && typeof chrome.tabs?.sendMessage === 'function') {
      let nudged = false;
      try {
        const res = await chrome.tabs.sendMessage(activeTabId, { type: 'RESUME_GOOGLE_SEARCH', state: resumedState });
        nudged = Boolean(res?.ok);
      } catch {
        nudged = false;
      }
      if (!nudged) {
        if ((resumedState.queriesCompleted || 0) < (resumedState.nextQueryIndex || 0)) {
          const retryIndex = Math.max(0, (resumedState.nextQueryIndex || 1) - 1);
          const retryQuery = resumedState.queries[retryIndex];
          const retryUrl = `${buildSearchUrl(resumedState.domain, retryQuery, resumedState.linkedIn, resumedState.rawQueries)}#dmf-run=${encodeURIComponent(resumedState.runId)}&dmf-query=${retryIndex}`;
          try {
            const currentTab = await chrome.tabs.get?.(activeTabId);
            if (currentTab?.url === retryUrl && typeof chrome.tabs.reload === 'function') {
              await chrome.tabs.reload(activeTabId);
            } else if (typeof chrome.tabs?.update === 'function') {
              await chrome.tabs.update(activeTabId, { url: retryUrl });
            }
          } catch {
            const tab = await createSearchTabNextToSource(resumedState, retryUrl, { active: true });
            if (tab?.id != null) {
              await setRunState({ ...resumedState, searchTabId: tab.id, searchTabIds: [tab.id], searchTabQueries: { [tab.id]: retryIndex } });
            }
          }
        } else if ((resumedState.nextQueryIndex || 0) < (resumedState.queries || []).length) {
          await launchNextSearch();
        } else {
          await startProfileQueue(resumedState);
        }
      }
    } else if ((resumedState.nextQueryIndex || 0) < (resumedState.queries || []).length) {
      await launchNextSearch();
    } else {
      await startProfileQueue(resumedState);
    }
  } else if (targetPhase === 'opening-profiles') {
    if ((resumedState.profileTabIds || []).length < MAX_PROFILE_TABS) {
      if (resumedState.profileIndex + 1 < (resumedState.profileLinks || []).length) {
        await openNextProfile(resumedState);
      } else {
        await finishRun('complete');
      }
    }
  }
  return { resumed: true, state: await getRunState() };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'GET_SEARCH_PAGE_CONTEXT') {
    enqueueStateOperation(async () => {
      const state = await getRunState();
      const tabId = sender.tab?.id;
      const pageUrl = new URL(message.url || 'https://invalid.example');
      const marker = new URLSearchParams(pageUrl.hash.slice(1));
      const queryIndex = state.searchTabQueries?.[tabId];
      const expectedUrl = Number.isInteger(queryIndex) ? new URL(buildSearchUrl(state.domain, state.queries[queryIndex], state.linkedIn, state.rawQueries)) : null;
      const isTrackedTab = tabId != null && (state.searchTabId === tabId || (state.searchTabIds || []).includes(tabId));
      const isGoogleHost = /(^|\.)google\./i.test(pageUrl.hostname);
      const exactMarkerMatch = Boolean(state.runId) &&
        marker.get('dmf-run') === state.runId &&
        marker.get('dmf-query') === String(queryIndex) &&
        isGoogleHost &&
        expectedUrl?.pathname === pageUrl.pathname &&
        expectedUrl?.searchParams.get('q') === pageUrl.searchParams.get('q');
      const searchBarOrVerificationMatch = isTrackedTab && Number.isInteger(queryIndex) && isGoogleHost && (
        pageUrl.pathname.startsWith('/sorry/') ||
        (expectedUrl?.pathname === pageUrl.pathname &&
          expectedUrl?.searchParams.get('q') === pageUrl.searchParams.get('q'))
      );
      const activeSearch = Boolean(
        state.running === true &&
        ['searching', 'waiting-verification', 'paused'].includes(state.phase) &&
        isTrackedTab &&
        (exactMarkerMatch || searchBarOrVerificationMatch)
      );
      return { state, tabId, activeSearch };
    }).then(sendResponse).catch(() => sendResponse({ activeSearch: false }));
    return true;
  }
  if (message?.type === 'FORCE_NEXT_PROFILE') {
    enqueueStateOperation(async () => {
      const state = await getRunState();
      if (!state.running || state.phase !== 'opening-profiles' || (state.profileTabIds || []).length >= MAX_PROFILE_TABS) return { opened: false };
      await chrome.alarms.clear(NEXT_PROFILE_ALARM);
      const logged = { ...state, logs: appendLog(state.logs, 'info', 'Opening next profile early') };
      await openNextProfile(logged);
      return { opened: true };
    }).then(sendResponse);
    return true;
  }
  if (message?.type === 'START_ORCHESTRATED_RUN') {
    enqueueStateOperation(() => startOrchestratedJob(message.job, sender))
      .then(sendResponse)
      .catch(error => sendResponse({ started: false, error: String(error) }));
    return true;
  }
  if (message?.type === 'START_SEARCH_RUN') {
    enqueueStateOperation(() => startRun(message, sender)).then(sendResponse).catch(error => sendResponse({ started: false, error: String(error) }));
    return true;
  }
  if (message?.type === 'GOOGLE_RESULTS_READY') {
    enqueueStateOperation(() => acceptGoogleResults(message, sender)).then(sendResponse).catch(error => sendResponse({ accepted: false, error: String(error) }));
    return true;
  }
  if (message?.type === 'STOP_SEARCH_RUN') {
    enqueueStateOperation(() => finishRun('stopped')).then(state => sendResponse({ stopped: true, state }));
    return true;
  }
  if (message?.type === 'PAUSE_SEARCH_RUN') {
    enqueueStateOperation(() => pauseRun()).then(sendResponse).catch(error => sendResponse({ paused: false, error: String(error) }));
    return true;
  }
  if (message?.type === 'RESUME_SEARCH_RUN') {
    enqueueStateOperation(() => resumeRun()).then(sendResponse).catch(error => sendResponse({ resumed: false, error: String(error) }));
    return true;
  }
  if (message?.type === 'GET_RUN_STATE') {
    getRunState(message.runId || null).then(sendResponse);
    return true;
  }
  if (message?.type === 'OPEN_MONITOR_WINDOW') {
    enqueueStateOperation(async () => {
      const state = await getRunState(message.runId || null);
      const monitorWindowId = await openMonitorWindow(state, { focus: true, forceNew: Boolean(message.forceNew) });
      if (Number.isInteger(monitorWindowId) && monitorWindowId !== state.monitorWindowId) {
        await updateRunById(state.runId, s => ({ ...s, monitorWindowId }), { preserveTask: true });
      }
      return { opened: Boolean(monitorWindowId), windowId: monitorWindowId };
    }).then(sendResponse).catch(error => sendResponse({ opened: false, error: String(error) }));
    return true;
  }
  if (message?.type === 'OPEN_SETTINGS_WINDOW') {
    enqueueStateOperation(async () => {
      const settingsWindowId = await openSettingsWindow();
      if (Number.isInteger(settingsWindowId)) {
        await chrome.storage.local.set({ settingsWindowId });
      }
      return { opened: Boolean(settingsWindowId), windowId: settingsWindowId };
    }).then(sendResponse).catch(error => sendResponse({ opened: false, error: String(error) }));
    return true;
  }
  if (message?.type === 'FOCUS_SEARCH_TAB') {
    enqueueStateOperation(async () => {
      const state = await getRunState();
      const targetTabId = state.verificationTabs?.[0] ?? state.searchTabId ?? state.searchTabIds?.[0] ?? null;
      if (!Number.isInteger(targetTabId)) return { focused: false };
      const tab = await chrome.tabs.update(targetTabId, { active: true });
      if (Number.isInteger(tab?.windowId) && chrome.windows?.update) {
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
      }
      return { focused: true, tabId: targetTabId };
    }).then(sendResponse).catch(error => sendResponse({ focused: false, error: String(error) }));
    return true;
  }
  if (message?.type === 'GET_AI_CONFIG') {
    readAiConfig().then(sendResponse).catch(error => sendResponse({ ok: false, error: String(error) }));
    return true;
  }
  if (message?.type === 'OPEN_BROWSER_URL') {
    enqueueStateOperation(async () => {
      const targetUrl = String(message.url || '');
      const parsed = new URL(targetUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { opened: false, error: 'Unsupported URL protocol.' };
      }
      const state = await getRunState();
      const tab = await openTabAndFocus(state, parsed.toString());
      return { opened: true, tabId: tab?.id };
    }).then(sendResponse).catch(error => sendResponse({ opened: false, error: String(error) }));
    return true;
  }
  if (message?.type === 'OPEN_AI_ANALYSIS') {
    enqueueStateOperation(async () => {
      const aiConfig = await readAiConfig();
      const targetRunId = message.runId || null;
      const state = await getRunState(targetRunId);
      if (!aiConfig.ok) {
        await updateRunById(state.runId, s => ({
          ...s,
          logs: appendLog(s.logs, 'warning', 'AI Chat URL is not configured', aiConfig.error)
        }), { preserveTask: true });
        return { opened: false, error: aiConfig.error };
      }
      const dataText = typeof message.dataText === 'string' && message.dataText
        ? message.dataText
        : exportRowsToText(buildExportRows(state), state?.domain);
      const tab = await createBrowserTab(state, { url: aiConfig.url, active: true });
      if (tab?.id != null) {
        await chrome.storage.local.set({
          [PENDING_AI_KEY]: {
            tabId: tab.id,
            targetOrigin: new URL(aiConfig.url).origin,
            skillName: aiConfig.skillName,
            dataText,
            runId: state.runId || null,
            createdAt: Date.now()
          }
        });
      }
      if (chrome.windows?.update && Number.isInteger(tab?.windowId)) {
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
      }
      const skillDetail = aiConfig.skillName ? `Typing "${aiConfig.skillName}" and pasting data` : 'Pasting data into chat';
      await updateRunById(state.runId, s => ({
        ...s,
        logs: appendLog(s.logs, 'success', 'Opened AI chat URL for analysis', `${aiConfig.url} · ${skillDetail}`)
      }), { preserveTask: true });
      return { opened: true, url: aiConfig.url, skillName: aiConfig.skillName, tabId: tab?.id };
    }).then(sendResponse).catch(error => sendResponse({ opened: false, error: String(error) }));
    return true;
  }
  if (message?.type === 'GET_AI_ANALYSIS_CONTEXT') {
    enqueueStateOperation(async () => {
      const tabId = sender.tab?.id;
      const stored = await chrome.storage.local.get({ [PENDING_AI_KEY]: null });
      const pending = stored[PENDING_AI_KEY];
      if (!pending || pending.tabId !== tabId) return { active: false };
      if (Date.now() - (pending.createdAt || 0) > 180000) {
        await chrome.storage.local.remove?.(PENDING_AI_KEY).catch?.(() => undefined);
        await chrome.storage.local.set({ [PENDING_AI_KEY]: null });
        return { active: false };
      }
      return {
        active: true,
        runId: pending.runId,
        skillName: pending.skillName || '',
        dataText: pending.dataText || ''
      };
    }).then(sendResponse).catch(() => sendResponse({ active: false }));
    return true;
  }
  if (message?.type === 'AI_ANALYSIS_STATUS') {
    enqueueStateOperation(async () => {
      const tabId = sender.tab?.id;
      const stored = await chrome.storage.local.get({ [PENDING_AI_KEY]: null });
      const pending = stored[PENDING_AI_KEY];
      if (pending?.tabId === tabId && (message.done || message.failed)) {
        await chrome.storage.local.set({ [PENDING_AI_KEY]: null });
      }
      const runId = message.runId || pending?.runId;
      if (runId && message.message) {
        await updateRunById(runId, s => ({
          ...s,
          logs: appendLog(s.logs, message.level || 'info', message.message, message.detail || '')
        }), { preserveTask: true });
      }
      return { ok: true };
    }).then(sendResponse).catch(() => sendResponse({ ok: false }));
    return true;
  }
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === BRIDGE_POLL_ALARM) {
    runBridgePollBurst();
    return;
  }
  if (alarm.name !== NEXT_PROFILE_ALARM) return;
  enqueueStateOperation(async () => {
    const state = await getRunState();
    if (!state.running || state.phase !== 'opening-profiles') return;

    if ((state.profileTabIds || []).length >= MAX_PROFILE_TABS) return;
    await openNextProfile(state);
  }).catch(() => enqueueStateOperation(() => finishRun('error')));
});

chrome.tabs.onRemoved.addListener(tabId => {
  enqueueStateOperation(async () => {
    const storedPending = await chrome.storage.local.get({ [PENDING_AI_KEY]: null });
    if (storedPending[PENDING_AI_KEY]?.tabId === tabId) {
      await chrome.storage.local.set({ [PENDING_AI_KEY]: null });
    }

    const state = await getRunState();
    if (!state.running) return;
    if (state.searchTabIds?.includes(tabId) || state.searchTabId === tabId) {
      const remaining = (state.searchTabIds || []).filter(id => id !== tabId);
      const verificationTabs = (state.verificationTabs || []).filter(id => id !== tabId);
      const pendingNextSearchTabs = (state.pendingNextSearchTabs || []).filter(id => id !== tabId);
      const queryIndex = state.searchTabQueries?.[tabId];
      const queryLabel = Number.isInteger(queryIndex) ? state.queries?.[queryIndex] : '';
      const nextTabQueries = { ...(state.searchTabQueries || {}) };
      delete nextTabQueries[tabId];
      const nextState = {
        ...state,
        searchTabId: state.searchTabId === tabId ? (remaining[0] ?? null) : state.searchTabId,
        searchTabIds: remaining,
        searchTabQueries: nextTabQueries,
        queriesCompleted: Number.isInteger(queryIndex) ? state.queriesCompleted + 1 : state.queriesCompleted,
        verificationTabs,
        pendingNextSearchTabs: verificationTabs.length ? pendingNextSearchTabs : [],
        phase: state.paused ? 'paused' : (verificationTabs.length ? 'waiting-verification' : 'searching'),
        logs: appendLog(
          state.logs,
          'warning',
          `Search tab closed manually${queryLabel ? ` ("${queryLabel}")` : ''}`
        )
      };
      await setRunState(nextState);
      if (nextState.paused || verificationTabs.length > 0) return;
      if (pendingNextSearchTabs.length > 0) {
        await advanceReadySearchTabs(pendingNextSearchTabs);
      } else if (nextState.nextQueryIndex < nextState.queries.length && !remaining.length && !nextState.waitingNextDelay) {
        await launchNextSearch();
      } else if (nextState.nextQueryIndex >= nextState.queries.length && !remaining.length && !Object.keys(nextTabQueries).length) {
        await startProfileQueue(nextState);
      }
    } else if ((state.phase === 'opening-profiles' || (state.phase === 'paused' && state.pausedFromPhase === 'opening-profiles')) && state.profileTabIds?.includes(tabId)) {
      const openedAt = state.profileTabOpenedAt?.[tabId] || Date.now();
      const profileTabIds = state.profileTabIds.filter(id => id !== tabId);
      const profileTabOpenedAt = { ...(state.profileTabOpenedAt || {}) };
      delete profileTabOpenedAt[tabId];
      const nextState = { ...state, profileTabIds, profileTabOpenedAt };
      await setRunState(nextState);
      if (state.phase === 'paused') return;
      if (nextState.profileIndex >= nextState.profileLinks.length - 1) {
        return finishRun('complete');
      }
      const remainingDelay = Math.max(0, randomDelayMs(15, 30) - (Date.now() - openedAt));
      if (remainingDelay === 0) await openNextProfile(nextState);
      else await scheduleNextProfile(remainingDelay);
    }
  }).catch(() => enqueueStateOperation(() => finishRun('error')));
});

if (chrome.windows?.onRemoved?.addListener) {
  chrome.windows.onRemoved.addListener(windowId => {
    enqueueStateOperation(async () => {
      const stored = await chrome.storage.local.get({ settingsWindowId: null });
      if (stored.settingsWindowId === windowId) {
        await chrome.storage.local.set({ settingsWindowId: null });
      }
      const state = await getRunState();
      if (state.monitorWindowId === windowId) {
        await setRunState({ ...state, monitorWindowId: null }, { preserveTask: true });
      }
    }).catch(() => undefined);
  });
}

async function startOrchestratedJob(job, sender = {}) {
  const safeJob = job || {};
  const callbackUrl = validateLocalCallbackUrl(safeJob.callbackUrl);
  if (!callbackUrl || !safeJob.jobId) {
    return { started: false, error: 'Invalid local orchestrator callback URL.' };
  }
  const triggerTabId = sender?.tab?.id ?? null;
  const result = await startRun({
    domain: safeJob.domain,
    queries: Array.isArray(safeJob.queries) ? safeJob.queries : undefined,
    extraQueries: Array.isArray(safeJob.extraQueries) ? safeJob.extraQueries : undefined,
    rawQueries: Boolean(safeJob.rawQueries),
    linkedIn: typeof safeJob.linkedIn === 'boolean' ? safeJob.linkedIn : undefined,
    openLinkedInProfiles: false,
    backgroundMode: true,
    windowState: safeJob.windowState === 'focused'
      ? 'focused'
      : (safeJob.windowState === 'normal' ? 'normal' : 'minimized'),
    openMonitor: Boolean(safeJob.openMonitor),
    orchestrator: {
      jobId: String(safeJob.jobId),
      token: String(safeJob.token || ''),
      callbackUrl
    }
  }, sender);
  if (Number.isInteger(triggerTabId)) {
    await chrome.tabs.remove(triggerTabId).catch(() => undefined);
  }
  if (!result?.started) {
    await notifyOrchestrator({
      orchestrator: { jobId: String(safeJob.jobId), token: String(safeJob.token || ''), callbackUrl },
      domain: cleanDomain(safeJob.domain),
      phase: 'error',
      savedRows: [],
      logs: []
    }, 'error', { error: result?.error || 'Could not start orchestrated search.' });
  }
  return result;
}

let bridgeBurstActive = false;

async function pollOrchestratorBridgeOnce(bridgeUrl = DEFAULT_BRIDGE_URL) {
  if (typeof fetch !== 'function') return false;
  const state = await getRunState();
  if (state.running) return false;
  let timer = null;
  try {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    if (controller) {
      timer = setTimeout(() => controller.abort(), 1500);
    }
    const res = await fetch(`${bridgeUrl}/next-job`, {
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {})
    });
    if (!res || !res.ok || res.status !== 200) return false;
    const data = await res.json().catch(() => null);
    if (data?.job?.jobId && data?.job?.domain && data?.job?.callbackUrl) {
      await enqueueStateOperation(() => startOrchestratedJob(data.job, {}));
      return true;
    }
  } catch {
    // Local orchestrator is not running; ignore silently.
  } finally {
    if (timer) clearTimeout(timer);
  }
  return false;
}

async function runBridgePollBurst() {
  const claimed = await pollOrchestratorBridgeOnce();
  if (claimed || typeof chrome.runtime?.id !== 'string' || bridgeBurstActive) return;
  bridgeBurstActive = true;
  try {
    for (let i = 0; i < 7; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 3000));
      const state = await getRunState();
      if (state.running) break;
      const gotJob = await pollOrchestratorBridgeOnce();
      if (gotJob) break;
    }
  } finally {
    bridgeBurstActive = false;
  }
}

function ensureBridgePollAlarm() {
  try {
    chrome.alarms?.create?.(BRIDGE_POLL_ALARM, { periodInMinutes: 0.5 });
  } catch {
    // Ignore if alarms API is unavailable.
  }
}

if (chrome.runtime?.onInstalled?.addListener) {
  chrome.runtime.onInstalled.addListener(() => {
    ensureBridgePollAlarm();
    runBridgePollBurst();
  });
}

if (chrome.runtime?.onStartup?.addListener) {
  chrome.runtime.onStartup.addListener(() => {
    ensureBridgePollAlarm();
    runBridgePollBurst();
  });
}

if (typeof chrome.runtime?.id === 'string') {
  ensureBridgePollAlarm();
  runBridgePollBurst();
}
