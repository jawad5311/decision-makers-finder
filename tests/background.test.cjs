const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function harness(options = {}) {
  let now = 0;
  let nextId = 100;
  let nextWindowId = 10;
  let timerId = 0;
  let stored = options.initialStorage ? structuredClone(options.initialStorage) : {};
  let messageListener;
  let alarmListener;
  let removedListener;
  let updatedListener;
  let windowRemovedListener;
  const timers = new Map();
  const created = [];
  const updatedTabs = [];
  const reloadedTabs = [];
  const executedScripts = [];
  const removed = [];
  const alarms = [];
  const sentMessages = [];
  const createdWindows = [];
  const updatedWindows = [];
  const removedWindows = [];
  const eventOrder = [];
  const openWindows = new Map([
    [1, { id: 1, type: 'normal', left: 0, top: 0, width: 1440, height: 900, tabs: [{ id: 7, windowId: 1, index: 2 }] }]
  ]);
  const tabRecords = new Map([
    [7, { id: 7, windowId: 1, index: 2 }]
  ]);
  for (const extraTab of options.initialTabs || []) {
    tabRecords.set(extraTab.id, structuredClone(extraTab));
    const win = openWindows.get(extraTab.windowId ?? 1);
    if (win) win.tabs.push(structuredClone(extraTab));
  }
  let aiUrlText = options.aiUrlText ?? '';
  let nextQueryBarHandler = options.nextQueryBarHandler ?? (() => ({ ok: true }));
  let aiAnalysisMessageHandler = options.aiAnalysisMessageHandler ?? (() => ({ ok: true, accepted: true }));

  const chrome = {
    storage: { local: {
      get: async defaults => structuredClone({ ...defaults, ...stored }),
      set: async values => { stored = structuredClone({ ...stored, ...values }); },
      remove: async key => { delete stored[key]; }
    } },
    runtime: {
      onMessage: { addListener: fn => { messageListener = fn; } },
      ...(options.withRuntimeGetUrl ? { getURL: p => `chrome-extension://test-ext/${p}` } : {})
    },
    alarms: {
      clear: async () => true,
      create: async (name, opts) => { alarms.push({ name, ...opts }); },
      onAlarm: { addListener: fn => { alarmListener = fn; } }
    },
    tabs: {
      get: async id => {
        const tab = tabRecords.get(id);
        if (!tab) throw new Error(`No tab with id: ${id}`);
        return structuredClone(tab);
      },
      create: async opts => {
        const tab = { id: nextId++, windowId: opts.windowId ?? 1, ...opts, time: now };
        created.push(tab);
        tabRecords.set(tab.id, tab);
        eventOrder.push({ type: 'tabs.create', id: tab.id, active: tab.active });
        return tab;
      },
      update: async (id, opts) => {
        const tab = tabRecords.get(id);
        if (!tab) throw new Error(`No tab with id: ${id}`);
        const updated = { ...tab, ...opts, time: now };
        tabRecords.set(id, updated);
        updatedTabs.push(updated);
        eventOrder.push({ type: 'tabs.update', id });
        return updated;
      },
      query: async opts => {
        if (opts && Number.isInteger(opts.windowId)) {
          const win = openWindows.get(opts.windowId);
          return structuredClone(win?.tabs || []);
        }
        return structuredClone([...tabRecords.values()]);
      },
      ...(options.withReload ? { reload: async id => { reloadedTabs.push(id); } } : {}),
      remove: async id => {
        removed.push(id);
        tabRecords.delete(id);
        removedListener?.(id);
      },
      sendMessage: async (id, message) => {
        sentMessages.push({ id, message, time: now });
        if (message?.type === 'RUN_NEXT_GOOGLE_QUERY') {
          return nextQueryBarHandler(id, message);
        }
        if (message?.type === 'RUN_AI_ANALYSIS') {
          return aiAnalysisMessageHandler(id, message);
        }
        return undefined;
      },
      onUpdated: { addListener: fn => { updatedListener = fn; } },
      onRemoved: { addListener: fn => { removedListener = fn; } }
    },
    scripting: {
      executeScript: async opts => {
        executedScripts.push(structuredClone(opts));
        return [];
      }
    }
  };

  if (options.withWindows !== false) {
    chrome.windows = {
      get: async (id, opts) => {
        const win = openWindows.get(id);
        if (!win) throw new Error(`No window with id: ${id}`);
        return structuredClone(opts?.populate ? win : { ...win, tabs: undefined });
      },
      getLastFocused: async () => structuredClone([...openWindows.values()].find(w => w.type === 'normal')),
      getAll: async () => structuredClone([...openWindows.values()].filter(w => w.type === 'normal')),
      create: async opts => {
        const id = nextWindowId++;
        const tabId = nextId++;
        const tab = { id: tabId, windowId: id, url: opts.url, index: 0 };
        tabRecords.set(tabId, tab);
        const win = {
          id,
          type: opts.type || 'normal',
          focused: opts.focused ?? true,
          tabs: [tab],
          ...opts,
          time: now
        };
        openWindows.set(id, win);
        createdWindows.push(win);
        eventOrder.push({ type: 'windows.create', id, url: opts.url, focused: win.focused });
        return structuredClone(win);
      },
      update: async (id, opts) => {
        const win = openWindows.get(id);
        if (!win) throw new Error(`No window with id: ${id}`);
        updatedWindows.push({ id, ...opts, time: now });
        eventOrder.push({ type: 'windows.update', id, focused: opts.focused });
        return structuredClone({ ...win, ...opts });
      },
      remove: async id => {
        const win = openWindows.get(id);
        if (!win) return;
        removedWindows.push(id);
        openWindows.delete(id);
        for (const tab of win.tabs || []) {
          tabRecords.delete(tab.id);
          removedListener?.(tab.id);
        }
        windowRemovedListener?.(id);
      },
      onRemoved: { addListener: fn => { windowRemovedListener = fn; } }
    };
  }

  let pendingNextJob = options.nextJob ? structuredClone(options.nextJob) : null;
  const fetchCalls = [];
  const fetchMock = async (url, init) => {
    fetchCalls.push({ url, init: structuredClone(init || {}) });
    if (url.endsWith('/ai-url.txt')) {
      return { ok: true, status: 200, text: async () => aiUrlText };
    }
    if (url.endsWith('/next-job')) {
      if (pendingNextJob) {
        const job = pendingNextJob;
        pendingNextJob = null;
        return { ok: true, status: 200, json: async () => ({ ok: true, job }) };
      }
      return { ok: true, status: 204, json: async () => null };
    }
    if (url.endsWith('/event')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
    }
    return { ok: false, status: 404, text: async () => '' };
  };

  const context = vm.createContext({
    chrome,
    Date: { now: () => now },
    Math,
    URL,
    URLSearchParams,
    fetch: options.withFetch ? fetchMock : undefined,
    setTimeout: (fn, delay) => { const id = ++timerId; timers.set(id, { fn, time: now + delay }); return id; },
    clearTimeout: id => timers.delete(id)
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'), context);
  const flush = async () => {
    await vm.runInContext('stateOperations', context);
    await vm.runInContext('stateOperations', context);
  };
  return {
    created, updatedTabs, reloadedTabs, executedScripts, removed, alarms, sentMessages, createdWindows, updatedWindows, removedWindows, openWindows, eventOrder, fetchCalls,
    setAiUrlText: text => { aiUrlText = text; },
    setNextQueryBarHandler: fn => { nextQueryBarHandler = fn; },
    setAiAnalysisMessageHandler: fn => { aiAnalysisMessageHandler = fn; },
    fireTabUpdated: async (tabId, changeInfo) => { updatedListener?.(tabId, changeInfo, tabRecords.get(tabId)); await flush(); },
    setStorage: async values => chrome.storage.local.set(values),
    storage: () => structuredClone(stored),
    state: () => structuredClone(stored.decisionMakerRunState),
    message: (message, tabId = 7, windowId = 1) => new Promise(resolve =>
      messageListener(message, { tab: { id: tabId, ...(windowId != null ? { windowId } : {}) } }, resolve)
    ),
    advance: async time => {
      now = time;
      for (const [id, timer] of [...timers]) {
        if (timer.time <= now) { timers.delete(id); timer.fn(); }
      }
      await flush();
    },
    alarm: async (name = 'dmf-next-profile') => { alarmListener({ name }); await flush(); },
    closeWindow: async id => {
      const win = openWindows.get(id);
      openWindows.delete(id);
      for (const tab of win?.tabs || []) {
        tabRecords.delete(tab.id);
        removedListener?.(tab.id);
      }
      windowRemovedListener?.(id);
      await flush();
    },
    flush
  };
}

const start = (h, queries = ['owner', 'CEO', 'founder', 'director'], extra = {}) =>
  h.message({ type: 'START_SEARCH_RUN', domain: 'www.example.com', queries, sourceTabId: 7, sourceWindowId: 1, ...extra }, 7, 1);
const results = (h, id, links, records) =>
  h.message({ type: 'GOOGLE_RESULTS_READY', links, records }, id);
const lastSearchTabId = h => h.state().searchTabId;

test('opens dedicated Google search window first then shows log window, and types subsequent queries immediately in the same search tab with no artificial delay', async () => {
  const h = harness({ withRuntimeGetUrl: true });
  await start(h, ['owner', 'CEO', 'founder', 'director'], { openLinkedInProfiles: true });

  // Order on start: dedicated normal search window first, then dedicated log window.
  assert.equal(h.createdWindows.length, 2);
  assert.equal(h.createdWindows[0].type, 'normal');
  assert.equal(h.createdWindows[0].focused, true);
  assert.match(h.createdWindows[0].url, /example\.com%20owner#dmf-run=.+&dmf-query=0$/);

  assert.match(h.createdWindows[1].url, /^chrome-extension:\/\/test-ext\/monitor\.html\?runId=/);
  assert.equal(h.createdWindows[1].width, 840);
  assert.equal(h.createdWindows[1].height, 820);
  assert.equal(h.createdWindows[1].focused, true);

  const searchTabId = h.createdWindows[0].tabs[0].id;
  assert.equal(h.state().searchTabId, searchTabId);

  // Advancing time without query 0 finishing must NOT send next query.
  await h.advance(5000);
  assert.equal(h.createdWindows.length, 2);
  assert.equal(h.sentMessages.length, 0);

  // Query 0 completes -> tab is NOT closed; rows saved; immediately types query 1 into search bar (0ms delay).
  const alice = 'https://www.linkedin.com/in/alice/';
  await results(h, searchTabId, [alice], [{ link: alice, heading: 'Alice Smith - Owner, Co-Founder', div1: 'Owner, Co-Founder', div2: 'Leads Example, UK' }]);
  assert.equal(h.removed.length, 0);
  assert.equal(h.state().savedRows.length, 1);
  assert.equal(h.state().savedRows[0].heading, 'Alice Smith - Owner Co-Founder');
  assert.equal(h.state().savedRows[0].title, 'Owner Co-Founder');
  assert.equal(h.state().savedRows[0].description, 'Leads Example UK');
  assert.equal(h.storage().decisionMakerExportText, `Company: example.com\n\nprofile url,heading,title,description\n${alice},Alice Smith - Owner Co-Founder,Owner Co-Founder,Leads Example UK`);

  const queryMsgs1 = h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY');
  assert.equal(queryMsgs1.length, 1);
  assert.equal(queryMsgs1[0].id, searchTabId);
  assert.equal(queryMsgs1[0].message.queryText, 'example.com CEO');
  assert.equal(queryMsgs1[0].time, 5000);
  assert.equal(h.createdWindows.length, 2);

  // Google search bar submit reloads without #dmf-run hash — GET_SEARCH_PAGE_CONTEXT still recognizes the same tab.
  const ctx1 = await h.message({ type: 'GET_SEARCH_PAGE_CONTEXT', url: 'https://www.google.com/search?q=example.com%20CEO' }, searchTabId, 1);
  assert.equal(ctx1.activeSearch, true);

  // Complete queries 1, 2, 3 in the SAME tab immediately without waiting on timers.
  const bob = 'https://www.linkedin.com/in/bob/';
  await results(h, searchTabId, [alice.toUpperCase(), bob], [{ link: bob, div1: 'CEO', div2: 'Chief Exec' }]);
  assert.equal(h.state().savedRows.length, 2);
  assert.equal(h.state().savedRows[0].profileUrl, alice);
  assert.equal(h.removed.length, 0);
  assert.equal(h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').at(-1).message.queryText, 'example.com founder');

  await results(h, searchTabId, []);
  assert.equal(h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').at(-1).message.queryText, 'example.com director');

  // Final query finishes -> closes the single search tab and starts opening profiles.
  await results(h, searchTabId, []);
  assert.deepEqual(h.removed, [searchTabId]);
  assert.equal(h.state().phase, 'opening-profiles');
  assert.equal(h.created.length, 1);
  assert.equal(h.created[0].windowId, 1);
  assert.equal(h.created[0].active, false);
  assert.equal(h.created[0].url, alice);
});

test('falls back to tabs.update on the same search tab if search bar message fails', async () => {
  const h = harness({ withRuntimeGetUrl: true, nextQueryBarHandler: () => ({ ok: false }) });
  await start(h, ['owner', 'CEO']);
  const searchTabId = lastSearchTabId(h);

  await results(h, searchTabId, []);

  assert.equal(h.createdWindows.length, 2);
  assert.equal(h.updatedTabs.length, 1);
  assert.equal(h.updatedTabs[0].id, searchTabId);
  assert.match(h.updatedTabs[0].url, /example\.com%20CEO#dmf-run=.+&dmf-query=1$/);
});

test('each new run opens a brand new log window instead of reusing the previous run window', async () => {
  const h = harness({ withRuntimeGetUrl: true });
  await start(h, ['owner']);
  const firstLogWinId = h.state().monitorWindowId;
  await results(h, lastSearchTabId(h), []);

  await h.message({ type: 'START_SEARCH_RUN', domain: 'second.example', queries: ['founder'], sourceTabId: 7, sourceWindowId: 1 }, 7, 1);
  const logWins = h.createdWindows.filter(w => String(w.url).includes('monitor.html'));
  assert.equal(logWins.length, 2);
  assert.notEqual(logWins[1].id, firstLogWinId);
  assert.match(logWins[1].url, /^chrome-extension:\/\/test-ext\/monitor\.html\?runId=/);
});

test('Stop closes open search tab immediately and ignores late results', async () => {
  const h = harness({ withRuntimeGetUrl: true });
  await start(h);
  const searchTabId = lastSearchTabId(h);

  await h.message({ type: 'STOP_SEARCH_RUN' });
  await h.advance(5000);

  assert.equal(h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').length, 0);
  assert.deepEqual(h.removed, [searchTabId]);
  assert.equal((await results(h, searchTabId, ['https://www.linkedin.com/in/bob/'])).accepted, false);
  assert.equal(h.state().phase, 'stopped');
});

test('verification retains its tab, supports FOCUS_SEARCH_TAB, and resumes next query in search bar after completion', async () => {
  const h = harness({ withRuntimeGetUrl: true });
  await start(h, ['owner', 'CEO']);
  const searchTabId = lastSearchTabId(h);

  const sorryCtx = await h.message({ type: 'GET_SEARCH_PAGE_CONTEXT', url: 'https://www.google.com/sorry/index?continue=https://www.google.com/search' }, searchTabId, 1);
  assert.equal(sorryCtx.activeSearch, true);

  await h.message({ type: 'GOOGLE_RESULTS_READY', verificationRequired: true }, searchTabId);
  await h.advance(5000);
  assert.equal(h.state().phase, 'waiting-verification');
  assert.equal(h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').length, 0);

  const focused = await h.message({ type: 'FOCUS_SEARCH_TAB' });
  assert.equal(focused.focused, true);
  assert.equal(h.updatedTabs.at(-1).id, searchTabId);
  assert.equal(h.updatedTabs.at(-1).active, true);

  const returnCtx = await h.message({ type: 'GET_SEARCH_PAGE_CONTEXT', url: 'https://www.google.com/search?q=example.com%20owner' }, searchTabId, 1);
  assert.equal(returnCtx.activeSearch, true);

  await results(h, searchTabId, ['https://www.linkedin.com/in/alice/']);
  const queryMsgs = h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY');
  assert.equal(queryMsgs.length, 1);
  assert.equal(queryMsgs[0].message.queryText, 'example.com CEO');
});

test('openLinkedInProfiles=false completes cleanly without opening Google Sheets', async () => {
  const h = harness({ withRuntimeGetUrl: true });
  await h.message({ type: 'START_SEARCH_RUN', domain: 'example.com', queries: ['owner'], openLinkedInProfiles: false, sourceTabId: 7, sourceWindowId: 1 }, 7, 1);
  const link = 'https://www.linkedin.com/in/alice/';
  await results(h, lastSearchTabId(h), [link], [{ link, heading: 'Chris Marais - Head of Marketing & Communications', div1: 'Founder', div2: 'Company description' }]);
  await h.flush();

  assert.equal(h.created.length, 0);
  assert.equal(h.created.some(t => String(t.url).includes('sheets.new')), false);
  assert.equal(h.state().running, false);
  assert.equal(h.state().phase, 'complete');
  assert.equal(h.storage().decisionMakerExportText, `Company: example.com\n\nprofile url,heading,title,description\n${link},Chris Marais - Head of Marketing & Communications,Founder,Company description`);
  assert.equal(h.sentMessages.at(-1).message.type, 'COPY_EXPORT_TEXT');
});

test('settings window opens and reuses settings.html and AI config stores skill + URL for Analyze Data', async () => {
  const h = harness({
    withRuntimeGetUrl: true,
    withFetch: true,
    aiUrlText: '# fallback\nhttps://fallback.example/\n'
  });

  const win1 = await h.message({ type: 'OPEN_SETTINGS_WINDOW' });
  assert.equal(win1.opened, true);
  assert.equal(h.createdWindows.at(-1).url, 'chrome-extension://test-ext/settings.html');
  const win2 = await h.message({ type: 'OPEN_SETTINGS_WINDOW' });
  assert.equal(win2.windowId, win1.windowId);

  await h.setStorage({ aiChatUrl: 'https://chatgpt.com/g/g-custom', aiSkillName: '$lead-analyzer' });
  const cfg = await h.message({ type: 'GET_AI_CONFIG' });
  assert.equal(cfg.ok, true);
  assert.equal(cfg.url, 'https://chatgpt.com/g/g-custom');
  assert.equal(cfg.skillName, '$lead-analyzer');

  await start(h, ['owner']);
  const link = 'https://www.linkedin.com/in/alice/';
  await results(h, lastSearchTabId(h), [link], [{ link, div1: 'Owner', div2: 'Acme' }]);
  const runId = h.state().runId;

  const opened = await h.message({ type: 'OPEN_AI_ANALYSIS', runId });
  assert.equal(opened.opened, true);
  assert.equal(opened.url, 'https://chatgpt.com/g/g-custom');
  assert.equal(opened.skillName, '$lead-analyzer');
  const aiTab = h.created.at(-1);
  assert.equal(aiTab.url, 'https://chatgpt.com/g/g-custom');
  assert.equal(aiTab.active, true);

  const ctx = await h.message({ type: 'GET_AI_ANALYSIS_CONTEXT', url: 'https://chatgpt.com/g/g-custom' }, aiTab.id, aiTab.windowId);
  assert.equal(ctx.active, true);
  assert.equal(ctx.skillName, '$lead-analyzer');
  assert.match(ctx.dataText, /^Company: example\.com\n\nprofile url,heading,title,description/);

  await h.message({ type: 'AI_ANALYSIS_STATUS', runId, done: true, level: 'success', message: 'Typed "$lead-analyzer", pasted data, and pressed Enter' }, aiTab.id, aiTab.windowId);
  const ctxAfter = await h.message({ type: 'GET_AI_ANALYSIS_CONTEXT', url: 'https://chatgpt.com/g/g-custom' }, aiTab.id, aiTab.windowId);
  assert.equal(ctxAfter.active, false);
  assert.ok(h.state().logs.some(l => l.message.includes('$lead-analyzer')));
});

test('pause and resume halts searches cleanly and Stop while paused closes the search tab', async () => {
  const h = harness({ withRuntimeGetUrl: true });
  await start(h, ['owner', 'CEO', 'founder']);
  const searchTabId = lastSearchTabId(h);

  // Pause while Query 0 is running, then Query 0 results arrive -> saved without advancing to Query 1.
  const paused = await h.message({ type: 'PAUSE_SEARCH_RUN' });
  assert.equal(paused.paused, true);
  assert.equal(h.state().running, true);
  assert.equal(h.state().phase, 'paused');

  await results(h, searchTabId, ['https://www.linkedin.com/in/alice/']);
  assert.equal(h.state().profileLinks.length, 1);
  assert.equal(h.state().phase, 'paused');
  await h.advance(5000);
  assert.equal(h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').length, 0);

  // Resume triggers Query 1 in the same search tab.
  const resumed = await h.message({ type: 'RESUME_SEARCH_RUN' });
  assert.equal(resumed.resumed, true);
  assert.equal(h.state().phase, 'searching');
  const queryMsgs = h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY');
  assert.equal(queryMsgs.length, 1);
  assert.equal(queryMsgs[0].message.queryText, 'example.com CEO');

  // Pause while Query 1 is running, then Query 1 results arrive -> saved without advancing to Query 2.
  await h.message({ type: 'PAUSE_SEARCH_RUN' });
  await results(h, searchTabId, ['https://www.linkedin.com/in/bob/']);
  assert.equal(h.state().profileLinks.length, 2);
  assert.equal(h.state().phase, 'paused');
  await h.advance(10000);
  assert.equal(h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').length, 1);

  // Resume advances to Query 2.
  await h.message({ type: 'RESUME_SEARCH_RUN' });
  assert.equal(h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').length, 2);

  // Pause again, then click Stop Search -> stops completely and closes the Google search tab.
  await h.message({ type: 'PAUSE_SEARCH_RUN' });
  await h.message({ type: 'STOP_SEARCH_RUN' });
  assert.equal(h.state().running, false);
  assert.equal(h.state().paused, false);
  assert.equal(h.state().phase, 'stopped');
  assert.deepEqual(h.removed, [searchTabId]);
});

test('resume nudges active search tab when paused mid-query and falls back to re-navigating if tab cannot respond', async () => {
  const h = harness({ withRuntimeGetUrl: true });
  await start(h, ['owner', 'CEO']);
  const searchTabId = lastSearchTabId(h);

  // Pause immediately while Query 0 is still active (no results yet -> resumeAction is null).
  await h.message({ type: 'PAUSE_SEARCH_RUN' });
  assert.equal(h.state().phase, 'paused');
  assert.equal(h.state().resumeAction, null);

  // Resume sends RESUME_GOOGLE_SEARCH when content script is reachable; if sendMessage fails, falls back to tabs.update.
  await h.message({ type: 'RESUME_SEARCH_RUN' });
  assert.equal(h.state().phase, 'searching');
  assert.equal(h.updatedTabs.at(-1).id, searchTabId);
  assert.match(h.updatedTabs.at(-1).url, /example\.com%20owner#dmf-run=.+&dmf-query=0$/);
});

test('orchestrated background run opens minimized window, focuses on CAPTCHA, re-minimizes, and posts final data to local bridge', async () => {
  const h = harness({ withRuntimeGetUrl: true, withFetch: true });

  // Non-localhost callback URL must be rejected.
  const rejected = await h.message({
    type: 'START_ORCHESTRATED_RUN',
    job: { jobId: 'job-bad', token: 'tok', callbackUrl: 'https://evil.example', domain: 'harringtonstarr.com' }
  }, 7, 1);
  assert.equal(rejected.started, false);

  const started = await h.message({
    type: 'START_ORCHESTRATED_RUN',
    job: {
      jobId: 'job-123',
      token: 'secret-tok',
      callbackUrl: 'http://127.0.0.1:45678',
      domain: 'harringtonstarr.com',
      queries: ['CMO', 'Head of Marketing'],
      windowState: 'minimized'
    }
  }, 7, 1);

  assert.equal(started.started, true);
  // Trigger tab (7) closed immediately, dedicated minimized search window created, no Log Window opened.
  assert.ok(h.removed.includes(7));
  assert.equal(h.createdWindows.length, 1);
  assert.equal(h.createdWindows[0].state, 'minimized');
  const searchWinId = h.createdWindows[0].id;
  const searchTabId = h.createdWindows[0].tabs[0].id;

  const events = () => h.fetchCalls
    .filter(c => c.url === 'http://127.0.0.1:45678/event')
    .map(c => JSON.parse(c.init.body));

  assert.equal(events()[0].event, 'started');
  assert.equal(events()[0].jobId, 'job-123');
  assert.equal(events()[0].token, 'secret-tok');

  // Google CAPTCHA appears -> Chrome search window is restored and focused, orchestrator notified.
  await h.message({ type: 'GOOGLE_RESULTS_READY', verificationRequired: true }, searchTabId, searchWinId);
  assert.equal(h.state().phase, 'waiting-verification');
  const focusCall = h.updatedWindows.find(w => w.id === searchWinId && w.state === 'normal' && w.focused === true);
  assert.ok(focusCall, 'Expected minimized search window to be restored and focused on CAPTCHA');
  assert.equal(events().at(-1).event, 'verification-required');

  // User completes CAPTCHA -> query 0 results arrive -> window re-minimizes for remaining query.
  const chris = 'https://www.linkedin.com/in/christianmarais/';
  await results(h, searchTabId, [chris], [{
    link: chris,
    heading: 'Chris Marais - Head of Marketing & Communications',
    div1: 'Head of Marketing & Communications · Harrington Starr',
    div2: 'Marketing leader at Harrington Starr'
  }]);
  const reMinimized = h.updatedWindows.find(w => w.id === searchWinId && w.state === 'minimized');
  assert.ok(reMinimized, 'Expected search window to re-minimize after CAPTCHA completion');
  assert.equal(events().at(-1).event, 'progress');

  // Query 1 was dispatched immediately on query 0 completion -> complete query 1 and verify finished payload.
  assert.equal(h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').length, 1);
  await results(h, searchTabId, []);
  const finishedEvt = events().at(-1);
  assert.equal(finishedEvt.event, 'finished');
  assert.equal(finishedEvt.phase, 'complete');
  assert.equal(finishedEvt.savedRows.length, 1);
  assert.equal(finishedEvt.savedRows[0].heading, 'Chris Marais - Head of Marketing & Communications');
  assert.match(finishedEvt.csv, /^Company: harringtonstarr\.com\n\nprofile url,heading,title,description/);
  // Background mode must NOT overwrite user clipboard via COPY_EXPORT_TEXT.
  assert.equal(h.sentMessages.some(m => m.message?.type === 'COPY_EXPORT_TEXT'), false);
});

test('orchestrated run appends extraQueries to savedSettings.queries without overriding or duplicating', async () => {
  const h = harness({
    withRuntimeGetUrl: true,
    withFetch: true,
    initialStorage: { queries: ['decision makers', 'CEO'] }
  });

  const started = await h.message({
    type: 'START_ORCHESTRATED_RUN',
    job: {
      jobId: 'job-pod-1',
      token: 'tok-pod',
      callbackUrl: 'http://127.0.0.1:45679',
      domain: 'mypodcast.fm',
      extraQueries: ['podcast host', 'ceo'],
      windowState: 'minimized'
    }
  }, 7, 1);

  assert.equal(started.started, true);
  assert.deepEqual(h.state().queries, ['decision makers', 'CEO', 'podcast host']);
});

test('orchestrated run with windowState=focused opens a focused window and does not minimize after CAPTCHA', async () => {
  const h = harness({ withRuntimeGetUrl: true, withFetch: true });

  const started = await h.message({
    type: 'START_ORCHESTRATED_RUN',
    job: {
      jobId: 'job-focus-1',
      token: 'tok-focus',
      callbackUrl: 'http://127.0.0.1:45680',
      domain: 'keepingitrealpod.com',
      queries: ['decision makers', 'podcast host'],
      windowState: 'focused'
    }
  }, 7, 1);

  assert.equal(started.started, true);
  assert.equal(h.createdWindows.length, 1);
  assert.equal(h.createdWindows[0].focused, true);
  assert.equal(h.createdWindows[0].state, undefined);

  const searchWinId = h.createdWindows[0].id;
  const searchTabId = h.createdWindows[0].tabs[0].id;
  await h.message({ type: 'GOOGLE_RESULTS_READY', verificationRequired: true }, searchTabId, searchWinId);
  await results(h, searchTabId, []);
  assert.equal(h.updatedWindows.some(w => w.id === searchWinId && w.state === 'minimized'), false);
});

test('bridge poll alarm claims pending job from localhost /next-job and starts orchestrated search', async () => {
  const h = harness({
    withRuntimeGetUrl: true,
    withFetch: true,
    initialStorage: { queries: ['decision makers'] },
    nextJob: {
      jobId: 'job-poll-1',
      token: 'tok-poll',
      callbackUrl: 'http://127.0.0.1:47832',
      domain: 'keepingitrealpod.com',
      extraQueries: ['podcast host'],
      windowState: 'focused'
    }
  });

  await h.alarm('dmf-orchestrator-bridge-poll');
  await new Promise(resolve => setTimeout(resolve, 10));
  await h.flush();

  assert.equal(h.fetchCalls.some(c => c.url === 'http://127.0.0.1:47832/next-job'), true);
  assert.equal(h.createdWindows.length, 1);
  assert.equal(h.createdWindows[0].focused, true);
  assert.deepEqual(h.state().queries, ['decision makers', 'podcast host']);
  const startedEvt = h.fetchCalls
    .filter(c => c.url === 'http://127.0.0.1:47832/event')
    .map(c => JSON.parse(c.init.body))
    .find(e => e.event === 'started');
  assert.ok(startedEvt);
  assert.equal(startedEvt.jobId, 'job-poll-1');
});

test('orchestrated run with rawQueries=true searches Google directly without prepending domain or duplicating linkedin', async () => {
  const h = harness({ withRuntimeGetUrl: true, withFetch: true });

  const started = await h.message({
    type: 'START_ORCHESTRATED_RUN',
    job: {
      jobId: 'job-raw-1',
      token: 'tok-raw',
      callbackUrl: 'http://127.0.0.1:47832',
      domain: 'keepingitrealpod.com',
      queries: ['"Zana Hajdini" Producer linkedin'],
      rawQueries: true,
      linkedIn: true,
      windowState: 'focused'
    }
  }, 7, 1);

  assert.equal(started.started, true);
  assert.equal(h.createdWindows.length, 1);
  const openedUrl = h.createdWindows[0].url;
  assert.match(openedUrl, /q=%22Zana%20Hajdini%22%20Producer%20linkedin#dmf-run=/);
  assert.equal(openedUrl.includes('keepingitrealpod.com'), false);
});

test('when one search tab hits a CAPTCHA, other tabs still extract their current page but pause advancing until CAPTCHA is solved', async () => {
  const h = harness({
    withRuntimeGetUrl: true,
    initialStorage: {
      decisionMakerRunState: {
        running: true,
        paused: false,
        pausedFromPhase: null,
        resumeAction: null,
        runId: 'run-multi-1',
        phase: 'searching',
        backgroundMode: false,
        windowState: 'minimized',
        orchestrator: null,
        waitingNextDelay: false,
        domain: 'example.com',
        queries: ['q0', 'q1', 'q2', 'q3', 'q4', 'q5'],
        rawQueries: false,
        linkedIn: false,
        openLinkedInProfiles: false,
        records: [],
        savedRows: [],
        nextQueryIndex: 3,
        queriesCompleted: 0,
        searchTabId: 201,
        searchTabIds: [201, 202, 203],
        searchWindowId: 1,
        searchTabQueries: { 201: 0, 202: 1, 203: 2 },
        verificationTabs: [],
        pendingNextSearchTabs: [],
        profileLinks: [],
        totalProfilesFound: 0,
        profileIndex: -1,
        profileTabIds: [],
        sourceTabId: 7,
        sourceWindowId: 1,
        monitorWindowId: null,
        settingsWindowId: null,
        startedAt: 0,
        logs: []
      }
    }
  });

  // Tab 201 hits a CAPTCHA.
  const verRes = await h.message({ type: 'GOOGLE_RESULTS_READY', verificationRequired: true }, 201, 1);
  assert.equal(verRes.waitingForVerification, true);
  assert.equal(h.state().phase, 'waiting-verification');
  assert.deepEqual(h.state().verificationTabs, [201]);

  // Tab 202 and Tab 203 finish extracting their current pages while Tab 201 still has CAPTCHA.
  const alice = 'https://www.linkedin.com/in/alice/';
  const bob = 'https://www.linkedin.com/in/bob/';
  const res202 = await results(h, 202, [alice], [{ link: alice, heading: 'Alice', div1: 'CEO', div2: 'Example' }]);
  assert.equal(res202.accepted, true);
  assert.equal(res202.pausedForVerification, true);

  const res203 = await results(h, 203, [bob], [{ link: bob, heading: 'Bob', div1: 'CMO', div2: 'Example' }]);
  assert.equal(res203.accepted, true);
  assert.equal(res203.pausedForVerification, true);

  // Links from Tab 202 and Tab 203 were extracted and saved, but NEITHER tab moved to the next query/page!
  assert.deepEqual(h.state().profileLinks, [alice, bob]);
  assert.equal(h.state().phase, 'waiting-verification');
  assert.deepEqual(h.state().pendingNextSearchTabs, [202, 203]);
  assert.equal(h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').length, 0);
  assert.equal(h.removed.length, 0);

  // User solves the CAPTCHA on Tab 201 -> Tab 201 submits its results -> ALL three tabs resume with next queries!
  const carol = 'https://www.linkedin.com/in/carol/';
  const res201 = await results(h, 201, [carol], [{ link: carol, heading: 'Carol', div1: 'Founder', div2: 'Example' }]);
  assert.equal(res201.accepted, true);
  assert.deepEqual(h.state().profileLinks, [alice, bob, carol]);
  assert.equal(h.state().phase, 'searching');
  assert.deepEqual(h.state().verificationTabs, []);
  assert.deepEqual(h.state().pendingNextSearchTabs, []);

  const nextQueryMsgs = h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY');
  assert.equal(nextQueryMsgs.length, 3);
  assert.deepEqual(
    nextQueryMsgs.map(m => ({ tabId: m.id, query: m.message.queryText })),
    [
      { tabId: 202, query: 'example.com q3' },
      { tabId: 203, query: 'example.com q4' },
      { tabId: 201, query: 'example.com q5' }
    ]
  );

  // All 3 tabs finish their final queries -> run completes cleanly only after the last tab finishes.
  await results(h, 202, []);
  assert.equal(h.state().running, true);
  await results(h, 203, []);
  assert.equal(h.state().running, true);
  await results(h, 201, []);
  assert.equal(h.state().running, false);
  assert.equal(h.state().phase, 'complete');
});

test('closing the CAPTCHA tab manually resumes other tabs that were paused waiting for verification', async () => {
  const h = harness({
    withRuntimeGetUrl: true,
    initialStorage: {
      decisionMakerRunState: {
        running: true,
        paused: false,
        pausedFromPhase: null,
        resumeAction: null,
        runId: 'run-multi-2',
        phase: 'waiting-verification',
        backgroundMode: false,
        windowState: 'minimized',
        orchestrator: null,
        waitingNextDelay: false,
        domain: 'example.com',
        queries: ['q0', 'q1', 'q2', 'q3'],
        rawQueries: false,
        linkedIn: false,
        openLinkedInProfiles: false,
        records: [],
        savedRows: [],
        nextQueryIndex: 2,
        queriesCompleted: 1,
        searchTabId: 301,
        searchTabIds: [301, 302],
        searchWindowId: 1,
        searchTabQueries: { 301: 0 },
        verificationTabs: [301],
        pendingNextSearchTabs: [302],
        profileLinks: [],
        totalProfilesFound: 0,
        profileIndex: -1,
        profileTabIds: [],
        sourceTabId: 7,
        sourceWindowId: 1,
        monitorWindowId: null,
        settingsWindowId: null,
        startedAt: 0,
        logs: []
      }
    }
  });

  // Simulate manually closing the CAPTCHA tab (301) -> Tab 302 resumes immediately with q2.
  h.openWindows.set(99, { id: 99, type: 'normal', tabs: [{ id: 301, windowId: 99, index: 0 }] });
  await h.closeWindow(99);

  assert.equal(h.state().phase, 'searching');
  assert.deepEqual(h.state().verificationTabs, []);
  assert.deepEqual(h.state().pendingNextSearchTabs, []);
  const nextQueryMsgs = h.sentMessages.filter(m => m.message?.type === 'RUN_NEXT_GOOGLE_QUERY');
  assert.equal(nextQueryMsgs.length, 1);
  assert.equal(nextQueryMsgs[0].id, 302);
  assert.equal(nextQueryMsgs[0].message.queryText, 'example.com q2');
});

test('multiple simultaneous runs each have isolated search windows, log windows, logs, data, and controls', async () => {
  const h = harness({ withRuntimeGetUrl: true });

  const runA = await h.message({
    type: 'START_SEARCH_RUN',
    domain: 'alpha.com',
    queries: ['CEO', 'CMO'],
    sourceTabId: 7,
    sourceWindowId: 1
  }, 7, 1);
  const runB = await h.message({
    type: 'START_SEARCH_RUN',
    domain: 'beta.com',
    queries: ['Founder', 'Director'],
    sourceTabId: 8,
    sourceWindowId: 1
  }, 8, 1);

  assert.equal(runA.started, true);
  assert.equal(runB.started, true);
  assert.notEqual(runA.runId, runB.runId);
  assert.notEqual(runA.monitorWindowId, runB.monitorWindowId);

  const stateA0 = await h.message({ type: 'GET_RUN_STATE', runId: runA.runId });
  const stateB0 = await h.message({ type: 'GET_RUN_STATE', runId: runB.runId });
  assert.notEqual(stateA0.searchWindowId, stateB0.searchWindowId);
  assert.notEqual(stateA0.searchTabId, stateB0.searchTabId);

  // Pause Run A -> Run B keeps running and completes independently!
  await h.message({ type: 'PAUSE_SEARCH_RUN', runId: runA.runId });
  assert.equal((await h.message({ type: 'GET_RUN_STATE', runId: runA.runId })).phase, 'paused');
  assert.equal((await h.message({ type: 'GET_RUN_STATE', runId: runB.runId })).phase, 'searching');

  const bob = 'https://www.linkedin.com/in/bob-beta/';
  await results(h, stateB0.searchTabId, [bob], [{ link: bob, heading: 'Bob - Founder', div1: 'Founder', div2: 'Beta' }]);
  assert.equal(h.sentMessages.filter(m => m.id === stateB0.searchTabId && m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').length, 1);
  await results(h, stateB0.searchTabId, []);

  const stateBDone = await h.message({ type: 'GET_RUN_STATE', runId: runB.runId });
  assert.equal(stateBDone.phase, 'complete');
  assert.deepEqual(stateBDone.profileLinks, [bob]);
  assert.ok(h.removedWindows.includes(stateB0.searchWindowId));
  assert.equal(h.removedWindows.includes(stateA0.searchWindowId), false);

  // Run A is still paused with 0 profiles (completely isolated from Run B).
  const stateAStillPaused = await h.message({ type: 'GET_RUN_STATE', runId: runA.runId });
  assert.equal(stateAStillPaused.phase, 'paused');
  assert.deepEqual(stateAStillPaused.profileLinks, []);
});

test('cross-run CAPTCHA pauses another simultaneous run after extracting its current page, then resumes it once solved', async () => {
  const h = harness({ withRuntimeGetUrl: true });
  const runA = await h.message({ type: 'START_SEARCH_RUN', domain: 'alpha.com', queries: ['CEO', 'CMO'], sourceTabId: 7, sourceWindowId: 1 }, 7, 1);
  const runB = await h.message({ type: 'START_SEARCH_RUN', domain: 'beta.com', queries: ['Founder', 'VP'], sourceTabId: 8, sourceWindowId: 1 }, 8, 1);

  const tabA = (await h.message({ type: 'GET_RUN_STATE', runId: runA.runId })).searchTabId;
  const tabB = (await h.message({ type: 'GET_RUN_STATE', runId: runB.runId })).searchTabId;

  // Run A hits CAPTCHA.
  await h.message({ type: 'GOOGLE_RESULTS_READY', verificationRequired: true }, tabA);
  assert.equal((await h.message({ type: 'GET_RUN_STATE', runId: runA.runId })).phase, 'waiting-verification');

  // Run B finishes its current page -> extracts links, saves them, and pauses before moving to query 2!
  const bob = 'https://www.linkedin.com/in/bob/';
  const resB = await results(h, tabB, [bob], [{ link: bob, heading: 'Bob', div1: 'Founder', div2: 'Beta' }]);
  assert.equal(resB.pausedForVerification, true);
  assert.deepEqual((await h.message({ type: 'GET_RUN_STATE', runId: runB.runId })).profileLinks, [bob]);
  assert.equal(h.sentMessages.filter(m => m.id === tabB && m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').length, 0);

  // Run A solves CAPTCHA -> BOTH Run A and Run B immediately advance to their next queries!
  const alice = 'https://www.linkedin.com/in/alice/';
  await results(h, tabA, [alice], [{ link: alice, heading: 'Alice', div1: 'CEO', div2: 'Alpha' }]);
  assert.equal(h.sentMessages.filter(m => m.id === tabA && m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').length, 1);
  assert.equal(h.sentMessages.filter(m => m.id === tabB && m.message?.type === 'RUN_NEXT_GOOGLE_QUERY').length, 1);
});

test('enabled=false blocks starting runs and STOP_SEARCH_RUN with all=true stops all active runs, while showFloatingButton=false allows runs', async () => {
  const h = harness({ withRuntimeGetUrl: true, initialStorage: { enabled: true, showFloatingButton: false } });

  // showFloatingButton=false does NOT disable extension functionality.
  const run1 = await h.message({ type: 'START_SEARCH_RUN', domain: 'alpha.com', queries: ['CEO'], sourceTabId: 7, sourceWindowId: 1 }, 7, 1);
  const run2 = await h.message({ type: 'START_SEARCH_RUN', domain: 'beta.com', queries: ['CMO'], sourceTabId: 8, sourceWindowId: 1 }, 8, 1);
  assert.equal(run1.started, true);
  assert.equal(run2.started, true);

  // Toggling Extension OFF stops all active runs and blocks new runs.
  await h.setStorage({ enabled: false });
  const stoppedAll = await h.message({ type: 'STOP_SEARCH_RUN', all: true });
  assert.equal(stoppedAll.stopped, true);
  assert.equal(stoppedAll.count, 2);
  assert.equal((await h.message({ type: 'GET_RUN_STATE', runId: run1.runId })).phase, 'stopped');
  assert.equal((await h.message({ type: 'GET_RUN_STATE', runId: run2.runId })).phase, 'stopped');

  const blocked = await h.message({ type: 'START_SEARCH_RUN', domain: 'gamma.com', queries: ['CEO'], sourceTabId: 9, sourceWindowId: 1 }, 9, 1);
  assert.equal(blocked.started, false);
  assert.match(blocked.error, /turned off/i);
});

test('duplicate START_ORCHESTRATED_RUN with same jobId opens only one window, closes trigger tab, and does not post error', async () => {
  const h = harness({ withRuntimeGetUrl: true, withFetch: true });
  const job = {
    jobId: 'job-dup-1',
    token: 'tok-dup',
    callbackUrl: 'http://127.0.0.1:47832',
    domain: 'example.com',
    queries: ['CEO'],
    windowState: 'minimized'
  };

  // First delivery (e.g., via /next-job poll) starts the run and opens 1 search window.
  const first = await h.message({ type: 'START_ORCHESTRATED_RUN', job }, undefined, undefined);
  assert.equal(first.started, true);
  assert.equal(h.createdWindows.length, 1);

  // Second delivery (e.g., via /dmf-bridge tab 7) is deduplicated: no second window, trigger tab 7 closed, no error event!
  const second = await h.message({ type: 'START_ORCHESTRATED_RUN', job }, 7, 1);
  assert.equal(second.started, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.runId, first.runId);
  assert.equal(h.createdWindows.length, 1);
  assert.ok(h.removed.includes(7));

  const events = h.fetchCalls
    .filter(c => c.url === 'http://127.0.0.1:47832/event')
    .map(c => JSON.parse(c.init.body));
  assert.equal(events.some(e => e.event === 'error'), false);

  // CLOSE_ORCHESTRATOR_BRIDGE_TAB closes local /dmf-bridge tabs and ignores non-bridge URLs.
  const closed = await h.message({ type: 'CLOSE_ORCHESTRATOR_BRIDGE_TAB', url: 'http://127.0.0.1:47832/dmf-bridge?jobId=job-dup-1' }, 55, 1);
  assert.equal(closed.closed, true);
  assert.ok(h.removed.includes(55));

  const ignored = await h.message({ type: 'CLOSE_ORCHESTRATOR_BRIDGE_TAB', url: 'https://example.com/' }, 56, 1);
  assert.equal(ignored.closed, false);
  assert.equal(h.removed.includes(56), false);
});

test('OPEN_AI_ANALYSIS reuses an already open matching AI tab instead of opening a new tab', async () => {
  const h = harness({
    withRuntimeGetUrl: true,
    initialTabs: [
      { id: 42, windowId: 1, index: 3, active: false, url: 'https://chatgpt.com/g/g-custom/c/thread-1' }
    ]
  });
  await h.setStorage({ aiChatUrl: 'https://chatgpt.com/g/g-custom', aiSkillName: '$decision-makers-finder' });

  await start(h, ['owner']);
  const link = 'https://www.linkedin.com/in/alice/';
  await results(h, lastSearchTabId(h), [link], [{ link, heading: 'Alice Smith', div1: 'CMO', div2: 'Example' }]);
  const runId = h.state().runId;
  const createdBefore = h.created.length;

  const res = await h.message({ type: 'OPEN_AI_ANALYSIS', runId });
  assert.equal(res.opened, true);
  assert.equal(res.reused, true);
  assert.equal(res.tabId, 42);
  assert.equal(h.created.length, createdBefore, 'Should NOT create a new tab when matching tab is already open');
  assert.ok(h.updatedTabs.some(t => t.id === 42 && t.active === true), 'Should focus the existing AI tab');
  const aiMsg = h.sentMessages.find(m => m.id === 42 && m.message?.type === 'RUN_AI_ANALYSIS');
  assert.ok(aiMsg, 'Should send RUN_AI_ANALYSIS directly to the reused tab');
  assert.equal(aiMsg.message.skillName, '$decision-makers-finder');
  assert.match(aiMsg.message.dataText, /^Company: example\.com\n\nprofile url,heading,title,description/);
});

test('OPEN_AI_ANALYSIS injects content.js when reused AI tab has no content script loaded', async () => {
  const h = harness({
    withRuntimeGetUrl: true,
    initialTabs: [
      { id: 88, windowId: 1, index: 1, active: false, url: 'https://claude.ai/chat/existing-123' }
    ],
    aiAnalysisMessageHandler: () => {
      throw new Error('Could not establish connection. Receiving end does not exist.');
    }
  });
  await h.setStorage({ aiChatUrl: 'https://claude.ai/new', aiSkillName: '/decision-makers' });

  await start(h, ['owner']);
  const link = 'https://www.linkedin.com/in/bob/';
  await results(h, lastSearchTabId(h), [link], [{ link, heading: 'Bob', div1: 'CEO', div2: 'Example' }]);
  const runId = h.state().runId;

  const res = await h.message({ type: 'OPEN_AI_ANALYSIS', runId });
  assert.equal(res.opened, true);
  assert.equal(res.reused, true);
  assert.equal(res.tabId, 88);
  assert.equal(h.executedScripts.length, 1);
  assert.deepEqual(h.executedScripts[0], { target: { tabId: 88 }, files: ['content.js'] });
});

test('OPEN_AI_ANALYSIS opens a new tab when only an unrelated path on the same origin is open for a specific GPT URL', async () => {
  const h = harness({
    withRuntimeGetUrl: true,
    initialTabs: [
      { id: 51, windowId: 1, index: 1, active: false, url: 'https://chatgpt.com/c/unrelated-chat' }
    ]
  });
  await h.setStorage({ aiChatUrl: 'https://chatgpt.com/g/g-custom', aiSkillName: '$lead-analyzer' });

  await start(h, ['owner']);
  const link = 'https://www.linkedin.com/in/carol/';
  await results(h, lastSearchTabId(h), [link], [{ link, heading: 'Carol', div1: 'Founder', div2: 'Example' }]);
  const runId = h.state().runId;

  const res = await h.message({ type: 'OPEN_AI_ANALYSIS', runId });
  assert.equal(res.opened, true);
  assert.equal(res.reused, false);
  assert.notEqual(res.tabId, 51);
  assert.equal(h.created.at(-1).url, 'https://chatgpt.com/g/g-custom');
});

test('OPEN_AI_ANALYSIS reuses an open Gemini tab even with /u/<index>/ account prefix in URL', async () => {
  const h = harness({
    withRuntimeGetUrl: true,
    initialTabs: [
      { id: 63, windowId: 1, index: 0, active: false, url: 'https://gemini.google.com/u/1/app/conversation-999' }
    ]
  });
  await h.setStorage({ aiChatUrl: 'https://gemini.google.com/u/1/app', aiSkillName: '@decision-makers' });

  await start(h, ['owner']);
  const link = 'https://www.linkedin.com/in/dana/';
  await results(h, lastSearchTabId(h), [link], [{ link, heading: 'Dana', div1: 'CMO', div2: 'Example' }]);
  const runId = h.state().runId;

  const res = await h.message({ type: 'OPEN_AI_ANALYSIS', runId });
  assert.equal(res.opened, true);
  assert.equal(res.reused, true);
  assert.equal(res.tabId, 63);
  assert.ok(h.sentMessages.some(m => m.id === 63 && m.message?.type === 'RUN_AI_ANALYSIS'));
});
