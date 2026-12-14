const RUN_STATE_KEY = 'decisionMakerRunState';
const RUNS_STORE_KEY = 'decisionMakerRuns';
const RUN_HISTORY_KEY = 'decisionMakerRunHistory';
const EXPORT_TEXT_KEY = 'decisionMakerExportText';

const lockedRunId = new URLSearchParams(location.search).get('runId') || null;

const domainMeta = document.getElementById('domainMeta');
const phasePill = document.getElementById('phasePill');
const phaseLabel = document.getElementById('phaseLabel');
const openSettingsBtn = document.getElementById('openSettingsBtn');
const workingSpinner = document.getElementById('workingSpinner');
const workingTask = document.getElementById('workingTask');
const workingMetrics = document.getElementById('workingMetrics');
const progressBar = document.getElementById('progressBar');
const progressFill = document.getElementById('progressFill');
const pauseResumeBtn = document.getElementById('pauseResumeBtn');
const stopBtn = document.getElementById('stopBtn');
const forceNextBtn = document.getElementById('forceNextBtn');
const inlineBanner = document.getElementById('inlineBanner');
const inlineBannerText = document.getElementById('inlineBannerText');
const showSearchWinBtn = document.getElementById('showSearchWinBtn');

const logScroll = document.getElementById('logScroll');
const logList = document.getElementById('logList');
const logEmpty = document.getElementById('logEmpty');
const logCountBadge = document.getElementById('logCountBadge');

const dataTable = document.getElementById('dataTable');
const dataRows = document.getElementById('dataRows');
const dataEmpty = document.getElementById('dataEmpty');
const dataCountBadge = document.getElementById('dataCountBadge');
const dataSaveStatus = document.getElementById('dataSaveStatus');

const aiDestination = document.getElementById('aiDestination');
const aiDestinationText = document.getElementById('aiDestinationText');
const copyDataBtn = document.getElementById('copyDataBtn');
const copyDataLabel = document.getElementById('copyDataLabel');
const analyzeDataBtn = document.getElementById('analyzeDataBtn');

let currentState = { running: false, phase: 'idle', logs: [], profileLinks: [], records: [], savedRows: [] };
let exportText = '';
let manualNotice = null;
let copyResetTimer = null;

function formatTimestamp(ms) {
  if (!ms) return '';
  const date = new Date(ms);
  return date.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function sanitizeCell(value) {
  return String(value ?? '').replace(/,/g, '').replace(/[\t\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function buildRowsFromState(state) {
  if (Array.isArray(state?.savedRows) && state.savedRows.length) {
    return state.savedRows.map(row => ({
      link: sanitizeCell(row.profileUrl || row.link || ''),
      heading: sanitizeCell(row.heading || ''),
      title: sanitizeCell(row.title || ''),
      description: sanitizeCell(row.description || '')
    }));
  }
  const links = Array.isArray(state?.profileLinks) ? state.profileLinks : [];
  const records = Array.isArray(state?.records) ? state.records : [];
  return links.map(link => {
    const matches = records.filter(item => String(item.link).toLowerCase() === String(link).toLowerCase());
    return {
      link: sanitizeCell(link),
      heading: sanitizeCell(matches.find(item => item.heading)?.heading || ''),
      title: sanitizeCell(matches.find(item => item.div1)?.div1 || ''),
      description: sanitizeCell(matches.find(item => item.div2)?.div2 || '')
    };
  });
}

function rowsToCsv(rows, domain = '') {
  const all = [['profile url', 'heading', 'title', 'description'], ...rows.map(r => [r.link, r.heading, r.title, r.description])];
  const csv = all.map(row => row.map(value => sanitizeCell(value)).join(',')).join('\n');
  const cleanHost = String(domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0].trim();
  return cleanHost ? `Company: ${cleanHost}\n\n${csv}` : csv;
}

function phasePresentation(state) {
  switch (state.phase) {
    case 'searching':
      return { label: 'Searching', tone: 'accent' };
    case 'paused':
      return { label: 'Paused', tone: 'warning' };
    case 'waiting-verification':
      return { label: 'Verification Needed', tone: 'warning' };
    case 'opening-profiles':
      return { label: 'Opening Profiles', tone: 'accent' };
    case 'complete':
      return { label: 'Complete', tone: 'success' };
    case 'stopped':
      return { label: 'Stopped', tone: 'warning' };
    case 'error':
      return { label: 'Error', tone: 'danger' };
    default:
      return { label: 'Idle', tone: 'neutral' };
  }
}

function computeProgress(state) {
  const totalQueries = Array.isArray(state.queries) ? state.queries.length : 0;
  const completedQueries = state.queriesCompleted || 0;
  const totalProfiles = Array.isArray(state.profileLinks) ? state.profileLinks.length : 0;

  if (state.phase === 'complete') return { pct: 100, tone: 'success' };
  if (state.phase === 'error') return { pct: 100, tone: 'danger' };
  if (state.phase === 'paused') {
    if (state.pausedFromPhase === 'opening-profiles' && totalProfiles) {
      const opened = Math.min((state.profileIndex || 0) + 1, totalProfiles);
      return { pct: Math.max(10, Math.round((opened / totalProfiles) * 100)), tone: 'warning' };
    }
    const pct = totalQueries ? Math.max(8, Math.round((completedQueries / totalQueries) * 100)) : 0;
    return { pct, tone: 'warning' };
  }
  if (state.phase === 'waiting-verification') {
    const pct = totalQueries ? Math.max(8, Math.round((completedQueries / totalQueries) * 100)) : 20;
    return { pct, tone: 'warning' };
  }
  if (state.phase === 'searching') {
    if (!totalQueries) return { pct: 10, tone: 'accent' };
    const ratio = (completedQueries + 0.35) / totalQueries;
    return { pct: Math.min(96, Math.max(8, Math.round(ratio * 100))), tone: 'accent' };
  }
  if (state.phase === 'opening-profiles') {
    if (!totalProfiles) return { pct: 100, tone: 'accent' };
    const opened = Math.min((state.profileIndex || 0) + 1, totalProfiles);
    return { pct: Math.max(10, Math.round((opened / totalProfiles) * 100)), tone: 'accent' };
  }
  if (state.phase === 'stopped') {
    const pct = totalQueries ? Math.round((completedQueries / totalQueries) * 100) : 0;
    return { pct, tone: 'warning' };
  }
  return { pct: 0, tone: 'neutral' };
}

function logIconSvg(level) {
  if (level === 'success') {
    return '<svg class="log-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"></circle><path d="M5.4 8.2 7.2 10l3.4-3.8"></path></svg>';
  }
  if (level === 'warning') {
    return '<svg class="log-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.4 14 13H2L8 2.4Z"></path><path d="M8 6.5v2.8"></path><circle cx="8" cy="11.2" r="0.6" fill="currentColor" stroke="none"></circle></svg>';
  }
  if (level === 'error') {
    return '<svg class="log-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"></circle><path d="m5.8 5.8 4.4 4.4m0-4.4-4.4 4.4"></path></svg>';
  }
  if (level === 'progress') {
    return '<svg class="log-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"></circle><path d="M6.8 5.6 10.4 8l-3.6 2.4V5.6Z" fill="currentColor" stroke="none"></path></svg>';
  }
  return '<svg class="log-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"></circle><path d="M8 7.5v3.2"></path><circle cx="8" cy="5.3" r="0.6" fill="currentColor" stroke="none"></circle></svg>';
}

function renderLogs(logs) {
  const entries = Array.isArray(logs) ? logs : [];
  logCountBadge.textContent = String(entries.length);
  logEmpty.hidden = entries.length > 0;

  const wasNearBottom = logScroll.scrollHeight - logScroll.scrollTop - logScroll.clientHeight < 48;
  logList.textContent = '';

  for (const item of entries) {
    const li = document.createElement('li');
    li.className = 'log-item';
    li.dataset.level = item.level || 'info';

    const iconWrap = document.createElement('span');
    iconWrap.innerHTML = logIconSvg(item.level);

    const content = document.createElement('div');
    content.className = 'log-content';
    const msg = document.createElement('div');
    msg.className = 'log-message';
    msg.textContent = item.message || '';
    content.appendChild(msg);

    if (item.detail) {
      const detail = document.createElement('div');
      detail.className = 'log-detail';
      detail.textContent = item.detail;
      content.appendChild(detail);
    }

    const time = document.createElement('span');
    time.className = 'log-time tabular';
    time.textContent = formatTimestamp(item.at);

    li.append(iconWrap.firstChild, content, time);
    logList.appendChild(li);
  }

  if (wasNearBottom && entries.length) {
    logScroll.scrollTop = logScroll.scrollHeight;
  }
}

async function openUrlInBrowser(url) {
  await chrome.runtime.sendMessage({ type: 'OPEN_BROWSER_URL', url });
}

function renderSavedData(rows, state) {
  dataCountBadge.textContent = String(rows.length);
  dataTable.hidden = rows.length === 0;
  dataEmpty.hidden = rows.length > 0;

  if (state.running && ['searching', 'waiting-verification'].includes(state.phase)) {
    dataSaveStatus.textContent = 'Saving rows live';
  } else if (rows.length > 0) {
    dataSaveStatus.textContent = `${rows.length} ${rows.length === 1 ? 'row' : 'rows'} saved`;
  } else {
    dataSaveStatus.textContent = 'Rows & columns · Auto-saved';
  }

  dataRows.textContent = '';
  rows.forEach((row, index) => {
    const tr = document.createElement('tr');

    const idxTd = document.createElement('td');
    idxTd.className = 'tabular';
    idxTd.textContent = String(index + 1);

    const urlTd = document.createElement('td');
    const anchor = document.createElement('a');
    anchor.className = 'profile-link';
    anchor.href = row.link;
    anchor.title = row.link;
    anchor.textContent = row.link;
    anchor.addEventListener('click', event => {
      event.preventDefault();
      openUrlInBrowser(row.link).catch(() => undefined);
    });
    urlTd.appendChild(anchor);

    const headingTd = document.createElement('td');
    if (row.heading) {
      headingTd.textContent = row.heading;
    } else {
      headingTd.className = 'cell-muted';
      headingTd.textContent = '—';
    }

    const titleTd = document.createElement('td');
    if (row.title) {
      titleTd.textContent = row.title;
    } else {
      titleTd.className = 'cell-muted';
      titleTd.textContent = '—';
    }

    const descTd = document.createElement('td');
    if (row.description) {
      descTd.textContent = row.description;
    } else {
      descTd.className = 'cell-muted';
      descTd.textContent = '—';
    }

    tr.append(idxTd, urlTd, headingTd, titleTd, descTd);
    dataRows.appendChild(tr);
  });
}

function renderBanner(state) {
  if (manualNotice) {
    inlineBanner.dataset.tone = manualNotice.tone;
    inlineBannerText.textContent = manualNotice.text;
    showSearchWinBtn.hidden = true;
    inlineBanner.classList.add('visible');
    return;
  }
  if (state.phase === 'paused') {
    inlineBanner.dataset.tone = 'warning';
    inlineBannerText.textContent = 'Search paused. Click Resume to continue.';
    showSearchWinBtn.hidden = true;
    inlineBanner.classList.add('visible');
    return;
  }
  if (state.phase === 'waiting-verification') {
    const hasOwnCaptcha = (state.verificationTabs || []).length > 0;
    inlineBanner.dataset.tone = 'warning';
    inlineBannerText.textContent = hasOwnCaptcha
      ? 'Google requested verification in an open search tab. Complete it there to continue.'
      : 'Paused while waiting for Google verification in another tab. Will continue automatically once solved.';
    showSearchWinBtn.hidden = !hasOwnCaptcha;
    inlineBanner.classList.add('visible');
    return;
  }
  showSearchWinBtn.hidden = true;
  inlineBanner.classList.remove('visible');
}

function renderState(state) {
  currentState = state || { running: false, phase: 'idle', logs: [], profileLinks: [], records: [], savedRows: [] };
  document.title = currentState.domain
    ? `${currentState.domain} — Decision Makers Finder`
    : 'Decision Makers Finder — Activity';
  const rows = buildRowsFromState(currentState);
  const running = currentState.running === true;
  const searchInFlight = running && ['searching', 'waiting-verification'].includes(currentState.phase);
  const searchFinishedWithData = !searchInFlight && rows.length > 0;

  domainMeta.textContent = currentState.domain
    ? `Target: ${currentState.domain}${currentState.linkedIn ? ' · +linkedin' : ''}`
    : 'No active target';

  const presentation = phasePresentation(currentState);
  phasePill.dataset.tone = presentation.tone;
  phaseLabel.textContent = presentation.label;

  const isPaused = running && (currentState.paused === true || currentState.phase === 'paused');
  workingSpinner.hidden = !running || isPaused || currentState.phase === 'waiting-verification';
  workingTask.textContent = currentState.currentTask || 'Ready to search';

  const totalQueries = Array.isArray(currentState.queries) ? currentState.queries.length : 0;
  const completedQueries = currentState.queriesCompleted || 0;
  workingMetrics.textContent = totalQueries
    ? `${completedQueries}/${totalQueries} searches · ${rows.length} saved`
    : `${rows.length} saved`;

  const progress = computeProgress(currentState);
  progressFill.style.width = `${progress.pct}%`;
  progressFill.dataset.tone = progress.tone;
  progressBar.setAttribute('aria-valuenow', String(progress.pct));

  pauseResumeBtn.hidden = !running;
  pauseResumeBtn.textContent = isPaused ? 'Resume' : 'Pause';
  stopBtn.hidden = !running;
  forceNextBtn.hidden = !(running && !isPaused && currentState.phase === 'opening-profiles');
  forceNextBtn.disabled = (currentState.profileTabIds || []).length >= 3;

  copyDataBtn.disabled = !searchFinishedWithData;
  analyzeDataBtn.disabled = !searchFinishedWithData;

  renderBanner(currentState);
  renderLogs(currentState.logs);
  renderSavedData(rows, currentState);
}

async function refreshAiConfigBadge() {
  try {
    const result = await chrome.runtime.sendMessage({ type: 'GET_AI_CONFIG' });
    if (result?.ok && result.url) {
      const host = new URL(result.url).hostname.replace(/^www\./, '');
      const skillText = result.skillName ? ` · ${result.skillName}` : '';
      aiDestination.classList.remove('is-missing');
      aiDestination.title = `Configured AI URL: ${result.url}${skillText}`;
      aiDestinationText.textContent = `AI: ${host}${skillText}`;
    } else {
      aiDestination.classList.add('is-missing');
      aiDestination.title = result?.error || 'Set AI Chat URL in Settings';
      aiDestinationText.textContent = 'Set AI URL in Settings…';
    }
  } catch {
    aiDestination.classList.add('is-missing');
    aiDestinationText.textContent = 'Unable to read AI settings';
  }
}

function getCurrentExportText() {
  const rows = buildRowsFromState(currentState);
  if (rows.length) return rowsToCsv(rows, currentState?.domain);
  return exportText || '';
}

openSettingsBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'OPEN_SETTINGS_WINDOW' });
});

pauseResumeBtn.addEventListener('click', () => {
  const isPaused = currentState.paused === true || currentState.phase === 'paused';
  const runId = currentState.runId || lockedRunId || undefined;
  chrome.runtime.sendMessage({ type: isPaused ? 'RESUME_SEARCH_RUN' : 'PAUSE_SEARCH_RUN', ...(runId ? { runId } : {}) });
});

stopBtn.addEventListener('click', () => {
  const runId = currentState.runId || lockedRunId || undefined;
  chrome.runtime.sendMessage({ type: 'STOP_SEARCH_RUN', ...(runId ? { runId } : {}) });
});

showSearchWinBtn.addEventListener('click', () => {
  const runId = currentState.runId || lockedRunId || undefined;
  chrome.runtime.sendMessage({ type: 'FOCUS_SEARCH_TAB', ...(runId ? { runId } : {}) });
});

forceNextBtn.addEventListener('click', () => {
  const runId = currentState.runId || lockedRunId || undefined;
  chrome.runtime.sendMessage({ type: 'FORCE_NEXT_PROFILE', ...(runId ? { runId } : {}) });
});

copyDataBtn.addEventListener('click', async () => {
  const text = getCurrentExportText();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    manualNotice = null;
    renderBanner(currentState);
    copyDataLabel.textContent = 'Copied';
    clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      copyDataLabel.textContent = 'Copy Data';
    }, 2200);
  } catch {
    manualNotice = { tone: 'danger', text: 'Unable to copy to the clipboard. Focus this window and try again.' };
    renderBanner(currentState);
  }
});

analyzeDataBtn.addEventListener('click', async () => {
  const text = getCurrentExportText();
  if (text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Opening the AI URL should still proceed even if clipboard write fails.
    }
  }
  const response = await chrome.runtime.sendMessage({
    type: 'OPEN_AI_ANALYSIS',
    runId: currentState.runId || null,
    dataText: text
  });
  await refreshAiConfigBadge();
  if (!response?.opened) {
    manualNotice = {
      tone: 'warning',
      text: response?.error || 'Open Settings and paste your AI Chat URL, then try again.'
    };
    renderBanner(currentState);
  } else {
    const skillInfo = response.skillName ? `typing ${response.skillName}, ` : '';
    const verb = response.reused ? 'Switched to open AI chat' : 'Opened AI chat';
    manualNotice = {
      tone: 'success',
      text: `${verb} (${skillInfo}pasting data and submitting).`
    };
    renderBanner(currentState);
  }
});

chrome.storage.onChanged.addListener(changes => {
  if (changes.aiChatUrl || changes.aiSkillName) {
    refreshAiConfigBadge();
  }
  if (changes[EXPORT_TEXT_KEY] && (!lockedRunId || currentState.runId === lockedRunId)) {
    exportText = changes[EXPORT_TEXT_KEY].newValue || '';
  }
  if (lockedRunId) {
    const fromRuns = changes[RUNS_STORE_KEY]?.newValue?.[lockedRunId];
    const fromHistory = changes[RUN_HISTORY_KEY]?.newValue?.[lockedRunId];
    const fromState = changes[RUN_STATE_KEY]?.newValue?.runId === lockedRunId ? changes[RUN_STATE_KEY].newValue : null;
    const updated = fromRuns || fromHistory || fromState;
    if (updated) renderState(updated);
    return;
  }
  if (changes[RUN_STATE_KEY]) {
    if (manualNotice && changes[RUN_STATE_KEY].newValue?.running) {
      manualNotice = null;
    }
    renderState(changes[RUN_STATE_KEY].newValue);
  }
});

window.addEventListener('focus', () => {
  refreshAiConfigBadge();
});

document.addEventListener('DOMContentLoaded', async () => {
  const stored = await chrome.storage.local.get({
    [RUN_STATE_KEY]: { running: false, phase: 'idle', logs: [], profileLinks: [], records: [], savedRows: [] },
    [RUNS_STORE_KEY]: {},
    [RUN_HISTORY_KEY]: {},
    [EXPORT_TEXT_KEY]: ''
  });
  exportText = stored[EXPORT_TEXT_KEY] || '';
  const initialState = lockedRunId
    ? (stored[RUNS_STORE_KEY]?.[lockedRunId] || stored[RUN_HISTORY_KEY]?.[lockedRunId] || stored[RUN_STATE_KEY])
    : stored[RUN_STATE_KEY];
  renderState(initialState);
  await refreshAiConfigBadge();
});
