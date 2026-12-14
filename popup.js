const RUN_STATE_KEY = 'decisionMakerRunState';
const RUNS_STORE_KEY = 'decisionMakerRuns';
const EXPORT_TEXT_KEY = 'decisionMakerExportText';
const DEFAULT_QUERIES = [
  '("Chief Marketing Officer" OR CMO)',
  '("Chief Marketing & Communications Officer" OR "Chief Marketing and Communications Officer")',
  '("VP of Marketing" OR "Vice President of Marketing")',
  '("Head of Marketing" OR "Head of Marketing & Communications" OR "Head of Marketing and Communications" OR "Head of Marketing Communications")',
  '("Marketing Director" OR "Director of Marketing" OR "Digital Marketing Director")',
  '("Marketing Manager" OR "Digital Marketing Manager" OR "Content Marketing Manager")',
  '(Founder OR "Co-Founder" OR Owner)',
  '(CEO OR "Chief Executive Officer" OR President)'
];
const enabledInput = document.getElementById('enabled');
const showFloatingButtonInput = document.getElementById('showFloatingButton');
const linkedInInput = document.getElementById('linkedIn');
const openProfilesInput = document.getElementById('openLinkedInProfiles');
const startButton = document.getElementById('start');
const stopButton = document.getElementById('stop');
const openMonitorButton = document.getElementById('openMonitor');
const openSettingsButton = document.getElementById('openSettings');
const domainLabel = document.getElementById('domainLabel');
const status = document.getElementById('status');
let activeTab = null;
let activeDomain = null;
let exportText = '';
let latestRuns = {};
let latestPrimaryState = { running: false, phase: 'idle' };

function syncToggleAria(input) {
  const row = input.closest('.toggle-row');
  if (row) row.setAttribute('aria-checked', String(input.checked));
}

function makeToggleRowClickable(input) {
  const row = input.closest('.toggle-row');
  if (!row) return;
  const toggle = () => {
    input.checked = !input.checked;
    input.dispatchEvent(new Event('change', { bubbles: false }));
    syncToggleAria(input);
  };
  row.addEventListener('click', event => {
    if (event.target === input) {
      syncToggleAria(input);
      return;
    }
    event.preventDefault();
    toggle();
  });
  row.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle();
    }
  });
  input.addEventListener('change', () => syncToggleAria(input));
  syncToggleAria(input);
}
makeToggleRowClickable(enabledInput);
makeToggleRowClickable(showFloatingButtonInput);
makeToggleRowClickable(linkedInInput);
makeToggleRowClickable(openProfilesInput);

function queriesFromInput() {
  const queries = queriesInput.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  return queries.length ? queries : [...DEFAULT_QUERIES];
}

function domainFromUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function statusText(state) {
  const count = `Unique prospects found: ${state.profileLinks?.length || 0}`;
  if (state.phase === 'paused') return `${count} — Search paused.`;
  if (state.phase === 'waiting-verification') return `${count} — Google verification needed in the search window. Complete it to continue.`;
  if (state.phase === 'searching') return `${count} — Query ${Math.min((state.queriesCompleted || 0) + 1, state.queries?.length || 1)} of ${state.queries?.length || 0} running in background…`;
  if (state.phase === 'opening-profiles') return `${count} — Opening profile ${Math.min((state.profileIndex || 0) + 1, state.profileLinks?.length || 1)} of ${state.profileLinks?.length || 1}…`;
  if (state.phase === 'complete') return `Complete — ${state.profileLinks?.length || 0} unique LinkedIn profiles found.`;
  if (state.phase === 'stopped') return 'Search stopped.';
  if (state.phase === 'error') return 'The search stopped because of an error.';
  return '';
}

function getActiveRunsList(runsMap, primaryState) {
  const fromMap = Object.values(runsMap || {}).filter(run => run?.running === true);
  if (fromMap.length) return fromMap;
  return primaryState?.running === true ? [primaryState] : [];
}

function getTabRun(activeRuns) {
  if (!activeRuns.length) return null;
  if (activeTab?.id != null) {
    const byTab = activeRuns.find(run =>
      run.sourceTabId === activeTab.id ||
      run.searchTabId === activeTab.id ||
      (run.searchTabIds || []).includes(activeTab.id)
    );
    if (byTab) return byTab;
  }
  if (activeDomain) {
    const byDomain = activeRuns.find(run => run.domain === activeDomain);
    if (byDomain) return byDomain;
  }
  return null;
}

function renderRuns(runsMap = latestRuns, primaryState = latestPrimaryState) {
  latestRuns = runsMap || {};
  latestPrimaryState = primaryState || { running: false, phase: 'idle' };
  const activeRuns = getActiveRunsList(latestRuns, latestPrimaryState);
  const tabRun = getTabRun(activeRuns);

  startButton.hidden = false;
  startButton.disabled = !enabledInput.checked || !activeDomain;

  stopButton.hidden = activeRuns.length === 0;
  stopButton.textContent = !tabRun && activeRuns.length > 1
    ? `Stop All (${activeRuns.length})`
    : 'Stop Search';

  if (tabRun) {
    status.textContent = statusText(tabRun);
  } else if (activeRuns.length > 1) {
    status.textContent = `${activeRuns.length} active searches running.`;
  } else {
    status.textContent = statusText(activeRuns[0] || latestPrimaryState);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const stored = await chrome.storage.local.get({
    enabled: true,
    showFloatingButton: true,
    linkedIn: false,
    openLinkedInProfiles: false,
    queries: DEFAULT_QUERIES,
    [EXPORT_TEXT_KEY]: '',
    [RUNS_STORE_KEY]: {},
    [RUN_STATE_KEY]: { running: false, phase: 'idle' }
  });
  enabledInput.checked = stored.enabled !== false;
  showFloatingButtonInput.checked = stored.showFloatingButton !== false;
  linkedInInput.checked = stored.linkedIn === true;
  openProfilesInput.checked = stored.openLinkedInProfiles === true;
  syncToggleAria(enabledInput);
  syncToggleAria(showFloatingButtonInput);
  syncToggleAria(linkedInInput);
  syncToggleAria(openProfilesInput);
  exportText = stored[EXPORT_TEXT_KEY] || '';
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeDomain = domainFromUrl(activeTab?.pendingUrl || activeTab?.url);
  domainLabel.textContent = activeDomain || 'Open a website tab to start';
  renderRuns(stored[RUNS_STORE_KEY], stored[RUN_STATE_KEY]);
});

linkedInInput.addEventListener('change', async () => {
  await chrome.storage.local.set({ linkedIn: linkedInInput.checked });
});

showFloatingButtonInput.addEventListener('change', async () => {
  await chrome.storage.local.set({ showFloatingButton: showFloatingButtonInput.checked });
});

enabledInput.addEventListener('change', async () => {
  await chrome.storage.local.set({ enabled: enabledInput.checked });
  if (!enabledInput.checked) {
    await chrome.runtime.sendMessage({ type: 'STOP_SEARCH_RUN', all: true });
  }
  const stored = await chrome.storage.local.get({
    [RUNS_STORE_KEY]: {},
    [RUN_STATE_KEY]: { running: false, phase: 'idle' }
  });
  renderRuns(stored[RUNS_STORE_KEY], stored[RUN_STATE_KEY]);
});

startButton.addEventListener('click', async () => {
  if (!activeDomain || !activeTab?.id) return;
  const response = await chrome.runtime.sendMessage({
    type: 'START_SEARCH_RUN',
    domain: activeDomain,
    linkedIn: linkedInInput.checked,
    openLinkedInProfiles: openProfilesInput.checked,
    sourceTabId: activeTab.id,
    sourceWindowId: activeTab.windowId
  });
  if (!response?.started) status.textContent = response?.error || 'Could not start the search.';
});

stopButton.addEventListener('click', async () => {
  const activeRuns = getActiveRunsList(latestRuns, latestPrimaryState);
  const tabRun = getTabRun(activeRuns);
  if (tabRun?.runId) {
    await chrome.runtime.sendMessage({ type: 'STOP_SEARCH_RUN', runId: tabRun.runId });
  } else if (activeRuns.length === 1 && activeRuns[0]?.runId) {
    await chrome.runtime.sendMessage({ type: 'STOP_SEARCH_RUN', runId: activeRuns[0].runId });
  } else {
    await chrome.runtime.sendMessage({ type: 'STOP_SEARCH_RUN', all: true });
  }
});

openMonitorButton.addEventListener('click', async () => {
  const activeRuns = getActiveRunsList(latestRuns, latestPrimaryState);
  const tabRun = getTabRun(activeRuns);
  const runId = tabRun?.runId || activeRuns[0]?.runId || latestPrimaryState?.runId || undefined;
  await chrome.runtime.sendMessage({ type: 'OPEN_MONITOR_WINDOW', ...(runId ? { runId } : {}) });
});

openSettingsButton.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'OPEN_SETTINGS_WINDOW' });
});

chrome.storage.onChanged.addListener(changes => {
  if (changes.enabled) {
    enabledInput.checked = changes.enabled.newValue !== false;
    syncToggleAria(enabledInput);
  }
  if (changes.showFloatingButton) {
    showFloatingButtonInput.checked = changes.showFloatingButton.newValue !== false;
    syncToggleAria(showFloatingButtonInput);
  }
  if (changes[RUNS_STORE_KEY] || changes[RUN_STATE_KEY] || changes.enabled) {
    renderRuns(
      changes[RUNS_STORE_KEY] ? changes[RUNS_STORE_KEY].newValue : latestRuns,
      changes[RUN_STATE_KEY] ? changes[RUN_STATE_KEY].newValue : latestPrimaryState
    );
  }
  if (changes[EXPORT_TEXT_KEY]) {
    exportText = changes[EXPORT_TEXT_KEY].newValue || '';
  }
});

openProfilesInput.addEventListener('change', () => chrome.storage.local.set({ openLinkedInProfiles: openProfilesInput.checked }));

