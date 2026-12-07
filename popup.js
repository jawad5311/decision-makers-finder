const RUN_STATE_KEY = 'decisionMakerRunState';
const EXPORT_TEXT_KEY = 'decisionMakerExportText';
const DEFAULT_QUERY = 'decision makers';
const enabledInput = document.getElementById('enabled');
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
makeToggleRowClickable(linkedInInput);
makeToggleRowClickable(openProfilesInput);

function queriesFromInput() {
  const queries = queriesInput.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  return queries.length ? queries : [DEFAULT_QUERY];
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

function renderRunState(state) {
  const running = state?.running === true;
  startButton.hidden = running;
  stopButton.hidden = !running;
  startButton.disabled = !enabledInput.checked || !activeDomain;
  status.textContent = statusText(state || {});
}

document.addEventListener('DOMContentLoaded', async () => {
  const stored = await chrome.storage.local.get({ enabled: true, linkedIn: false, openLinkedInProfiles: false, queries: [DEFAULT_QUERY], [EXPORT_TEXT_KEY]: '', [RUN_STATE_KEY]: { running: false, phase: 'idle' } });
  enabledInput.checked = stored.enabled !== false;
  linkedInInput.checked = stored.linkedIn === true;
  openProfilesInput.checked = stored.openLinkedInProfiles === true;
  syncToggleAria(enabledInput);
  syncToggleAria(linkedInInput);
  syncToggleAria(openProfilesInput);
  exportText = stored[EXPORT_TEXT_KEY] || '';
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeDomain = domainFromUrl(activeTab?.pendingUrl || activeTab?.url);
  domainLabel.textContent = activeDomain || 'Open a website tab to start';
  renderRunState(stored[RUN_STATE_KEY]);
});

linkedInInput.addEventListener('change', async () => {
  await chrome.storage.local.set({ linkedIn: linkedInInput.checked });
});

enabledInput.addEventListener('change', async () => {
  await chrome.storage.local.set({ enabled: enabledInput.checked });
  if (!enabledInput.checked) await chrome.runtime.sendMessage({ type: 'STOP_SEARCH_RUN' });
  const state = await chrome.runtime.sendMessage({ type: 'GET_RUN_STATE' });
  renderRunState(state);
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
  await chrome.runtime.sendMessage({ type: 'STOP_SEARCH_RUN' });
});

openMonitorButton.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'OPEN_MONITOR_WINDOW' });
});

openSettingsButton.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'OPEN_SETTINGS_WINDOW' });
});

chrome.storage.onChanged.addListener(changes => {
  if (changes[RUN_STATE_KEY]) renderRunState(changes[RUN_STATE_KEY].newValue);
  if (changes[EXPORT_TEXT_KEY]) {
    exportText = changes[EXPORT_TEXT_KEY].newValue || '';
  }
});

openProfilesInput.addEventListener('change', () => chrome.storage.local.set({ openLinkedInProfiles: openProfilesInput.checked }));

